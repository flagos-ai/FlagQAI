import type { AgentEvent } from '../agent/events.js'
import { addUsageToCostBuckets, emptyCostBuckets, estimateCostFromBucketsCny, isDeepSeekOfficialProvider, isPeakHour, type CostUsageDelta } from '../deepseekPricing.js'

type Cost = { amount: number; currency: string; source: 'backend' | 'estimate' }
type Totals = { input: number; output: number; cacheRead: number; cacheWrite: number; cost?: Cost }
type Compaction = {
  startedAt?: number; endedAt: number; trigger?: 'auto' | 'manual'
  outcome: 'failed' | 'replaced' | 'ended'; preTokens?: number; postTokens?: number
}

function accumulate(previous: Totals | undefined, usage: CostUsageDelta, amount: number | undefined): Totals {
  const cost = amount === undefined || (previous && !previous.cost) ? undefined : {
    amount: (previous?.cost?.amount ?? 0) + amount, currency: 'CNY', source: 'estimate' as const,
  }
  return {
    input: (previous?.input ?? 0) + (usage.input ?? 0),
    output: (previous?.output ?? 0) + (usage.output ?? 0),
    cacheRead: (previous?.cacheRead ?? 0) + (usage.cacheRead ?? 0),
    cacheWrite: (previous?.cacheWrite ?? 0) + (usage.cacheWrite ?? 0),
    cost,
  }
}

/** Only the shared projector admits billable calls. Never price tokens from a context sample. */
export function webSessionMetrics(initialProvider: string) {
  let provider = initialProvider
  let totals: Totals | undefined
  let report: Cost | undefined
  const turns = new Map<number, Totals>()
  const workers = new Map<number, Map<string, Totals>>()
  let compactions: Compaction[] = []
  let start: Extract<AgentEvent, { type: 'compaction.start' }> | undefined
  let checkpoint = false
  let changed = false
  return {
    pricingWindow: (time: number) => isPeakHour(new Date(time)) ? 'peak' as const : 'idle' as const,
    onProvider(value: string) { provider = value },
    onUsage(usage: CostUsageDelta, model: string, peak: boolean, turn?: number, child?: {id: string; provider?: string}) {
      const buckets = emptyCostBuckets()
      addUsageToCostBuckets(buckets, usage, peak)
      const route = child ? child.provider : provider
      const estimate = route && isDeepSeekOfficialProvider(route)
        ? estimateCostFromBucketsCny([{ provider: route, model, buckets }]) : undefined
      const amount = estimate?.unpricedTokens === 0 ? estimate.total : undefined
      totals = accumulate(totals, usage, amount)
      if (turn !== undefined) {
        turns.set(turn, accumulate(turns.get(turn), usage, amount))
        if (child) {
          const group = workers.get(turn) ?? new Map<string, Totals>()
          group.set(child.id, accumulate(group.get(child.id), usage, amount))
          workers.set(turn, group)
        }
        if (turns.size > 12) {
          const oldest = turns.keys().next().value!
          turns.delete(oldest)
          workers.delete(oldest)
        }
      }
      changed = true
    },
    restoreChildren(turn: number, children: { id: string; usage: Totals }[]) {
      if (workers.has(turn) || !Array.isArray(children) || !children.length ||
          children.length > 100 || new Set(children.map(c => c?.id)).size !== children.length ||
          children.some(c => typeof c?.id !== 'string' || !c.id || !c.usage ||
            ![c.usage.input, c.usage.output, c.usage.cacheRead, c.usage.cacheWrite]
              .every(n => Number.isSafeInteger(n) && n >= 0) ||
            (c.usage.cost && (c.usage.cost.currency !== 'CNY' || c.usage.cost.source !== 'estimate' ||
              !Number.isFinite(c.usage.cost.amount) || c.usage.cost.amount < 0)))) return false
      const billed = turns.get(turn)?.cost
      for (const { usage } of children) {
        totals = accumulate(totals, usage, usage.cost?.amount)
        turns.set(turn, accumulate(turns.get(turn), usage, usage.cost?.amount))
      }
      if (billed?.source === 'backend') turns.get(turn)!.cost = billed
      workers.set(turn, new Map(children.map(c => [c.id, c.usage])))
      changed = true
      return true
    },
    observe(event: AgentEvent) {
      if (event.type === 'turn.end' && !event.cost && report) {
        report = undefined
        changed = true
      }
      if (event.type === 'turn.end' && event.cost) {
        const current = turns.get(event.turn)
        if (current && report?.source === 'backend' && event.cost.source === 'backend' &&
            report.currency === event.cost.currency && event.cost.amount >= report.amount) {
          // Remove floating-point subtraction noise before comparing decimal
          // charges with a turn limit (e.g. 0.011 - 0.008 should be 0.003).
          const amount = Number((event.cost.amount - report.amount).toPrecision(15))
          turns.set(event.turn, { ...current, cost: { ...event.cost, amount } })
        }
        report = event.cost
        changed = true
      }
      if (event.type === 'compaction.start') {
        start = event
        checkpoint = false
      }
      if (start && event.type === 'user.message' && event.source === 'compaction') checkpoint = true
      if (event.type === 'compaction.end') {
        const entry: Compaction = {
          trigger: start?.trigger, startedAt: start?.time, endedAt: event.time,
          outcome: !event.ok ? 'failed' : (event.contextReplaced || checkpoint) ? 'replaced' : 'ended',
          preTokens: event.preTokens, postTokens: event.postTokens,
        }
        compactions = [entry, ...compactions].slice(0, 10)
        checkpoint = false
        start = undefined
        changed = true
      }
    },
    snapshot(full = false) {
      if (!full && !changed) return undefined
      changed = false
      return {
        session: report ? { ...totals, cost: report } : totals,
        turns: Array.from(turns, ([turn, usage]) => ({
          turn, ...usage,
          ...(workers.has(turn) && { children: Array.from(workers.get(turn)!, ([id, usage]) => ({ id, usage })) }),
        })).reverse(),
        compactions,
      }
    },
  }
}
