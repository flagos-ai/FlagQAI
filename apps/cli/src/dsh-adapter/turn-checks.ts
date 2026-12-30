import type { AgentEvent } from '../agent/events.js'

type Check = { name: string; status: 'passed' | 'failed' | 'unknown' }
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}
function parse(text: string) {
  try { return object(JSON.parse(text)) } catch { return {} }
}

// Report individual invocations, never infer success from prose, a worker
// acknowledgement, or a successful tool transport.
export function turnChecks() {
  const calls = new Map<string, string>()
  const runs = new Map<string, Check>()
  const preflights = new Set<string>()
  let turn: number | undefined
  return {
    observe(event: AgentEvent) {
      if (event.type === 'turn.start') {
        calls.clear()
        runs.clear()
        preflights.clear()
        turn = event.turn
        return
      }
      if ((event.type !== 'tool.call' && event.type !== 'tool.result') || event.turn !== turn) return
      const id = event.callId
      if (event.type === 'tool.call') {
        if (event.name === 'workbench_preflight_python' || event.name === 'workbench_wait_run') {
          calls.set(id, event.name)
        } else if (/^(bash|shell|exec_command)$/i.test(event.name)) {
          const args = parse(event.argsJson)
          const cmd = args.command ?? args.cmd
          if (typeof cmd !== 'string' || /[;&|<>$\x60\r\n]/.test(cmd)) return
          const match = /^(?:python3?\s+-m\s+)?(pytest|unittest|npm test|pnpm test|cargo test|go test|node --test)(?:\s|$)/.exec(cmd.trim())
          if (match) calls.set(id, match[1])
        }
        return
      }
      const name = calls.get(id)
      if (!name) return
      calls.delete(id)
      if (name.startsWith('workbench_')) {
        const data = object(event.structured ?? parse(event.text))
        const start = name === 'workbench_preflight_python'
        const run = start ? object(data.python_run) : data
        if (typeof run.id !== 'string' || !run.id || event.isError) return
        if (start) preflights.add(run.id)
        if (!preflights.has(run.id)) return
        const status = run.status === 'completed' && run.exit_code === 0 ? 'passed'
          : run.status === 'failed' || run.status === 'timed_out' ? 'failed' : 'unknown'
        runs.set('run:' + run.id, {name:'Python preflight', status})
      } else {
        const data = object(event.structured)
        // DSH persistent Bash appends this final line after captured output.
        const marker = /(?:^|\n)\[Command finished with exit code (\d+)\]$/.exec(event.text)
        const code = data.exit_code ?? data.exitCode ?? (marker && Number(marker[1]))
        runs.set('call:' + id, { name, status: !Number.isInteger(code) ? 'unknown'
          : code !== 0 ? 'failed' : event.isError ? 'unknown' : 'passed' })
      }
    },
    snapshot() {
      if (!runs.size) return
      const counts = {passed:0, failed:0, unknown:0}
      for (const check of runs.values()) counts[check.status]++
      return { ...counts, recent: [...runs.values()].slice(-10) }
    },
  }
}
