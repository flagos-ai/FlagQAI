import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { digestPackageContents, isBinary, isReviewedSourceBinary, reviewedSourceBinaries, parseGitBlobs, parseGitTree, validateArchiveMembers } from './release-file-inventory.mjs'

const first = 'a'.repeat(40)
const second = 'b'.repeat(40)

test('the full Git tree retains file modes and exact paths', () => {
  const tree = Buffer.from(`100755 blob ${second}\tz-script\0` +
    `120000 blob ${first}\tlinked-entry\0`)
  assert.deepEqual(parseGitTree(tree), [
    { path: 'linked-entry', mode: '120000', type: 'blob', oid: first },
    { path: 'z-script', mode: '100755', type: 'blob', oid: second },
  ])
  assert.throws(() => parseGitTree(Buffer.from(`100644 blob ${first}\tx`)), /end with NUL/u)
  assert.throws(() => parseGitTree(Buffer.concat([
    Buffer.from(`100644 blob ${first}\t`), Buffer.from([0xc3, 0x28, 0]),
  ])), /encoded data|UTF-8/u)
})

test('the package content digest is independent of order but detects file changes', () => {
  const files = [
    { path: 'lib/index.js', mode: 0o644, size: 2, sha256: 'a'.repeat(64) },
    { path: 'LICENSE', mode: 0o644, size: 3, sha256: 'b'.repeat(64) },
  ]
  const digest = digestPackageContents(files)
  assert.equal(digestPackageContents(files.toReversed()), digest)
  assert.notEqual(digestPackageContents([{ ...files[0], mode: 0o755 }, files[1]]), digest)
  assert.notEqual(digestPackageContents([{ ...files[0], sha256: 'c'.repeat(64) }, files[1]]), digest)
  assert.throws(() => digestPackageContents([files[0], files[0]]), /duplicate package file/u)
})

test('Git batch framing detects binary input and rejects truncated content', () => {
  const batch = Buffer.concat([
    Buffer.from(`${first} blob 3\nabc\n${second} blob 3\n`),
    Buffer.from([0x61, 0x00, 0x62, 0x0a]),
  ])
  assert.deepEqual([...parseGitBlobs(batch, [first, second])], [
    [first, { size: 3, binary: false }],
    [second, { size: 3, binary: true }],
  ])
  assert.throws(() => parseGitBlobs(batch.subarray(0, -1), [first, second]), /separator/u)
  assert.equal(isBinary(Buffer.from([0xc3, 0x28])), true)
})

test('tar members must match the npm report without escaping the package root', () => {
  const expected = [{ path: 'LICENSE' }, { path: 'lib/index.js' }]
  assert.deepEqual(validateArchiveMembers(['package/lib/index.js', 'package/LICENSE'], expected),
    ['lib/index.js', 'LICENSE'])
  assert.throws(() => validateArchiveMembers(['package/../secret', 'package/LICENSE'], expected), /unsafe tar member/u)
  assert.throws(() => validateArchiveMembers(['package/LICENSE', 'package/LICENSE'], expected), /duplicate tar members/u)
  assert.throws(() => validateArchiveMembers(['package/LICENSE'], expected), /differ/u)
})

test('reviewed Web branding requires both exact path and immutable content identity', () => {
  const path = 'apps/web/public/assets/baai-logo-white.png'
  assert.equal(isReviewedSourceBinary({path,oid:reviewedSourceBinaries[path],binary:true}),true)
  assert.equal(isReviewedSourceBinary({path,oid:'0'.repeat(40),binary:true}),false)
  assert.equal(isReviewedSourceBinary({path:'apps/web/public/unknown.png',oid:reviewedSourceBinaries[path],binary:true}),false)
  assert.equal(isReviewedSourceBinary({path:'apps/cli/lib/portrait.png',oid:reviewedSourceBinaries[path],binary:true}),false)
})

test('pinned example data is reviewed only at its exact source path and Git identity', () => {
  const data = Object.entries(reviewedSourceBinaries).filter(([path]) => path.includes('/examples/'))
  assert.equal(data.length, 3)
  for (const [path, oid] of data) {
    assert.equal(isReviewedSourceBinary({path, oid, binary:true}), true)
    assert.equal(isReviewedSourceBinary({path, oid:'0'.repeat(40), binary:true}), false)
    assert.equal(isReviewedSourceBinary({path:'apps/cli/lib/' + path.split('/').at(-1), oid, binary:true}), false)
  }
})

test('workbench screenshots are limited to the documented files and exact Git identities', () => {
  const prefix = 'docs/images/workbench/'
  const paths = Object.keys(reviewedSourceBinaries).filter(path => path.startsWith(prefix))
  assert.deepEqual(paths.sort(), ['circuits', 'editor', 'jobs', 'synthesis'].map(name => prefix + name + '.png'))
  for (const path of paths) {
    const bytes = readFileSync(new URL('../../' + path, import.meta.url))
    const oid = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
    assert.equal(isReviewedSourceBinary({ path, oid, binary: true }), true)
    assert.equal(isReviewedSourceBinary({ path, oid: '0'.repeat(40), binary: true }), false)
    assert.equal(isReviewedSourceBinary({ path: 'apps/cli/lib/screen.png', oid, binary: true }), false)
  }
})
