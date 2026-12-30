import assert from 'node:assert/strict'
import { createWebSessionView } from '../lib/types/dsh-adapter/web-session-view.js'
import { MAX_ROWS } from '../lib/types/channel/transcript.js'

const session = { cwd: '/workspace', ref: { backendId: 'test', sessionId: 'test-session' } }
const wire = value => JSON.parse(JSON.stringify(value))
const live = { replay: false, wake: 'sync' }
const projection = createWebSessionView(session)
const delta = (text, attemptId = 'first') => ({ type: 'assistant.delta', attemptId, index: 0, time: 1, delta: { kind: 'text', text } })
projection.apply([{ type: 'assistant.attempt.start', attemptId: 'first', turn: 1, step: 1 }, delta('Discard this')], live)
const abandoned = wire(projection.apply([{ type: 'assistant.attempt.end', attemptId: 'first', outcome: 'abandoned' }], live))
assert.ok(abandoned.removed.length > 0, 'abandoned provisional rows are removed')
projection.apply([{ type: 'assistant.attempt.start', attemptId: 'second', turn: 1, step: 1 }, delta('Answer', 'second')], live)
const message = { type: 'assistant.message', attemptId: 'second', seq: 1, anchor: '1', turn: 1, step: 1, time: 1, canonical: true, blocks: [{ type: 'reasoning', text: 'Check carefully' }, { type: 'text', text: 'Answer' }], usage: { input: 12, output: 4 } }
const call = { type: 'tool.call', callId: 'tool-1', name: 'Read', seq: 2, turn: 1, step: 1, time: 2, argsJson: '{"file":"package.json"}' }
const result = { type: 'tool.result', callId: 'tool-1', seq: 3, turn: 1, step: 1, time: 3, isError: true, errorText: 'Missing file', text: 'Missing file', content: [{ type: 'text', text: 'Missing file' }] }
projection.apply([message, call, result], live)
const snapshot = wire(projection.snapshot())
assert.equal(snapshot.rows.filter(row => row.kind === 'assistant').length, 1)
assert.equal(snapshot.rows.find(row => row.kind === 'assistant').text, 'Answer')
assert.equal(snapshot.rows.find(row => row.kind === 'reasoning').text, 'Check carefully')
assert.equal(snapshot.rows.find(row => row.kind === 'tool').tool.status, 'error')
assert.equal(snapshot.tokens.input, 12)
const duplicate = projection.apply([message, result], live)
assert.equal(duplicate.rows.length, 0, 'duplicate durable sequence emits no row changes')
assert.equal(duplicate.tokens.input, 12, 'duplicate usage is not booked twice')
const replay = createWebSessionView(session)
replay.apply([message, call, result], { replay: true, wake: 'sync' })
const normalize = view => view.rows.map(row => ({ kind: row.kind, text: row.text, status: row.tool?.status }))
assert.deepEqual(normalize(wire(replay.snapshot())), normalize(snapshot), 'live and restored transcript agree')
for (let i = 0; i < MAX_ROWS + 2; i++) projection.apply([{ type: 'notice', level: 'info', text: `Notice ${i}` }], live)
assert.equal(projection.snapshot().rows.length, MAX_ROWS, 'wire window is bounded')
assert.ok(snapshot.commands.some(command => command.name === 'resume'))
assert.ok(!snapshot.commands.some(command => command.name === 'rewind'), 'unsupported Web actions are not advertised')
console.log('Web shared projection OK (rollback, replay, seq idempotency, tools, usage, bounded snapshots)')

const firstTodos = [{ content: 'Read source', status: 'completed' }, { content: 'Run checks', status: 'in_progress' }, { content: 'Report results', status: 'pending' }]
const secondTodos = firstTodos.map(item => ({ ...item, status: 'completed' }))
const unfinished = [
  { type: 'user.message', seq: 8, id: 'request', source: 'user', text: 'Review', blocks: [{ type: 'text', text: 'Review' }] },
  { type: 'turn.start', origin: 'user', turn: 4, time: 123 },
  { type: 'session.status', status: 'running' },
  { type: 'todo.write', items: firstTodos },
]
for (const status of ['idle', 'running', 'requires-action']) {
  const mounted = createWebSessionView({ ...session, status })
  mounted.apply(unfinished, { replay: true, wake: 'sync' })
  const restored = wire(mounted.snapshot())
  assert.equal(restored.working, status !== 'idle')
  assert.equal(restored.task.userSeq, 8)
  assert.equal(restored.task.messageId, 'request')
  assert.equal(restored.task.outcome, status === 'idle' ? 'interrupted' : undefined)
  assert.deepEqual(restored.todos, firstTodos)
}
for (const initial of [unfinished, [unfinished[1], unfinished[0], ...unfinished.slice(2)]]) {
  const view = createWebSessionView(session)
  view.apply(initial, live)
  view.apply([{...unfinished[0], id:'instruction', seq:9, turn:4}], live)
  assert.equal(view.snapshot().task.messageId, 'request')
  assert.equal(view.snapshot().task.userSeq, 8)
}
const todoLive = createWebSessionView(session)
assert.deepEqual(todoLive.snapshot().todos, [], 'no native todo starts hidden')
assert.deepEqual(wire(todoLive.apply([{ type: 'todo.write', items: firstTodos }], live)).todos, firstTodos)
assert.deepEqual(wire(todoLive.apply([{ type: 'todo.write', items: secondTodos }], live)).todos, secondTodos)
const todoRestored = createWebSessionView(session)
assert.deepEqual(wire(todoRestored.apply([{ type: 'todo.write', items: firstTodos }, { type: 'todo.write', items: secondTodos }], { replay: true, wake: 'sync' })).todos, secondTodos, 'durable replay restores the latest list')
const nextTask = { type: 'user.message', id: 'task-2', source: 'user', text: 'Start a new task', blocks: [{ type: 'text', text: 'Start a new task' }] }
assert.deepEqual(wire(todoLive.apply([nextTask], live)).todos, [], 'a new human task clears the completed prior list')
assert.deepEqual(wire(todoRestored.apply([nextTask], { replay: true, wake: 'sync' })).todos, [], 'durable replay reaches the same task boundary')
assert.deepEqual(wire(todoLive.apply([{ type: 'todo.write', items: firstTodos }], live)).todos, firstTodos, 'the next task can start a fresh list')
assert.deepEqual(wire(todoLive.apply([{ type: 'user.message', id: 'followup', source: 'user', text: 'Continue', blocks: [{ type: 'text', text: 'Continue' }] }], live)).todos, firstTodos, 'a follow-up preserves unfinished work')
assert.deepEqual(wire(todoLive.apply([{ type: 'todo.write', items: [] }], live)).todos, [], 'native clear stays empty')
assert.deepEqual(createWebSessionView({ ...session, ref: { backendId: 'test', sessionId: 'other-session' } }).snapshot().todos, [], 'a different session starts without stale todos')
console.log('Web task projection OK (native updates, task boundary, replay, clear and session isolation)')

let pressure = { projectedTokens: 1234, contextWindow: 8000 };
const contextView = createWebSessionView({ ...session, capabilities: { compact: { run: async () => ({ compacted: false }) }, native: { dsh: { rawHistory: () => [], contextPressure: () => pressure } } } });
contextView.apply([message, { ...message, seq: 99, attemptId: 'third' }], live);
assert.equal(contextView.snapshot().context.occupancy.usedTokens, 1234, 'official projection outranks lifetime spending');
assert.equal(contextView.snapshot().context.occupancy.source, 'projection');
pressure = { projectedTokens: 345, contextWindow: 8000 };
assert.equal(contextView.apply([], live).context.occupancy.usedTokens, 345, 'projection-only changes refresh without a model message');
assert.ok(contextView.snapshot().commands.some(command => command.name === 'compact'));
contextView.apply([{ type: 'compaction.start', trigger: 'manual', cancellable: false, time: 10 }, { type: 'compaction.progress', outputChars: 40 }], live);
assert.equal(contextView.snapshot().context.compaction.outputChars, 40);
contextView.apply([{ type: 'compaction.end', ok: true, time: 20 }], live);
assert.equal(contextView.snapshot().context.compaction, undefined);
assert.equal(createWebSessionView(session).snapshot().context.occupancy, undefined, 'missing measurements remain unknown');
assert.ok(!createWebSessionView(session).snapshot().commands.some(command => command.name === 'compact'));
console.log('Web context projection OK (native occupancy precedence, projection-only updates, compaction lifecycle and unsupported actions)');

const priced = createWebSessionView({
  ...session, capabilities: { models: { current: () => ({ model: 'deepseek-flash', provider: 'deepseek' }) } }
})
const firstCall = { type: 'usage', seq: 1, turn: 1, usage: { input: 100, output: 10, cacheRead: 15 }, time: Date.UTC(2026, 0, 5, 2) }
const secondCall = { ...firstCall, seq: 2, turn: 2, time: Date.UTC(2026, 0, 5, 14) }
priced.apply([firstCall, firstCall, secondCall], live)
const spending = priced.snapshot().metrics
assert.equal(spending.session.input, 200)
assert.equal(spending.session.cacheRead, 30)
assert.equal(spending.turns.length, 2)
assert.equal(spending.turns[1].cost.source, 'estimate')
assert.equal(spending.turns[1].cost.amount, spending.turns[0].cost.amount * 2)
assert.equal(priced.apply([secondCall], live).metrics, undefined)
priced.apply([{type: 'model.changed', model: 'deepseek-flash', provider: 'custom'}, {...firstCall, seq: 3, turn: 3}], live)
assert.equal(priced.snapshot().metrics.session.cost, undefined)
assert.equal(priced.snapshot().metrics.turns[0].cost, undefined)
assert.ok(priced.snapshot().metrics.turns[1].cost)
const end = (turn, amount) => ({ type: 'turn.end', turn, time: 1000, reason: {kind: 'completed'}, cost: {source: 'backend', amount, currency: 'USD'} })
const reported = createWebSessionView(session)
reported.apply([firstCall, end(1, 2), secondCall, end(2, 3)], {replay: true, wake: 'sync'})
assert.equal(reported.snapshot().metrics.session.cost.amount, 3)
assert.equal(reported.snapshot().metrics.turns[0].cost.amount, 1)
const decimal = createWebSessionView(session)
decimal.apply([firstCall, end(1, 0.008), secondCall, end(2, 0.011)], {replay: true, wake: 'sync'})
assert.equal(decimal.snapshot().metrics.turns[0].cost.amount, 0.003)
assert.equal(contextView.snapshot().metrics.compactions[0].outcome, 'ended')
for (let i = 0; i < 11; i++) contextView.apply([
  {type: 'compaction.start', trigger: 'auto', time: 100+i},
  {type: 'compaction.end', ok: i !== 10, contextReplaced: true, time: 110+i, summary: 'private'},
], live)
assert.equal(contextView.snapshot().metrics.compactions.length, 10)
assert.equal(contextView.snapshot().metrics.compactions[0].outcome, 'failed')
assert.equal(contextView.snapshot().metrics.compactions[1].outcome, 'replaced')
assert.ok(!JSON.stringify(contextView.snapshot().metrics).includes('private'))
console.log('Web usage and compaction history OK')

const { createDshTranslator } = await import('../lib/types/dsh-adapter/backend/translate.js')
const translator = createDshTranslator({ tools: () => undefined, scope: () => undefined, attachments: () => undefined })
const manual = translator.translateEvent({ type: 'compaction/start', time: 10, data: { turn: null } })
const failure = translator.translateEvent({ type: 'compaction/end', time: 20, data: { turn: null, error: 'private failure' } })
assert.equal(manual[0].trigger, 'manual')
assert.equal(failure[0].ok, false)
assert.equal(JSON.stringify(failure).includes('private failure'), false)
assert.equal(translator.translateEvent({ type: 'compaction/start', time: 30, data: { turn: 2 } })[0].trigger, 'auto')

const delegated = createWebSessionView({
  ...session, capabilities: {models: { current: () => ({ model:'deepseek-flash', provider:'deepseek' }) }},
})
const startTask = turn => ({type:'turn.start', turn, origin:'user', time:100})
delegated.apply([startTask(1), firstCall], live)
const worker = {id:'worker', provider:'deepseek', model:'deepseek-flash', time:firstCall.time, usage:firstCall.usage}
assert.equal(delegated.childUsage(worker),false)
delegated.childUsage({id:'worker'})
assert.equal(delegated.childUsage(worker),true)
const combined = delegated.snapshot().metrics.turns[0]
assert.equal(combined.input,200)
assert.equal(combined.children[0].usage.input,100)
assert.equal(combined.cost.amount,2*combined.children[0].usage.cost.amount)
assert.equal(delegated.snapshot().tokens.input,100,'Child usage must not inflate context')
delegated.apply([startTask(2),secondCall],live)
delegated.childUsage(worker)
assert.equal(delegated.snapshot().metrics.turns[0].input,100,'Do not debit the next task')
assert.equal(delegated.snapshot().metrics.turns[1].input,300)
console.log('Direct child usage is included only in its owning turn')

const recovered = createWebSessionView({
  ...session, capabilities: {models: { current: () => ({ model:'deepseek-flash', provider:'deepseek' }) }},
})
recovered.apply([startTask(1), firstCall], {replay:true})
assert.equal(recovered.restoreChildren(1, [{id:'worker',usage:{input:-1}}]),false)
assert.equal(recovered.restoreChildren(1, combined.children),true)
assert.equal(recovered.restoreChildren(1, combined.children),false)
assert.deepEqual(recovered.snapshot().metrics.turns[0],combined)
assert.equal(recovered.snapshot().tokens.input,100)

const checked = createWebSessionView(session)
const checks = [startTask(1)]
function checkInvocation(name, args, structured) {
  const id = String(checks.length)
  checks.push({...call, name, seq:checks.length+1, callId:id, argsJson:JSON.stringify(args)},
    {...result, seq:checks.length+2, callId:id, structured, isError:false, text:'All tests passed'})
}
checkInvocation('bash',{command:'pytest -q'},{exitCode:1})
checkInvocation('bash',{command:'npm test'},{exit_code:0})
checkInvocation('bash',{command:'cargo test'},{})
checkInvocation('bash',{command:'pytest || true'},{exit_code:0})
checkInvocation('workbench_preflight_python',{}, {python_run:{id:'one',status:'running'}})
checkInvocation('workbench_wait_run',{run_id:'one'},{id:'one',status:'completed',exit_code:0})
checkInvocation('workbench_wait_run',{run_id:'other'},{id:'other',status:'failed'})
checked.apply(checks,live)
const recorded = checked.snapshot().task.checks
assert.deepEqual([recorded.passed,recorded.failed,recorded.unknown],[2,1,1])
assert.equal(recorded.recent.length,4)
checked.apply([startTask(2)],live)
assert.equal(checked.snapshot().task.checks,undefined)
