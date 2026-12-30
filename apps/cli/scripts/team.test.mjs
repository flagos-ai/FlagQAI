import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { teamRequest, teamTool, teamSlots } from '../lib/types/dsh-adapter/team.js'
import { teamProgress, loadTeam, saveTeam } from '../lib/types/dsh-adapter/team-state.js'

const home = process.env.DSH_HOME = realpathSync(mkdtempSync(join(tmpdir(), 'fq-team-')))
after(() => rmSync(home, {recursive:true, force:true}))
function project() {
  const cwd = mkdtempSync(join(home, 'git-'))
  const git = (...args) => execFileSync('git', ['-c','core.hooksPath=/dev/null', ...args],{cwd})
  git('init','-q')
  writeFileSync(join(cwd,'source.py'),'base\n')
  git('add','source.py')
  git('-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-qm','base')
  return cwd
}

const task = (id, ...after) => ({ id, task: 'Inspect ' + id, kind: 'inspect', after })
const ok = { stopReason: 'completed', output: [{ type: 'text', text: 'Test evidence\nTEAM_OK' }] }
function fixture(startActivation, root = project(), id = randomUUID(), retry) {
  const agent = { ctx: { get: () => ({ getProvider: () => true, startActivation }) }, session: { id, header: { cwd: home } } }
  const tool = teamTool(agent, root, retry, isolated => teamSlots(isolated, 4, 0))
  const controller = new AbortController()
  return { controller, run: (tasks, owner = agent) => tool.execute({ tasks }, { agent: owner, signal: controller.signal }) }
}

test('only explicit team requests in editing mode opt in', () => {
  const message = (text, extra = {}) => text + '\n\n<workspace_controls>\n' + JSON.stringify({
    schema: 'flagqai.workspace-controls.v1', team: true, teamRoot: process.cwd(), ...extra,
  }) + '\n</workspace_controls>'
  assert.equal(teamRequest(message('/team run')), process.cwd())
  for (const text of ['please /team run', '/team ', '/team/path', '/team']) assert.equal(teamRequest(message(text)), false)
  for (const extra of [{ team: false }, { chatMode: 'ask' }, { chatMode: 'plan' }, { teamRoot: '..' }])
    assert.equal(teamRequest(message('/team run', extra)), false)
})

test('rejects invalid graphs, wrong owner and project escape before any admission', async () => {
  let starts = 0
  const start = () => { starts++ }
  const { run } = fixture(start)
  for (const tasks of [
    [task('a')], [task('a'), task('a')], [task('a'), task('b','c')],
    [task('a'), task('b','c'), task('c','b')], [task('a'), {...task('b'),kind:'constructor'}],
  ]) await assert.rejects(run(tasks))
  const tasks = [task('a'), task('b')]
  await assert.rejects(run(tasks, {}), /parent/)
  await assert.rejects(fixture(start, '/').run(tasks), /outside/)
  assert.equal(starts, 0)
})

test('two concurrent slots, independent progress, transitive failure and no duplicate dispatch', async () => {
  const gate = Promise.withResolvers()
  const active = new Set()
  let peak = 0
  const {run} = fixture(async ({label, request}) => {
    const id = label.split(' · ')[1]
    active.add(id)
    if (active.size === 2) gate.resolve()
    await gate.promise
    peak = Math.max(peak, active.size)
    if (id === 'd') assert.match(request.prompt[0].text, /Test evidence/)
    return {childId:id, result:new Promise(resolve => setImmediate(() => {
      active.delete(id)
      resolve(id === 'a' ? { stopReason:'completed', output:[{type:'text',text:'Tests failed'}] } : ok)
    }))}
  })
  const tasks = [task('d','b'),task('a'),task('b'),task('c'),task('e','a'),task('f','e')]
  const result = run(tasks)
  await assert.rejects(run(tasks), /fresh/)
  const {reports} = await result
  assert.equal(peak,2)
  assert.deepEqual(Object.fromEntries(reports.map(r=>[r.id,r.status])), {
    a:'failed', b:'completed', c:'completed', d:'completed', e:'blocked', f:'blocked',
  })
})

test('abort disposes both admitted activations and never starts their successor', async () => {
  const disposed = []
  let starts = 0
  const {run,controller} = fixture(async ({label}) => {
    const {promise,resolve} = Promise.withResolvers()
    if (++starts === 2) setImmediate(() => controller.abort())
    return {childId:label, result:promise, async dispose() {
      disposed.push(label)
      resolve({stopReason:'aborted',output:[]})
    }}
  })
  await assert.rejects(run([task('a'),task('b'),task('c','b')]), {name:'AbortError'})
  assert.equal(starts,2)
  assert.equal(disposed.length,2)
})

test('durable retry uses a fresh isolated checkout and delivers only successful dependency edits', async () => {
  const root = project(), session = randomUUID(), seen = [], paths = new Set()
  writeFileSync(join(root,'source.py'),'user edits\n')
  writeFileSync(join(root,'local.py'),'unsaved\n')
  const worker = async ({label, request:{cwd}, childId}) => {
    const id = label.split(' · ')[1]
    seen.push(id)
    paths.add(cwd)
    assert.notEqual(cwd,root)
    assert.equal(readFileSync(join(cwd,'source.py'),'utf8'),'user edits\n')
    assert.equal(readFileSync(join(cwd,'local.py'),'utf8'),'unsaved\n')
    if (id === 'a') writeFileSync(join(cwd,'solver.py'),'solver\n')
    if (id === 'b') {
      assert.equal(readFileSync(join(cwd,'solver.py'),'utf8'),'solver\n')
      writeFileSync(join(cwd,'test.py'),'verified\n')
      if (seen.length === 2) return {childId,result:Promise.resolve({stopReason:'error', output:[]})}
    }
    if (id === 'c') assert.equal(readFileSync(join(cwd,'test.py'),'utf8'),'verified\n')
    return {childId, result:Promise.resolve(ok)}
  }
  const tasks = [task('a'),task('b','a'),task('c','b')]
  const first = await fixture(worker,root,session).run(tasks)
  assert.deepEqual(first.reports.map(r=>r.status),['completed','failed','blocked'],JSON.stringify(first))
  assert.throws(()=>readFileSync(join(root,'test.py')),/ENOENT/)
  const progress = await teamProgress(session)
  assert.equal(progress.active,false)
  assert.deepEqual(progress.tasks[2].after,['b'])
  const retry = {id:'b',revision:progress.revision}
  const result = await fixture(worker,root,session,retry).run([])
  assert.deepEqual(seen,['a','b','b','c'],JSON.stringify(result))
  assert.equal(paths.size,4)
  assert.deepEqual(result.reports.find(row => row.id === 'b').paths, ['test.py'])
  assert.ok(result.reports.every(row => row.durationMs >= 0))
  assert.ok(result.reports.every(r=>r.status==='completed'),JSON.stringify(result))
  assert.equal(readFileSync(join(root,'test.py'),'utf8'),'verified\n')
  await assert.rejects(fixture(worker,root,session,retry).run([]),/no longer retryable/)
  assert.equal(execFileSync('git',['diff','--cached'],{cwd:root}).length,0)
})

test('a lost host does not relaunch an uncertain activation on observation', async () => {
  const root = project(), id = randomUUID()
  await saveTeam(id,{root,revision:randomUUID(),tasks:[task('a'),task('b','a')],reports:[],running:{a:{childId:'lost'}}})
  assert.deepEqual((await teamProgress(id)).tasks.map(r=>r.status),['interrupted','pending'])
  assert.equal((await loadTeam(id)).running.a.childId,'lost')
})

test('parallel same-file writes retain the losing checkout', async () => {
  const root = project(), gate = Promise.withResolvers()
  let started = 0
  const result = await fixture(async ({request:{cwd},childId,label}) => {
    writeFileSync(join(cwd,'source.py'),label+'\n')
    if (++started === 2) gate.resolve()
    await gate.promise
    return { childId,result:Promise.resolve(ok) }
  },root).run([task('a'),task('b')])
  const loser = result.reports.find(r=>r.status==='failed')
  assert.match(loser.summary,/Concurrent edit/)
  assert.notEqual(readFileSync(join(loser.checkout,'source.py'),'utf8'),readFileSync(join(root,'source.py'),'utf8'))
})

test('a replacement process restores the dependency graph and only reruns the selected job', async () => {
  const root = project(), id = randomUUID()
  const tasks = [task('done'),task('lost','done'),task('verify','lost')]
  const {reports} = await fixture(async ({childId}) => ({childId,result:Promise.resolve(ok)}), root, id).run(tasks)
  const previous = await loadTeam(id)
  const state = {...previous,reports:reports.slice(0,1),running:{lost:{childId:'unknown'}}}
  await saveTeam(id,state)
  const code = `
    import { teamProgress } from './lib/types/dsh-adapter/team-state.js'
    import { teamTool } from './lib/types/dsh-adapter/team.js'
    const [id,root] = process.argv.slice(1)
    const plan = await teamProgress(id)
    const seen = []
    const parent = {session:{id,header:{cwd:root}},ctx:{get:()=>({
      getProvider:()=>true,
      async startActivation({label,childId}) {
        seen.push(label)
        return {childId,result:Promise.resolve({stopReason:'completed',output:[{type:'text',text:'TEAM_OK'}]})}
      },
    })}}
    const tool = teamTool(parent,root,{id:'lost',revision:plan.revision})
    await tool.execute({}, {agent:parent,signal:AbortSignal.timeout(10000)})
    console.log(JSON.stringify({seen,status:plan.tasks.map(row=>row.status)}))
  `
  const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module','-e',code,id,root],
    {cwd:new URL('..',import.meta.url),encoding:'utf8'}))
  assert.deepEqual(result.status,['completed','interrupted','pending'])
  assert.deepEqual(result.seen,['Analyst · lost','Analyst · verify'])
  assert.ok((await teamProgress(id)).tasks.every(row=>row.status==='completed'))
})

test('retry refuses changed project contents before starting another worker', async () => {
  const root = project(), session = randomUUID()
  await fixture(async () => { throw Error('Admission failed') },root,session).run([task('a'),task('b','a')])
  const {revision} = await teamProgress(session)
  writeFileSync(join(root,'source.py'),'new local draft\n')
  let launched = false
  await assert.rejects(fixture(() => { launched=true },root,session,{id:'a',revision}).run([]), /Project changed/)
  assert.equal(launched,false)
  assert.equal((await teamProgress(session)).revision,revision)
})

test('CPU pressure limits new admissions and shared folders stay serial', () => {
  assert.equal(teamSlots(true, 4, 1), 2)
  assert.equal(teamSlots(true, 4, 6), 1)
  assert.equal(teamSlots(true, 1, 0), 1)
  assert.equal(teamSlots(false, 8, 1), 1)
})

test('resume after a budget stop skips completed work and unlocks pending dependencies', async () => {
  const root = project(), id = randomUUID(), seen = []
  const tasks = [task('source'),task('tests','source'),task('verify','tests')]
  const {reports} = await fixture(async ({childId})=>({childId,result:Promise.resolve(ok)}),root,id).run(tasks)
  const prior = await loadTeam(id)
  await saveTeam(id,{...prior,reports:[reports[0], {...reports[1],status:'failed',interrupted:true}]})
  const next = fixture(async ({label,childId})=>{
    seen.push(label)
    return {childId,result:Promise.resolve(ok)}
  },root,id,{id:'*',revision:prior.revision})
  const result = await next.run([])
  assert.deepEqual(seen,['Analyst · tests','Analyst · verify'])
  assert.ok(result.reports.every(row=>row.status==='completed'))
})
