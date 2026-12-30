import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

// The same HTTP/crash tests also run against a relocated release archive.
const installed = process.env.FLAGQAI_DELIVERY_TEST_PACKAGE_ROOT
const runtime = name => installed
  ? pathToFileURL(join(installed, 'lib/flagqai-platform', name))
  : new URL('../../../packages/' + name, import.meta.url)
const { createFlagQaiServer } = await import(runtime('server/index.mjs'))
const { messageDeliveryStore } = await import(runtime('server/message-delivery-store.mjs'))
const { createFlagQaiClient } = await import(runtime('sdk/index.mjs'))

function backend(ledger, submit = async () => ({ accepted: true })) {
  return {
    descriptor: { id: 'local', label: 'Local delivery fixture' },
    async open(target) {
      return {
        ref: { backendId: 'local', sessionId: target.sessionId ?? 'qaoa-fixture' },
        cwd: target.cwd, status: 'idle',
        history: async () => [], subscribe: () => () => {}, dispose: async () => {},
        async submit(input) {
          await appendFile(ledger, JSON.stringify({ id: input.clientMessageId, text: input.text }) + '\n', { flush: true })
          return submit(input)
        },
      }
    },
  }
}
async function serve(root, options = {}) {
  const native = options.backend ?? backend(join(root, 'submissions.jsonl'))
  const server = createFlagQaiServer({
    port: 0, messageDeliveryDirectory: join(root, 'delivery'),
    registry: { ids: ['local'], load: async () => native }, ...options,
  })
  const address = await server.listen()
  const baseUrl = 'http://127.0.0.1:' + address.port
  return { server, baseUrl, client: createFlagQaiClient({ baseUrl }) }
}
const open = (client, cwd, sessionId) => client.openSession({ backendId: 'local', cwd, ...(sessionId ? { sessionId } : {}) })
const count = async root => {
  try { return (await readFile(join(root, 'submissions.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).length }
  catch (error) { if (error.code === 'ENOENT') return 0; throw error }
}
const rejectsCode = (promise, code) => assert.rejects(promise, error => error.code === code)

if (process.argv[2] === '--delivery-fixture') {
  const root = process.argv[3]
  const native = backend(join(root, 'submissions.jsonl'), async input => {
    if (input.text === 'interrupt QAOA submission') {
      process.send({ submitted: true })
      await new Promise(() => {})
    }
    return input.text === 'refuse' ? { accepted: false, reason: 'Fixture refusal' } : { accepted: true }
  })
  const { baseUrl } = await serve(root, { backend: native })
  process.send({ baseUrl })
} else {
  async function fixture(t, root) {
    const child = fork(fileURLToPath(import.meta.url), ['--delivery-fixture', root], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    let diagnostics = ''
    child.stderr.on('data', data => { diagnostics += data })
    const stop = async () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      const ended = once(child, 'exit')
      child.kill('SIGKILL')
      await ended
    }
    t.after(stop)
    const ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Delivery fixture timed out: ' + diagnostics)), 10000)
      child.once('error', error => { clearTimeout(timeout); reject(error) })
      child.once('exit', code => { clearTimeout(timeout); reject(new Error('Delivery fixture exited: ' + code + diagnostics)) })
      child.once('message', message => { clearTimeout(timeout); resolve(message) })
    })
    const { baseUrl } = await ready
    return { child, stop, baseUrl, client: createFlagQaiClient({ baseUrl }) }
  }
  async function temporary(t) {
    const root = await mkdtemp(join(tmpdir(), 'flagqai-delivery-'))
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }))
    return root
  }

  test('task history is scoped to native catalog entries and survives relocation of the HTTP binding', async t => {
    const root = await temporary(t)
    const native = backend(join(root, 'submissions.jsonl'))
    const original = native.open
    const ref = {id:'qaoa-fixture', cwd:root, updatedAt:100, createdAt:1}
    native.catalog = {list:async () => [ref, {...ref,id:'another'}]}
    let emit
    native.open = async target => ({...await original(target),
      subscribe(listener) { emit = listener; return () => {} }})
    const project = () => ({type:'session.view',reset:true})
    const options = {backend:native,createSessionView:()=>({apply:project,snapshot:project})}
    const first = await serve(root,options)
    await open(first.client,root)
    emit([
      {type:'turn.start',turn:1,origin:'user',time:100},
      {type:'user.message',source:'user',id:'first',anchor:'a',text:'private prompt'},
      {type:'tool.call',turn:1,callId:'c',name:'Read',argsJson:'private arguments',time:102},
      {type:'permission.request',request:{requestId:'p',toolName:'Read',input:{secret:'private permission'}}},
      {type:'permission.settled',requestId:'p',outcome:'rejected'},
      {type:'tool.result',turn:1,callId:'c',isError:true,text:'private output',time:103},
      {type:'turn.end',turn:1,reason:{kind:'error'},time:104},
      {type:'user.message',id:'second',anchor:'b',source:'user',text:'private again'},
      {type:'turn.start',turn:2,origin:'user',time:110},
    ],{})
    assert.equal((await first.client.listSessions())[0].tasks,undefined)
    const live = (await first.client.listSessions({tasks:true}))[0].tasks
    assert.equal(live[0].state,'running')
    assert.deepEqual(live[1].steps.map(s=>s.state),['failed','rejected'])
    assert.ok(!JSON.stringify(live).includes('private'))
    await first.server.close()
    const next = await serve(root,options)
    t.after(()=>next.server.close())
    const [saved,other] = await next.client.listSessions({tasks:true})
    assert.equal(saved.tasks[0].state,'unverified')
    assert.deepEqual(saved.tasks[1],live[1])
    assert.deepEqual(other.tasks,[])
    assert.equal(await count(root),0)
  })

  test('a cold restart recovers only matching turn counters without dispatching or cancelling', async t => {
    const root = await temporary(t)
    const native = backend(join(root, 'submissions.jsonl'))
    const original = native.open
    let publish, stops = 0
    native.open = async target => ({
      ...await original(target),
      subscribe(listener) { publish = listener; return () => {} },
      cancel() { stops++ },
    })
    let task
    const children = [{id:'worker', usage:{input:60, output:10, cacheRead:0, cacheWrite:0}}]
    const options = {backend:native, createSessionView: () => {
      let saved
      const snapshot = () => ({type:'session.view',reset:true, task,
        metrics:{turns:[{turn:4, input:saved ? 85 : 25, output:saved ? 15 : 5, children:saved}]}})
      return {snapshot, apply: () => {
        if (task && !task.outcome) saved = children
        return snapshot()
      }, restoreChildren(turn, values) { saved = values; return true }}
    }}
    const first = await serve(root,options)
    const {id,sessionId} = await open(first.client,root)
    const input = {clientMessageId:'durable', text:'private draft',budget:{tokens:120, seconds:90}}
    await first.client.submitMessage(id,input)
    task = {turn:4, startedAt:12, messageId:'durable'}
    publish([{type:'turn.start',turn:4}],{})
    await first.server.close()
    task = {...task,outcome:'interrupted'}
    const next = await serve(root,options)
    t.after(() => next.server.close())
    const resumed = await open(next.client,root,sessionId)
    const activity = await next.client.sessionActivity(resumed.id)
    assert.equal(activity.task.outcome,'interrupted')
    assert.deepEqual(activity.budget.limits,input.budget)
    assert.equal(activity.budget.state,'warning')
    assert.equal(activity.budget.ratio,100/120)
    assert.deepEqual(activity.usage.children,children)
    await next.server.close()
    task = {...task, startedAt:13}
    const other = await serve(root,options)
    t.after(() => other.server.close())
    const changed = await open(other.client,root,sessionId)
    const stale = await other.client.sessionActivity(changed.id)
    assert.equal(stale.budget,undefined)
    assert.equal(stale.usage.children,undefined)
    assert.equal(stops,0)
    assert.equal(await count(root),1)
  })

  test('steering is fenced to one live turn and never falls through to a new turn', async t => {
    const root = await temporary(t)
    const native = backend(join(root, 'submissions.jsonl'))
    const original = native.open
    let publish, turn = 1
    native.open = async target => ({...await original(target), status:'running',
      subscribe(listener) { publish = listener; return () => {} }})
    const snapshot = () => ({type:'session.view',reset:true,task:{turn,startedAt:10,messageId:'first'}})
    const {server,client} = await serve(root,{backend:native,createSessionView:()=>({apply:snapshot,snapshot})})
    t.after(()=>server.close())
    const {id} = await open(client,root)
    publish([{type:'turn.start',turn}],{})
    const input = {clientMessageId:'steering', text:'Add a test', placement:'steer', expectedTurn:1}
    await assert.rejects(client.submitMessage(id,{...input,placement:'turn'}), e => e.status === 400)
    assert.equal((await client.submitMessage(id,input)).accepted,true)
    turn++
    publish([{type:'turn.start',turn}],{})
    assert.equal((await client.submitMessage(id,input)).accepted,true)
    const stale = {...input,clientMessageId:'stale'}
    assert.equal((await client.submitMessage(id,stale)).accepted,false)
    assert.equal((await client.messageDelivery(id,'stale')).status,'refused')
    assert.equal(await count(root),1)
  })

  test('turn budgets ignore unrelated charges and request one guarded interrupt on matching cost', async t => {
    const root = await temporary(t)
    const native = backend(join(root, 'submissions.jsonl'))
    const openNative = native.open
    let publish, current, stops = 0
    let snapshot = { type: 'session.view', reset: true }
    native.open = async target => {
      current = {
        ...await openNative(target),
        subscribe(listener) { publish = listener; return () => {} },
        async cancel(cause) {
          assert.equal(cause, 'interrupt')
          stops++
          return { outcome: 'unknown', stillQueued: [] }
        },
      }
      return current
    }
    const {server, client} = await serve(root, {backend: native,
      createSessionView: () => ({ apply: () => snapshot, snapshot: () => snapshot }) })
    t.after(() => server.close())
    const { id } = await open(client, root)
    const input = { clientMessageId: 'limited', text: 'test' }
    for (const budget of [{}, {seconds:0}, {seconds:0.1}, {seconds:2147484}, {tokens: 0}, {tokens: 1.1}, {amount: -1, currency: 'CNY'}, {amount: 1}, {currency:'USD'}])
      await assert.rejects(client.submitMessage(id, {...input, budget}), e => e.status === 400)
    const budget = {amount: 1, currency: 'CNY'}
    await client.submitMessage(id, {...input, budget})
    await rejectsCode(client.submitMessage(id, {...input, budget: {tokens: 10}}), 'message_id_conflict')
    current.status = 'running'
    const task = {turn: 4, startedAt: 12, messageId: 'limited'}
    const sample = (amount, currency, turn = 4) => {
      snapshot = {type: 'session.view', task, metrics: {
        session: {cost: {amount: 100, currency:'CNY', source:'backend'}},
        turns: [{turn, cost:{ amount, currency, source:'estimate' }}],
      }}
      publish([{type:'turn.start', turn:4}])
    }
    sample(15, 'USD')
    assert.equal((await client.sessionActivity(id)).budget.costUnavailable, true)
    sample(2, 'CNY', 3)
    assert.equal((await client.sessionActivity(id)).budget.state, 'tracking')
    sample(0.8, 'CNY')
    assert.equal((await client.sessionActivity(id)).budget.state, 'warning')
    assert.equal(stops, 0)
    sample(1, 'CNY')
    sample(1.5, 'CNY')
    assert.equal((await client.sessionActivity(id)).budget.state, 'unconfirmed')
    assert.equal(stops, 1)
    snapshot = {type: 'session.view', task: {...task, turn:5, messageId:'unlimited'}}
    publish([{type:'turn.start', turn:5}])
    assert.equal((await client.sessionActivity(id)).budget, undefined)
    assert.equal(stops, 1)
    assert.equal(await count(root), 1)
  })

  test('silent running tasks reach the time limit without a connected client', async t => {
    const root = await temporary(t)
    const native = backend(join(root,'submissions.jsonl'))
    const openNative = native.open
    let current, publish, stops = 0
    const task = {messageId:'timed',turn:1,startedAt:Date.now()}
    const snapshot = () => ({type:'session.view',task})
    native.open = async target => current = {
      ...await openNative(target),
      subscribe(listener) { publish = listener; return () => {} },
      async cancel() {
        stops++
        current.status = 'idle'
        task.outcome = 'aborted'
        publish([{type:'turn.end',turn:1,reason:{kind:'aborted'}}])
        return {outcome:'confirmed',stillQueued:[]}
      },
    }
    const {server,client} = await serve(root,{backend:native,createSessionView:()=>({apply:snapshot,snapshot})})
    t.after(()=>server.close())
    const {id} = await open(client,root)
    await client.submitMessage(id,{clientMessageId:'timed',text:'test',budget:{seconds:1}})
    current.status = 'running'
    publish([{type:'turn.start',turn:1}])
    await new Promise(resolve=>setTimeout(resolve,1300))
    const {budget} = await client.sessionActivity(id)
    assert.equal(stops,1)
    assert.equal(budget.metric,'time')
    assert.equal(budget.state,'stopped')
    assert.ok(budget.elapsedMs>=1000)
  })

  test('activity separates current turn usage from cumulative charges across deltas and resets', async t => {
    const root = await temporary(t)
    const native = backend(join(root, 'submissions.jsonl'))
    const openNative = native.open
    let publish
    native.open = async target => ({
      ...await openNative(target),
      subscribe(listener) { publish = listener; return () => {} },
    })
    const { server, client } = await serve(root, { backend: native })
    t.after(() => server.close())
    const session = await open(client, root)
    const usage = { turn: 2, input: 30, output: 12, cost: { amount: 0.02, currency: 'USD', source: 'backend' } }
    const total = { input: 130, output: 32, cost: { ...usage.cost, amount: 0.11 } }
    const task = { turn: 2, startedAt: 100 }
    publish([{ type: 'session.view', reset: true, task, metrics: {
      session: total, turns: [{turn: 1, input: 100, output: 20}, usage], compactions: [],
    } }])
    publish([{ type: 'session.view', task: { ...task, endedAt: 700, outcome: 'completed' } }])
    const snapshot = await client.sessionActivity(session.id)
    assert.deepEqual(snapshot.usage, usage)
    assert.deepEqual(snapshot.sessionUsage, total)
    assert.equal(snapshot.task.endedAt, 700)
    publish([{ type: 'session.view', task: { turn: 3, startedAt: 800 } }])
    assert.equal((await client.sessionActivity(session.id)).usage, undefined)
    publish([{ type: 'session.view', reset: true, task }])
    const reset = await client.sessionActivity(session.id)
    assert.equal(reset.usage, undefined)
    assert.equal(reset.sessionUsage, undefined)
  })

  test('detached sessions release automatically only after the last stream and all work finish', { timeout: 10000 }, async t => {
    const root = await temporary(t)
    const native = backend(join(root, 'submissions.jsonl'))
    const openNative = native.open
    let publish, released = 0, running = true
    native.open = async target => ({
      ...await openNative(target),
      subscribe(listener) { publish = listener; return () => { released++ } },
      capabilities: { subagents: { list: () => running ? [{ status: 'running' }] : [] } },
    })
    const { server, client } = await serve(root, { backend: native, detachedSessionTimeoutMs: 40 })
    t.after(() => server.close())
    const session = await open(client, root)
    const stream = client.events(session.id)[Symbol.asyncIterator]()
    await stream.next()
    const wait = () => new Promise(resolve => setTimeout(resolve, 120))
    await wait()
    assert.equal(released, 0)
    await stream.return()
    await wait()
    assert.equal(released, 0)
    publish([{ type: 'question.request', request: { requestId: 'pending' } }])
    running = false
    await wait()
    assert.equal(released, 0)
    publish([{ type: 'question.settled', requestId: 'pending' }])
    for (let i = 0; i < 25 && !released; i++) await wait()
    assert.equal(released, 1)
    await rejectsCode(client.getSession(session.id), 'session_not_found')
    assert.equal((await open(client, root, session.sessionId)).sessionId, session.sessionId)
  })

  // FLAGQAI_SOAK_CYCLES=250 node --expose-gc --test --test-name-pattern=soak scripts/message-delivery.test.mjs
  if (process.env.FLAGQAI_SOAK_CYCLES) test('session lifecycle soak', async t => {
    const cycles = Number(process.env.FLAGQAI_SOAK_CYCLES)
    assert.ok(Number.isSafeInteger(cycles) && cycles > 0)
    const root = await temporary(t)
    const native = backend(join(root, 'submissions.jsonl'))
    const openNative = native.open
    let publish, listeners = 0, disposed = 0
    native.open = async target => ({
      ...await openNative(target),
      subscribe(listener) {
        listeners++
        publish = listener
        return () => { listeners--; publish = undefined }
      },
      async dispose() { disposed++ },
    })
    const { server, client } = await serve(root, { backend: native })
    t.after(() => server.close())
    const batch = Array(100).fill({ type: 'assistant.delta', delta: { kind: 'text', text: 'x'.repeat(1024) } })
    for (let cycle = 1; cycle <= cycles; cycle++) {
      const session = await open(client, root)
      let cursor = 0
      for (let repeat = 0; repeat < 5; repeat++) {
        for (let chunk = 0; chunk < 10; chunk++) publish(batch)
        let received = 0
        for await (const record of client.events(session.id, { lastEventId: cursor, idleTimeoutMs: 5000 })) {
          assert.ok(record.id > cursor)
          cursor = record.id
          if (record.event.type === 'pending.changed') break
          received++
        }
        assert.equal(received, 1000)
        assert.equal(listeners, 1)
      }
      await client.disposeSession(session.id)
      assert.equal(listeners, 0)
      assert.equal(disposed, cycle)
      if (cycle === 1 || cycle % 25 === 0 || cycle === cycles) {
        global.gc?.()
        const { heapUsed, arrayBuffers, rss } = process.memoryUsage()
        t.diagnostic(JSON.stringify({ cycle, heapUsed, arrayBuffers, rss }))
      }
    }
  })

  test('large frames roll the replay window while preserving pending requests and cursor order', { timeout: 15000 }, async t => {
    const root = await temporary(t)
    const native = backend(join(root, 'submissions.jsonl'))
    const openNative = native.open
    let publish, released = false
    native.open = async target => ({
      ...await openNative(target),
      subscribe(listener) { publish = listener; return () => { released = true } },
    })
    const { server, client } = await serve(root, { backend: native })
    t.after(() => server.close())
    const session = await open(client, root)
    publish([{ type: 'question.request', request: { requestId: 'pending' } }])
    const text = '界'.repeat(750000)
    publish([{ type: 'text.delta', text }, { type: 'text.delta', text }])
    publish([{ type: 'session.status', status: 'idle' }])
    const replay = []
    for await (const record of client.events(session.id)) {
      replay.push(record)
      if (record.event.type === 'question.request') break
    }
    assert.deepEqual(replay.map(record => record.event.type), ['text.delta', 'session.status', 'pending.changed', 'question.request'])
    assert.equal(replay.at(-1).event.request.requestId, 'pending')
    for await (const record of client.events(session.id, { lastEventId: replay[0].id })) {
      assert.equal(record.id, replay[1].id)
      break
    }
    await server.close()
    assert.equal(released, true)
  })

  test('lost receipt survives process termination and resumes under a new resource without resubmission', { timeout: 30000 }, async t => {
    const root = await temporary(t)
    const first = await fixture(t, root)
    const session = await open(first.client, root)
    const input = { clientMessageId: 'qaoa/receipt?1', text: 'Run saved QAOA code' }
    const lost = createFlagQaiClient({ baseUrl: first.baseUrl, fetch: async (url, init) => {
      const response = await fetch(url, init)
      assert.equal(response.status, 202)
      await response.text()
      throw new Error('Simulated lost HTTP receipt')
    } })
    await assert.rejects(lost.submitMessage(session.id, input), /lost HTTP receipt/)
    assert.equal(await count(root), 1)
    await first.stop()
    const second = await fixture(t, root)
    const resumed = await open(second.client, root, session.sessionId)
    assert.notEqual(resumed.id, session.id)
    assert.deepEqual(await second.client.messageDelivery(resumed.id, input.clientMessageId), { status: 'accepted' })
    assert.deepEqual(await second.client.submitMessage(resumed.id, input), { accepted: true })
    await rejectsCode(second.client.submitMessage(resumed.id, { ...input, text: 'Changed code' }), 'message_id_conflict')
    assert.equal(await count(root), 1)
  })

  test('request dropped before reaching server is retryable with the same ID after restart', { timeout: 30000 }, async t => {
    const root = await temporary(t)
    const first = await fixture(t, root)
    const session = await open(first.client, root)
    const input = { clientMessageId: 'qaoa-never-arrived', text: 'Run saved QAOA code' }
    const disconnected = createFlagQaiClient({ baseUrl: first.baseUrl, fetch: async () => { throw new Error('Offline before dispatch') } })
    await assert.rejects(disconnected.submitMessage(session.id, input), /Offline/)
    await first.stop()
    const second = await fixture(t, root)
    const resumed = await open(second.client, root, session.sessionId)
    assert.deepEqual(await second.client.messageDelivery(resumed.id, input.clientMessageId), { status: 'not_received' })
    assert.equal(await count(root), 0)
    await second.client.submitMessage(resumed.id, input)
    await second.client.submitMessage(resumed.id, input)
    assert.equal(await count(root), 1)
  })

  test('crash after admission retains an unknown outcome and refuses duplicate execution', { timeout: 30000 }, async t => {
    const root = await temporary(t)
    const first = await fixture(t, root)
    const session = await open(first.client, root)
    const input = { clientMessageId: 'qaoa-interrupted', text: 'interrupt QAOA submission' }
    const submitted = once(first.child, 'message')
    const pending = first.client.submitMessage(session.id, input).catch(error => error)
    await submitted
    assert.deepEqual(await first.client.messageDelivery(session.id, input.clientMessageId), { status: 'unconfirmed' })
    await first.stop()
    await pending
    const second = await fixture(t, root)
    const resumed = await open(second.client, root, session.sessionId)
    assert.deepEqual(await second.client.messageDelivery(resumed.id, input.clientMessageId), { status: 'unconfirmed' })
    await rejectsCode(second.client.submitMessage(resumed.id, input), 'message_outcome_unknown')
    assert.equal(await count(root), 1)
  })

  test('refusal and input fingerprints persist; preparing attachments remains unconfirmed', { timeout: 15000 }, async t => {
    const root = await temporary(t)
    let release
    const preparing = new Promise(resolve => { release = resolve })
    let entered
    const attached = new Promise(resolve => { entered = resolve })
    const { server, client, baseUrl } = await serve(root, {
      backend: backend(join(root, 'submissions.jsonl'), async () => ({ accepted: false, reason: 'Fixture refusal' })),
      contextManager: { async prepare(_session, input) { entered(); await preparing; return input } },
    })
    t.after(() => { release(); return server.close() })
    const session = await open(client, root)
    const input = { clientMessageId: 'refused', text: 'same text', placement: 'turn' }
    const pending = client.submitMessage(session.id, input)
    await attached
    assert.deepEqual(await client.messageDelivery(session.id, input.clientMessageId), { status: 'unconfirmed' })
    await rejectsCode(client.submitMessage(session.id, input), 'input_preparation_in_progress')
    release()
    assert.deepEqual(await pending, { accepted: false, reason: 'Fixture refusal' })
    await client.disposeSession(session.id)
    const resumed = await open(client, root, session.sessionId)
    assert.deepEqual(await client.messageDelivery(resumed.id, input.clientMessageId), { status: 'refused', reason: 'Fixture refusal' })
    assert.deepEqual(await client.submitMessage(resumed.id, input), { accepted: false, reason: 'Fixture refusal' })
    await rejectsCode(client.submitMessage(resumed.id, { ...input, placement: 'followup' }), 'message_id_conflict')
    assert.equal(await count(root), 1)
    const response = await fetch(`${baseUrl}/v1/sessions/${resumed.id}/messages/missing`)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    await rejectsCode(client.messageDelivery(resumed.id, 'x'.repeat(513)), 'invalid_message_id')
  })

  test('active turn can stop before the send receipt settles while duplicate submits stay fenced', { timeout: 15000 }, async t => {
    const root = await temporary(t)
    const dispatched = Promise.withResolvers()
    const release = Promise.withResolvers()
    let stops = 0
    let submits = 0
    const native = backend(join(root, 'submissions.jsonl'))
    const openNative = native.open
    native.open = async target => {
      const session = await openNative(target)
      session.submit = async () => {
        submits++
        session.status = 'running'
        dispatched.resolve()
        await release.promise
        return { accepted: true }
      }
      session.cancel = async cause => {
        stops++
        session.status = 'idle'
        return { outcome: 'confirmed', cause }
      }
      return session
    }
    const { server, client } = await serve(root, { backend: native })
    t.after(() => { release.resolve(); return server.close() })
    const session = await open(client, root)
    const input = { clientMessageId: 'stop-before-receipt', text: 'Start local work' }
    const inflight = client.submitMessage(session.id, input)
    await dispatched.promise
    assert.deepEqual(await client.messageDelivery(session.id, input.clientMessageId), { status: 'unconfirmed' })
    await rejectsCode(client.submitMessage(session.id, input), 'input_preparation_in_progress')
    assert.equal((await client.cancelSession(session.id, { cause: 'user' })).outcome, 'confirmed')
    assert.equal(stops, 1)
    release.resolve()
    assert.deepEqual(await inflight, { accepted: true })
    assert.deepEqual(await client.submitMessage(session.id, input), { accepted: true })
    assert.equal(submits, 1)
  })

  test('untracked legacy sessions and memory-only resumed sessions never assert absence', { timeout: 15000 }, async t => {
    const root = await temporary(t)
    for (const durable of [true, false]) {
      const { server, client } = await serve(root, durable ? {} : { messageDeliveryDirectory: undefined })
      try {
        const legacy = await open(client, root, 'legacy')
        assert.deepEqual(await client.messageDelivery(legacy.id, 'unknown'), { status: 'unconfirmed' })
        await client.submitMessage(legacy.id, { clientMessageId: 'known', text: 'local' })
        assert.deepEqual(await client.messageDelivery(legacy.id, 'known'), { status: 'accepted' })
        await client.disposeSession(legacy.id)
        const fresh = await open(client, root)
        assert.deepEqual(await client.messageDelivery(fresh.id, 'unknown'), { status: 'not_received' })
      } finally { await server.close() }
    }
  })

  test('exclusive durable admission fences independent writers; corrupt storage fails closed', { timeout: 15000 }, async t => {
    const root = await temporary(t)
    const session = { ref: { backendId: 'local', sessionId: 'race' }, cwd: root }
    const left = messageDeliveryStore(root, session)
    const right = messageDeliveryStore(root, session)
    await left.initialize()
    const entry = { fingerprint: 'a'.repeat(64) }
    const admissions = await Promise.all([left.admit('../same/id', entry), right.admit('../same/id', entry)])
    assert.equal(admissions.filter(Boolean).length, 1)
    assert.deepEqual(await right.get('../same/id'), entry)
    const other = messageDeliveryStore(root, { ...session, cwd: join(root, 'other') })
    assert.equal(await other.get('../same/id'), undefined)
    const [directory] = await readdir(root)
    const record = (await readdir(join(root, directory))).find(name => name.endsWith('.json'))
    await writeFile(join(root, directory, record), '{')
    await assert.rejects(left.get('../same/id'))
    assert.equal(await right.admit('../same/id', entry), false)
    const unavailable = join(root, 'file-not-directory')
    await writeFile(unavailable, 'blocked')
    await assert.rejects(messageDeliveryStore(unavailable, session).admit('new', entry))
  })

  test('concurrent HTTP sends execute once and attachment changes conflict with the original ID', { timeout: 15000 }, async t => {
    const root = await temporary(t)
    const { server, client } = await serve(root, { contextManager: { prepare: async (_session, input) => input } })
    t.after(() => server.close())
    const session = await open(client, root)
    const input = { clientMessageId: 'concurrent', text: 'local QAOA' }
    const attempts = await Promise.allSettled([client.submitMessage(session.id, input), client.submitMessage(session.id, input)])
    assert.ok(attempts.some(result => result.status === 'fulfilled' && result.value.accepted))
    for (const result of attempts) {
      if (result.status === 'rejected') assert.equal(result.reason.code, 'input_preparation_in_progress')
    }
    assert.equal(await count(root), 1)
    await rejectsCode(client.submitMessage(session.id, { ...input,
      images: [{ name: 'circuit.png', mediaType: 'image/png', data: 'YQ==' }],
    }), 'message_id_conflict')
    assert.equal(await count(root), 1)
  })

  test('unavailable storage blocks backend dispatch and does not claim non-delivery', { timeout: 15000 }, async t => {
    const root = await temporary(t)
    const unavailable = join(root, 'blocked')
    await writeFile(unavailable, 'file')
    const { server, client } = await serve(root, { messageDeliveryDirectory: unavailable })
    t.after(() => server.close())
    await assert.rejects(open(client, root))
    const legacy = await open(client, root, 'legacy')
    await assert.rejects(client.messageDelivery(legacy.id, 'missing'))
    await assert.rejects(client.submitMessage(legacy.id, { clientMessageId: 'new', text: 'local' }))
    assert.equal(await count(root), 0)
  })
}
