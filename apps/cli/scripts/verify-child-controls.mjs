import test from 'node:test'
import assert from 'node:assert/strict'
import { createNativeSubagentsCapability } from '#flagqai/harness-adapter/session-subagents'
import { createDshTranslator } from '../lib/types/dsh-adapter/backend/translate.js'
import { workspaceReviewPath } from '../lib/types/channel/file-change-review.js'

function fixture(t) {
  const parent = { session: { id: 'parent' } }
  const listeners = {}
  const actions = []
  const service = {
    listChildren: async () => ['a', 'b', 'c'].map(id => ({
      id, createdAt: 1, mode: id === 'c' ? 'one-shot' : 'continuable',
    })),
    interrupt: (id, reason) => actions.push({ id, reason }),
    prompt: async request => { actions.push(request); return { messageId: 'receipt' } },
  }
  const subscribe = key => listener => {
    listeners[key] = listener
    return () => delete listeners[key]
  }
  const host = createNativeSubagentsCapability({
    agent: parent, service: () => service, lookupChild: () => undefined,
    persistence: () => undefined, carrierKeyOf: subject => subject,
    onStart: subscribe('start'), onEnd: subscribe('end'), onSession: subscribe('session'),
    reviewPath: path => workspaceReviewPath('/project', path),
    createTranslator: () => createDshTranslator({
      tools: () => ({ get: () => ({ presentResult: args => ({ card: 'diff', diffs: [args] }) }) }),
      scope: () => parent, attachments: () => undefined,
    }),
  })
  const cleanup = host.observe()
  t.after(() => { cleanup(); host.dispose(); assert.deepEqual(Object.keys(listeners), []) })
  const start = (id, runId = id) => listeners.start.call(parent, { id, runId })
  const end = (id, stopReason, runId = id) => listeners.end.call(parent, {
    id, runId, stopReason, lastAssistantMessage: [{ text: 'Result' }],
  })
  function edit(id, path, isError = false) {
    listeners.session({ id }, { type: 'tool/call', data: { name: 'Edit', callId: id, arguments: JSON.stringify({ path }) } })
    listeners.session({ id }, { type: 'tool/result', data: { message: { source: { callId: id }, content: [], isError } } })
  }
  return { ...host.capability, actions, start, end, edit }
}

test('direct child controls fence duplicate clicks, stale runs, refused and one-shot tasks', async t => {
  const { list, control, start, end, actions } = fixture(t)
  start('a')
  start('b')
  start('c')
  const [a] = await list()
  assert.equal(await control('foreign', a.control), false)
  assert.deepEqual(await Promise.all([control('a', a.control), control('a', a.control)]), [true, false])
  assert.deepEqual(actions, [{ id: 'a', reason: { kind: 'user', parentSessionId: 'parent' } }])
  end('a', 'aborted')
  end('b', 'refusal')
  end('c', 'error')
  const [aborted, refused, oneShot] = await list()
  assert.equal(refused.control, undefined)
  assert.equal(oneShot.control, undefined)
  assert.equal(aborted.control.action, 'retry')
  assert.equal(await control('a', aborted.control), true)
  assert.equal(await control('a', aborted.control), false)
  assert.equal(actions[1].childSessionId, 'a')
  assert.equal(actions[1].delivery, 'queue')
  start('a', 'another')
  end('a', 'error')
  assert.equal(await control('a', a.control), false)
  assert.equal((await list())[0].status, 'running')
  end('a', 'completed', 'another')
  assert.equal((await list())[0].summary, 'Result')
})

test('only successful concurrent local edits overlap and no file contents are exposed', async t => {
  const { start, end, list, edit } = fixture(t)
  start('a')
  start('b')
  for (const id of ['a', 'b']) {
    edit(id, '../outside')
    edit(id, '.env.local')
    edit(id, 'failed.py', true)
  }
  edit('a', 'src/../solver.py')
  end('a', 'completed')
  edit('b', '/project/solver.py')
  const [a, b] = await list()
  assert.deepEqual(a.overlap, ['solver.py'])
  assert.deepEqual(b.overlap, a.overlap)
  assert.equal(b.lastTool, 'Edit')
  assert.equal(typeof a.durationMs, 'number')
  assert.equal(a.files, undefined)
  end('b', 'completed')
  start('c')
  edit('c', 'solver.py')
  assert.deepEqual((await list())[2].overlap, [])
})
