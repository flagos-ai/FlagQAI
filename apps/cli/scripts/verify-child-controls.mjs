import { scopeTarget } from "@deepseek-ai/dsh-scope"
import { createDshSubagentsCapability } from "../lib/types/dsh-adapter/backend/subagents.js"
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { readChildTranscriptPage } from '../lib/types/dsh-adapter/channel/subagent-transcript.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createNativeSubagentsCapability } from '#flagqai/harness-adapter/session-subagents'
import { createDshTranslator } from '../lib/types/dsh-adapter/backend/translate.js'
import { workspaceReviewPath } from '../lib/types/channel/file-change-review.js'

function fixture(t, options = {}) {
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
    onWrite: subscribe('reserve'), ...options, onStart: subscribe('start'), onEnd: subscribe('end'), onSession: subscribe('session'),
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
  return { ...host.capability, actions, start, end, edit, emitSession: listeners.session, reserve: listeners.reserve }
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

test('a sibling cannot reserve a live writer’s path until the owner finishes', async t => {
  const { start, end, reserve, list } = fixture(t)
  start('a')
  start('b')
  assert.equal(reserve('a', 'src/../solver.py'), true)
  assert.equal(reserve('a', 'solver.py'), true)
  assert.equal(reserve('b', '/project/solver.py'), false)
  assert.equal(reserve('b', 'other.py'), true)
  assert.deepEqual((await list())[1].overlap, ['solver.py'])
  end('a', 'completed')
  assert.equal(reserve('b', 'solver.py'), true)
})

test('cold child history restores a closed turn without enabling stale controls', async t => {
  let reads = 0
  const { list, start } = fixture(t, {
    readChildTranscriptPage,
    sessionsStore: () => undefined,
    persistence: () => ({
      async open(id) {
        reads++
        const events = [
          { type: 'turn/start', time: 10, data: { turn: 1 } },
          { type: 'assistant/message', seq: 2, time: 20, data: { turn: 1, step: 1,
            message: { content: [{ type: 'text', text: 'Done' }] } } },
        ]
        if (id !== 'c') events.push({ type: 'turn/end', time: 25,
          data: { turn: 1, reason: { kind: id === 'a' ? 'completed' : 'interrupted' } } })
        return {
          header: { id, version: SESSION_FORMAT_VERSION, parentSession: 'parent' },
          read: async (start, count) => ({ events: events.slice(start, start + count) }),
          close: async () => {},
        }
      },
    }),
  })
  const [a, b, c] = await list()
  assert.equal(a.status, 'completed')
  assert.equal(a.summary, 'Done')
  assert.equal(a.durationMs, 15)
  assert.equal(b.status, 'cancelled')
  assert.equal(b.control, undefined)
  assert.equal(c.status, 'unknown')
  start('a', 'fresh')
  assert.equal((await list())[0].control.runId, 'fresh')
  assert.equal(reads, 3)
})

test('native guard checks only sibling write tools and detaches with the observer', t => {
  const parent = { session: { id: 'parent', header: { cwd: '/project' } } }
  const scope = scopeTarget({}, parent)
  const listeners = new Map()
  const on = (name, fn) => {
    listeners.set(name, fn)
    return () => listeners.delete(name)
  }
  const host = createDshSubagentsCapability({
    tools: { guard: fn => on('guard', fn) }, on,
    get: name => name === 'subagents' ? { listChildren: async () => [] } : undefined,
  }, parent, () => ({}))
  const stop = host.observe()
  t.after(() => { stop(); host.dispose(); assert.equal(listeners.size, 0) })
  for (const id of ['a', 'b']) listeners.get('subagent/start').call(scope, { id, runId: id })
  const call = (id, name, args) => listeners.get('guard')({
    agent: { session: { id } }, name, arguments: args,
  })
  assert.equal(call('a', 'write', { file_path: 'solver.py' }), undefined)
  assert.equal(call('b', 'read', { file_path: 'solver.py' }), undefined)
  assert.equal(call('b', 'str_replace_editor', { command: 'view', path: 'solver.py' }), undefined)
  assert.match(call('b', 'str_replace_editor', { command: 'insert', path: 'solver.py' }), /reservation/)
  assert.match(call('b', 'edit', { file_path: '/project/solver.py' }), /reservation/)
  assert.equal(call('unrelated', 'edit', { file_path: '/project/solver.py' }), undefined)
})

test('team workers can be stopped but cannot bypass the scheduler on retry', async t => {
  const service = () => ({
    listChildren: async () => [{id:'team-worker', createdAt:1, mode:'continuable'}],
    interrupt() {},
    prompt() { assert.fail('Unexpected direct retry') },
  })
  const { list, control, start, end } = fixture(t, { service })
  start('team-worker')
  assert.equal((await list())[0].control.action, 'interrupt')
  end('team-worker', 'error')
  assert.equal((await list())[0].control, undefined)
  assert.equal(await control('team-worker', {action:'retry',runId:'team-worker'}), false)
})

test('only durable direct-child samples with new sequence numbers are billed', t => {
  const {start,end,watchUsage,emitSession} = fixture(t, {
    lookupChild: () => ({options:{model:'worker-model',provider:'worker-provider'}}),
  })
  const samples = []
  const stop = watchUsage(sample => samples.push(sample))
  start('a')
  const usage = {inputTokens:20,outputTokens:4,cacheReadTokens:5}
  const event = {type:'assistant/message',seq:10,time:123,data:{usage}}
  const emit = (id, value) => emitSession({id},value)
  emit('other',event)
  emit('a',{...event,type:'assistant/chunk'})
  emit('a',event)
  emit('a',event)
  emit('a',{...event,seq:9})
  end('a','completed')
  emit('a',{...event,seq:11})
  stop()
  start('b')
  assert.deepEqual(samples,[{id:'a'},{id:'a',time:123,model:'worker-model',provider:'worker-provider',
    usage:{input:20,output:4,cacheRead:5,cacheWrite:0}}])
})
