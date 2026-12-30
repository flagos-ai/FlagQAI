import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Task, Report } from './team.js'

export type Checkpoint = {
  messageId?: string
  root: string
  revision: string
  snapshot?: string
  tasks: Task[]
  reports: Report[]
  running: Record<string, { childId?: string; checkout?: string; interrupted?: boolean }>
}

// The native host owns the session lease. A new process may inspect an old
// claim but must never infer success or dispatch it merely by reading it.
export const activeTeams = new Set<string>()
function location(session: string) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'flagqai-teams', createHash('sha256').update(session).digest('hex') + '.json')
}

export async function loadTeam(session: string): Promise<Checkpoint | undefined> {
  try {
    return JSON.parse(await readFile(location(session), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export async function saveTeam(session: string, state: Checkpoint) {
  const file = location(session)
  const temp = file + '.' + randomUUID()
  await mkdir(dirname(file), { mode: 0o700, recursive: true })
  await writeFile(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true })
  await rename(temp, file)
}

export async function teamProgress(session: string) {
  const state = await loadTeam(session)
  if (!state) return
  const active = activeTeams.has(session)
  return {
    messageId: state.messageId, revision: state.revision, root: state.root, active,
    tasks: state.tasks.map(({ id, after, kind }) => {
      const report = state.reports.find(r => r.id === id)
      const running = state.running[id]
      return { id, after, kind, childId: report?.childId ?? running?.childId,
        status: report?.interrupted ? 'interrupted' : report?.status ?? (running ? active && !running.interrupted ? 'running' : 'interrupted' : 'pending'),
        checks: report?.checks, durationMs: report?.durationMs, files: report?.files, paths: report?.paths,
        summary: report?.summary, checkout: report?.checkout ?? running?.checkout }
    }),
  }
}
