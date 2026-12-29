import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import { SkillRegistry } from '@deepseek-ai/dsh-skill'
import { defineTool, ToolRuntime } from '@deepseek-ai/dsh-tools'
import { createSessionInventory } from '../lib/types/dsh-adapter/backend/session-inventory.js'

test('session guards block only the selected tool or skill and never grant extra access', async t => {
  const root = await mkdtemp(join(tmpdir(), 'inventory-'))
  const previous = process.env.FLAGQAI_CLI_RUNTIME_ROOT
  process.env.FLAGQAI_CLI_RUNTIME_ROOT = root
  t.after(async () => {
    if (previous === undefined) delete process.env.FLAGQAI_CLI_RUNTIME_ROOT
    else process.env.FLAGQAI_CLI_RUNTIME_ROOT = previous
    await rm(root, { recursive: true, force: true })
  })
  const ctx = new Context()
  ctx.provide("systemPrompt", { tools() {} })
  new SkillRegistry(ctx)
  new ToolRuntime(ctx)
  const agent = { session: { id: 'sample', header: { cwd: process.cwd() } } }
  const scope = createScope(ctx, agent)
  agent.ctx = scope.ctx
  t.after(() => scope.dispose())
  const inventory = createSessionInventory(ctx, agent)
  const name = 'mcp__sample__list'
  let calls = 0
  for (const tool of [name, 'skill']) {
    ctx.tools.register(defineTool({
      name: tool, description: 'Test tool',
      parameters: { name: { type: 'string' } },
      output: { schema: { type: 'string' }, render: () => [{type: 'text', text: 'ok'}] },
      execute: async () => { calls++; return 'ok' },
    }))
  }
  const run = (tool, target) => ctx.tools.execute({
    agent, name: tool, arguments: target ? { name: target } : {},
    callId: 'check', signal: new AbortController().signal,
  })
  await run(name)
  assert.equal(calls, 1)
  await inventory.update({action: 'disable', name})
  await run(name)
  assert.equal(calls, 1)
  const release = agent.ctx.tools.guard(call => call.name === name ? 'Existing policy' : undefined)
  await inventory.update({action: 'enable', name})
  await run(name)
  assert.equal(calls, 1)
  release()
  await run(name)
  assert.equal(calls, 2)
  await inventory.update({action: 'add', name: 'example', description: 'Review', content: 'No action.'})
  await inventory.update({action: 'disable', name: 'example'})
  await run('skill', 'example')
  assert.equal(calls, 2)
  await run('skill', 'other')
  assert.equal(calls, 3)
  await assert.rejects(inventory.update({action: 'add', name: 'example', description: 'Duplicate', content: 'Duplicate'}))
  await inventory.close()
  await scope.dispose()
  const reopen = async id => {
    const next = { session: { ...agent.session, id } }
    const nextScope = createScope(ctx, next)
    next.ctx = nextScope.ctx
    t.after(() => nextScope.dispose())
    const restored = createSessionInventory(ctx, next)
    await restored.restore()
    return restored
  }
  const other = await reopen('other')
  assert.deepEqual((await other.list()).added, [])
  const restored = await reopen('sample')
  assert.deepEqual((await restored.list()).added, ['example'])
  assert.deepEqual((await restored.list()).disabled, ['example'])
  await restored.update({action: 'remove', name: 'example'})
  assert.deepEqual((await restored.list()).added, [])
  await assert.rejects(restored.update({action: 'disable', name: 'shell'}))
})
