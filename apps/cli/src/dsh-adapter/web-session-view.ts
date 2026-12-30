import type { CostUsageDelta } from '../deepseekPricing.js'
import { turnChecks } from './turn-checks.js'
import { webSessionMetrics } from './web-session-metrics.js'
import { resolveContextOccupancy } from './context-occupancy.js'
import type { AgentSession } from '../agent/session.js'
import type { AgentEvent, AgentEventMeta, PendingItem } from '../agent/events.js'
import { createChannelProjection } from '../channel/projection.js'
import { createFileChangeReview } from '../channel/file-change-review.js'
import { MAX_ROWS } from '../channel/transcript.js'
import { recordedModelRoute } from '../modelRoute.js'
import { LOCAL_COMMANDS } from '../commands.js'
import { createInitialChannelView } from './channel/state.js'

/** Wire projection of the same reducer used by the terminal channel. No agent loop. */
export function createWebSessionView(session: AgentSession) {
  const native = session.capabilities?.native?.dsh
  // Match terminal adoption: use the recorded route on a resumed DSH session.
  const route = native === undefined ? session.capabilities?.models?.current() : native.modelRoute ?? recordedModelRoute(native.rawHistory())
  const state = {
    ...createInitialChannelView({ cwd: session.cwd, model: route?.model ?? '', provider: route?.provider ?? '' }, {
      agentId: session.ref.sessionId, sessionId: session.ref.sessionId,
      mode: { id: 'standard', label: 'Standard' }, cwdDescription: session.cwd,
    }),
    costReport: undefined,
  }
  const metrics = webSessionMetrics(route?.provider ?? '')
  const projector = createChannelProjection(state, {
    pricingWindow: metrics.pricingWindow, onUsage: metrics.onUsage, onProvider: metrics.onProvider,
    rowIds: { value: 1 }, backendLabel: () => session.ref.backendId,
    resetContextWarning() {}, checkContextWarning() {}, notify: () => () => undefined,
    jobs: { onOutputSeen() {}, onStarted() {} },
    inputConvergence: { cancelInFlight: false }, selectionAttached: () => undefined,
  })
  const review = createFileChangeReview(session.cwd)
  let priorReview: ReturnType<ReturnType<typeof createFileChangeReview>> | undefined
  let prior = new Map<number, string>()
  // Keep one turn boundary in snapshots even after its start leaves the SSE ring.
  let userSeq: number | undefined
  const checks = turnChecks()
  let team: true | undefined
  let awaitingStart = false
  let messageId: string | undefined
  let task: { turn: number; startedAt: number; outcome?: string; endedAt?: number } | undefined
  let first = true
  let queued: readonly PendingItem[] = []
  const commands = LOCAL_COMMANDS.filter(command =>
    ['new', 'resume', 'settings', 'help', 'status', 'context'].includes(command.name) || (command.name === 'compact' && session.capabilities?.compact !== undefined),
  ).map(({ name, description }) => ({ name, description }))
  const context = () => ({
    autoPolicy: session.capabilities?.compact?.policy?.read(),
    occupancy: resolveContextOccupancy(native?.contextPressure?.(), state.lastUsage, state.contextWindow, projector.contextUsage()),
    compaction: state.compaction,
    compactSupported: session.capabilities?.compact !== undefined,
  })
  // Bind direct children at admission, never at the time a late bill arrives.
  const owners = new Map<string, number>()
  return {
    restoreChildren: metrics.restoreChildren,
    childUsage(sample: { id: string; time?: number; model?: string; provider?: string; usage?: CostUsageDelta }) {
      if (!sample.usage) {
        owners.delete(sample.id)
        if (task && !task.outcome) owners.set(sample.id, task.turn)
        if (owners.size > 100) owners.delete(owners.keys().next().value!)
        return false
      }
      const owner = owners.get(sample.id)
      if (owner === undefined) return false
      metrics.onUsage(sample.usage, sample.model ?? '', metrics.pricingWindow(sample.time ?? Date.now()) === 'peak', owner, sample)
      return true
    },
    snapshot() {
      return {
        type: 'session.view', reset: true, metrics: metrics.snapshot(true),
        task: task && { ...task, userSeq, messageId, team, checks: checks.snapshot() },
        rows: state.rows.slice(-MAX_ROWS), removed: [],
        order: state.rows.slice(-MAX_ROWS).map(row => row.id),
        model: native?.modelRoute?.model ?? state.model, provider: native?.modelRoute?.provider ?? state.provider, title: state.sessionTitle, working: state.working,
        context: context(), tokens: state.tokens, contextWindow: state.contextWindow, tps: state.tps, commands, queued, todos: state.todos, fileReview: review(state.rows.slice(-MAX_ROWS)),
      }
    },
    apply(events: readonly AgentEvent[], meta: AgentEventMeta) {
      // Replay is a single batch so attempt/sequence ledgers reset once.
      projector.apply(events, meta)
      for (const event of events) {
        if (!('parentCallId' in event && event.parentCallId)) {
          metrics.observe(event)
          checks.observe(event)
          // A steering message belongs to the live turn. Preserve its original
          // checkpoint owner whether the initial message preceded or followed start.
          if (event.type === 'user.message' && event.source === 'user' &&
              (!task || task.outcome || !messageId)) {
            awaitingStart = !task || !!task.outcome
            userSeq = event.seq
            messageId = event.id
            team = /^\/team\s/.test(event.text) || undefined
            if (task?.outcome) task = undefined
          }
          if (event.type === 'turn.start') {
            if (!awaitingStart) {
              userSeq = undefined
              messageId = undefined
              team = undefined
            }
            awaitingStart = false
            task = event.origin === 'user' ? { turn: event.turn, startedAt: event.time } : undefined
          }
          if (event.type === 'turn.end' && task?.turn === event.turn)
            task = { ...task, outcome: event.reason.kind, endedAt: event.time }
        }
        if (event.type === 'pending.changed') queued = event.items
        if (event.type === 'session.status') {
          state.working = event.status === 'running' || event.status === 'requires-action'
          if (!state.working) projector.settleStreaming()
        }
      }
      // A process exit can leave the durable tail at 'running'. Only the
      // currently mounted backend knows whether execution is still alive.
      if (first && meta.replay && session.status === 'idle') {
        state.working = false
        projector.settleStreaming()
        if (task && !task.outcome) task = { ...task, outcome: 'interrupted' }
      }
      const rows = state.rows.slice(-MAX_ROWS)
      const next = new Map(rows.map(row => [row.id, JSON.stringify(row)]))
      const changed = rows.filter(row => next.get(row.id) !== prior.get(row.id))
      const removed = [...prior.keys()].filter(id => !next.has(id))
      prior = next
      const fileReview = review(state.rows.slice(-MAX_ROWS))
      const changedReview = fileReview !== priorReview
      priorReview = fileReview
      const reset = first
      first = false
      return {
        type: 'session.view', reset, metrics: metrics.snapshot(reset),
        task: task && { ...task, userSeq, messageId, team, checks: checks.snapshot() },
        rows: changed, removed, order: rows.map(row => row.id),
        model: native?.modelRoute?.model ?? state.model, provider: native?.modelRoute?.provider ?? state.provider, title: state.sessionTitle, working: state.working,
        context: context(), tokens: state.tokens, contextWindow: state.contextWindow, tps: state.tps,
        commands, queued, todos: state.todos, ...(reset || changedReview ? { fileReview } : {}),
      }
    },
  }
}
