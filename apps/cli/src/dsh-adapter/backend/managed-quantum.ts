import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { ensureQuantumServer, inspectInstalledRuntime } from '#flagqai/installed-runtime'
import { connectQuantumServer } from '#flagqai/quantum-preflight'

type Connection = Awaited<ReturnType<typeof connectQuantumServer>>

// The pinned server uses nullable unions and typed dictionaries. DSH accepts
// oneOf and boolean additionalProperties. MCP still validates the original input.
function parameters(schema: Record<string, unknown>): ToolDefinition['parameters'] {
  return JSON.parse(JSON.stringify(schema), (_key, node) => {
    if (node && typeof node === 'object') {
      if (Array.isArray(node.anyOf)) {
        node.oneOf = node.anyOf
        delete node.anyOf
      }
      if (node.additionalProperties && typeof node.additionalProperties === 'object')
        node.additionalProperties = true
    }
    return node
  })
}

export function managedQuantum(agent: Agent) {
  let state = 'missing'
  let connection: Connection | undefined
  const registrations: (() => void)[] = []
  let generation = 0
  function clear() {
    for (const dispose of registrations.splice(0).reverse()) dispose()
    connection = undefined
  }
  async function stop() {
    generation++
    const previous = connection
    clear()
    state = 'offline'
    await previous?.close()
  }
  const pending = () => state === 'installing' || state === 'connecting'
  async function start(install: boolean) {
    if (pending() || connection) return
    const ticket = ++generation
    state = install ? 'installing' : 'connecting'
    try {
      if (install) await ensureQuantumServer()
      if (ticket !== generation) return
      const runtime = await inspectInstalledRuntime()
      if (ticket !== generation) return
      if (!runtime.quantumReady) throw new Error('Missing runtime')
      state = 'connecting'
      const client = await connectQuantumServer(runtime.quantumExecutable, runtime.root, () => {
        if (ticket !== generation) return
        clear()
        state = 'failed'
      })
      if (ticket !== generation) return client.close()
      connection = client
      for (const tool of client.definitions) {
        const name = 'mcp__flagquantum__' + tool.name
        if (agent.ctx.tools.get(name, agent)) throw new Error('Tool already registered')
        registrations.push(agent.ctx.tools.register({
          name, description: tool.description || tool.name, parameters: parameters(tool.inputSchema),
          output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: String(value) }] },
          execute: (args, exec) => client.call(tool.name, args, exec.signal),
        }))
      }
      state = 'connected'
    } catch {
      if (ticket !== generation) return
      const previous = connection
      clear()
      state = state === 'installing' ? 'install-failed' : 'failed'
      await previous?.close()
    }
  }
  return {
    pending, stop, start,
    status: () => state,
    async initialize() {
      if (agent.ctx.tools.schemas(agent).some(tool => tool.name.startsWith('mcp__flagquantum__'))) state = 'external'
      else if ((await inspectInstalledRuntime()).quantumReady) state = 'offline'
    },
  }
}
