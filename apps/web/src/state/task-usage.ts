import type { AgentUsage, BudgetReading, SessionViewEvent } from "../../../../packages/sdk/index.d.ts";

export function elapsedMs(task: SessionViewEvent["task"], running: boolean, now: number) {
  if (!task) return;
  const end = task.endedAt ?? (running && !task.outcome ? now : undefined);
  if (end === undefined || !Number.isFinite(end) || !Number.isFinite(task.startedAt) ||
      task.startedAt < 0 || end < task.startedAt) return;
  return end - task.startedAt;
}

function totalTokens(usage: AgentUsage) {
  const fields = [usage.input, usage.output, usage.cacheRead ?? 0, usage.cacheWrite ?? 0];
  if (fields.some(n => n === undefined || !Number.isSafeInteger(n) || n < 0)) return;
  const count = fields.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  return Number.isSafeInteger(count) ? count : undefined;
}

export function tokenCount(usage: AgentUsage, language: string) {
  const count = totalTokens(usage);
  return count === undefined ? "—" : count.toLocaleString(language) + " tokens";
}

function validCost(cost: AgentUsage["cost"]) {
  if (!cost || !Number.isFinite(cost.amount) || cost.amount < 0 || !cost.currency ||
      !["backend", "estimate"].includes(cost.source)) return;
  return cost;
}

export function usageCost(charge: AgentUsage["cost"], language: string) {
  const cost = validCost(charge);
  if (!cost) return;
  const value = cost.amount.toLocaleString(language, { maximumSignificantDigits: 5 });
  return (cost.source === "estimate" ? "≈ " : "") + cost.currency + " " + value;
}

// Suppress binary rounding noise at whole percentages without rounding
// near-limit readings up to a warning or stop.
export function budgetPercent(ratio: number) {
  const percent = Math.floor(Number((ratio * 100).toPrecision(15)));
  return Math.min(percent, ratio < 0.8 ? 79 : ratio < 1 ? 99 : Number.MAX_SAFE_INTEGER);
}

// Both limits may be active. The server's alert ratio describes only the
// most constrained one, so derive each gauge from this turn's own sample.
export function budgetMeters(budget: BudgetReading, turn?: AgentUsage) {
  const { tokens, amount, currency } = budget.limits;
  const cost = validCost(turn?.cost);
  const meters = [];
  if (tokens && Number.isSafeInteger(tokens) && tokens > 0) {
    const used = turn && !budget.tokensUnavailable ? totalTokens(turn) : undefined;
    meters.push({ unit: "tokens", limit: tokens, used, estimated: false });
  }
  if (amount && Number.isFinite(amount) && amount > 0 && currency) {
    const charge = !budget.costUnavailable && cost?.currency === currency ? cost : undefined;
    meters.push({ unit: currency, limit: amount, used: charge?.amount, estimated: charge?.source === "estimate" });
  }
  const { seconds } = budget.limits;
  if (seconds && Number.isSafeInteger(seconds) && seconds > 0) {
    const ms = budget.elapsedMs;
    const used = ms !== undefined && Number.isFinite(ms) && ms >= 0 ? ms / 1000 : undefined;
    meters.push({ unit: "seconds", limit: seconds, used, estimated: false });
  }
  return meters.map(meter => {
    const ratio = meter.used === undefined ? undefined : meter.used / meter.limit;
    return { ...meter, ratio, level: ratio === undefined ? "unknown" :
      ratio >= 1 ? "limit" : ratio >= 0.8 ? "warning" : "normal" };
  });
}
