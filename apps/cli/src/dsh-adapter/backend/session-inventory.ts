import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionCapabilities } from '../../agent/capabilities.js'
import type { SkillRegistry } from '../channel/loaded-context.js'
import { serviceForAgent } from '../presets.js'

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { installedPaths } from '#flagqai/installed-runtime'
import { managedQuantum } from './managed-quantum.js'

type Inventory = NonNullable<SessionCapabilities['inventory']>
type Change = Parameters<NonNullable<Inventory['update']>>[0]
type Skill = Extract<Change, {action: 'add'}>
type Preferences = { skills: Skill[]; disabled: string[]; connect: boolean }

/** Stored outside project files. Reopen only for the same durable native session. */
export function createSessionInventory(ctx: Context, agent: Agent): NonNullable<SessionCapabilities['inventory']> {
  const server = managedQuantum(agent)
  const directory = join(installedPaths().root, 'session-inventory')
  const key = createHash('sha256').update(JSON.stringify([agent.session.header.cwd, agent.session.id])).digest('hex')
  const file = join(directory, key + '.json')
  let preferences: Preferences = { skills: [], disabled: [], connect: false }
  async function save(next: Preferences) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const temporary = join(directory, randomUUID() + '.tmp')
    try {
      await writeFile(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
      await rename(temporary, file)
    } finally { await rm(temporary, { force: true }) }
  }
  const disabled = new Map<string, () => void>()
  const added = new Map<string, () => void>()
  async function list() {
    let skills: string[] | null = null
    let mcp: string[] | null = null
    try {
      const registry = serviceForAgent<SkillRegistry>(ctx, agent, 'skills')
      const snapshot = await registry?.snapshot({ scope: agent, cwd: agent.session.header.cwd ?? process.cwd() })
      if (snapshot?.complete) skills = snapshot.skills.map(skill => skill.name)
    } catch { /* A failed registry is distinct from an empty one. */ }
    try {
      const tools = ctx.get('tools') as { schemas(scope: unknown): readonly { name: string }[] } | undefined
      if (tools) mcp = tools.schemas(agent).map(tool => tool.name).filter(name => /^mcp__.+?__.+/.test(name))
    } catch { /* Keep the other registry usable. */ }
    return { skills, mcp, server: server.status(), disabled: [...disabled.keys()], added: [...added.keys()] }
  }
  async function apply(change: Change, restoring = false) {
      const { name, action } = change
      if (action === 'remove') {
        const dispose = added.get(name)
        if (!dispose) throw new Error('Unmanaged skill')
        dispose()
        added.delete(name)
        disabled.get(name)?.()
        disabled.delete(name)
        return
      }
      if (action === 'enable') {
        const dispose = disabled.get(name)
        if (!dispose) throw new Error('Not disabled')
        dispose()
        disabled.delete(name)
        return
      }
      const current = await list()
      if (action === 'add') {
        if (!current.skills || current.skills.includes(name) || added.has(name)) throw new Error('Skill unavailable')
        // Preset services live in a separate Cordis realm. Bind the registry
        // to this Agent so its lifetime and visibility stay local.
        const registry = serviceForAgent<Context['skills']>(ctx, agent, 'skills')
        if (!registry) throw new Error('Skills unavailable')
        const dispose = agent.ctx.reflect.trace(registry).register({ name, description: change.description, content: change.content, source: 'runtime' })
        if (!(await list()).skills?.includes(name)) {
          dispose()
          throw new Error('Skill not visible')
        }
        added.set(name, dispose)
        return
      }
      const tool = restoring ? name.startsWith('mcp__') : current.mcp?.includes(name)
      if (!restoring && !tool && !current.skills?.includes(name)) throw new Error('Unknown entry')
      if (disabled.has(name)) return
      disabled.set(name, agent.ctx.tools.guard(call => {
        const match = tool ? call.name === name : call.name === 'skill' &&
          (call.arguments as { name?: unknown } | null)?.name === name
        return match ? 'Disabled in this session' : undefined
      }))
  }
  return {
    list, pending: server.pending, close: server.stop,
    async restore() {
      await server.initialize()
      try {
        preferences = JSON.parse(await readFile(file, 'utf8'))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        throw error
      }
      for (const name of preferences.disabled) await apply({action: 'disable', name}, true)
      for (const skill of preferences.skills) await apply(skill, true)
      if (preferences.connect && server.status() === 'offline') void server.start(false)
    },
    async update(change) {
      if (server.pending()) throw new Error('Connection in progress')
      const { action, name } = change
      const next = structuredClone(preferences)
      if (action === 'connect' || action === 'install' || action === 'disconnect') {
        if (server.status() === 'external') throw new Error('Owned by preset')
        next.connect = action !== 'disconnect'
        await save(next)
        preferences = next
        if (next.connect) void server.start(action === 'install')
        else await server.stop()
        return
      }
      if (action === 'add') next.skills.push(change)
      if (action === 'remove') next.skills = next.skills.filter(skill => skill.name !== name)
      if (action === 'disable' && !next.disabled.includes(name)) next.disabled.push(name)
      if (action === 'enable' || action === 'remove') next.disabled = next.disabled.filter(value => value !== name)
      await save(next)
      try {
        await apply(change)
        preferences = next
      } catch (error) {
        await save(preferences)
        throw error
      }
    },
  }
}
