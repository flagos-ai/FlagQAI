import { execFile } from 'node:child_process'
import { lstat, mkdtemp, realpath, rm, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'

const exec = promisify(execFile)
async function git(cwd: string, args: string[], env = process.env) {
  const { stdout } = await exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
    '-c', 'submodule.recurse=false', ...args], {
    cwd, env: { ...env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'buffer', timeout: 60000, maxBuffer: 16 << 20,
  })
  return stdout
}

// One temporary object store per plan. Snapshot dirty files without staging
// them in the user's index or leaving their blobs in the repository.
export async function teamCheckout(root: string) {
  const entry = await lstat(join(root, '.git')).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!entry) return
  if (entry.isSymbolicLink()) throw Error('Invalid repository metadata.')
  const head = async (cwd: string) => (await git(cwd, ['rev-parse', '--verify', 'HEAD'])).toString().trim()
  const commit = await head(root)
  const tree = (await git(root, ['rev-parse', 'HEAD^{tree}'])).toString().trim()
  const common = await realpath((await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).toString().trim())
  const scratch = await mkdtemp(join(common, 'flagqai-team-'))
  const objects = join(scratch, 'objects')
  await mkdir(objects)
  const env = { ...process.env, GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: join(common, 'objects') }
  const diff = (from: string, to: string, ...options: string[]) =>
    git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', ...options, from, to, '--'], env)
  async function snapshot(cwd: string) {
    if (await head(cwd) !== commit) throw Error('Checkout HEAD changed. Review changes before retrying.')
    const temp = { ...env, GIT_INDEX_FILE: join(scratch, randomUUID()) }
    await git(cwd, ['read-tree', commit], temp)
    await git(cwd, ['add', '-A', '--', '.'], temp)
    return (await git(cwd, ['write-tree'], temp)).toString().trim()
  }
  async function apply(cwd: string, from: string, to: string) {
    if (from === to) return
    const file = join(scratch, randomUUID())
    await writeFile(file, await diff(from, to, '--binary', '--full-index'), { mode: 0o600 })
    await git(cwd, ['apply', '--whitespace=nowarn', '--', file])
  }
  // Serialize delivery only. Independent native workers run concurrently.
  let queue = Promise.resolve()
  function serial<T>(fn: () => Promise<T>) {
    const result = queue.then(fn)
    queue = result.then(() => {}, () => {})
    return result
  }
  return {
    snapshot: () => snapshot(root),
    close: () => rm(scratch, { recursive: true, force: true }),
    async open() {
      const base = await serial(() => snapshot(root))
      const cwd = join(common, 'flagqai-worker-' + randomUUID())
      await git(root, ['worktree', 'add', '--quiet', '--detach', cwd, commit])
      const identity = await lstat(cwd)
      async function check() {
        const current = await lstat(cwd)
        if (identity.ino !== current.ino || identity.dev !== current.dev || await realpath(cwd) !== cwd)
          throw Error('Worker checkout was replaced.')
      }
      await apply(cwd, tree, base)
      if (await snapshot(cwd) !== base) throw Error('Could not reproduce the project snapshot.')
      return {
        cwd,
        async deliver(signal: AbortSignal) {
          await check()
          const result = await snapshot(cwd)
          return serial(async () => {
            const current = await snapshot(root)
            const names = async (tree: string) => (await diff(base, tree, '--name-only', '-z')).toString().split('\0').filter(Boolean)
            const changed = new Set(await names(current))
            const paths = await names(result)
            const overlap = paths.find(path => changed.has(path))
            if (overlap) throw Error('Concurrent edit in ' + overlap + '. Worker changes retained.')
            signal.throwIfAborted()
            await apply(root, base, result)
            return { snapshot: await snapshot(root), paths: paths.slice(0, 100), files: paths.length }
          })
        },
        async release() {
          await check()
          // Only this ephemeral, successfully delivered checkout is disposable.
          await git(root, ['worktree', 'remove', '--force', cwd])
        },
      }
    },
  }
}
