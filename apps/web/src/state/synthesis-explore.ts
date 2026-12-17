import type { CompiledProgram } from "../contracts/quantum-workspace";
import type { SynthesisSettings } from "./synthesis-recipe";
import { synthesisLinks } from "./synthesis-links.ts";

export function heatLines(c: CompiledProgram, body: string, offset: number) {
  const { byLine, byGate, operations } = synthesisLinks(c, body, offset);
  const peak = Math.max(1, ...Array.from(byLine.values(), (g) => g.size));
  const cleanup = new Map<number, Set<number>>();
  const sites = new Map<string, number>();
  for (const { site, gates, line } of operations) {
    sites.set(site.id, line);
    if (site.action === "uncompute" || site.action === "phase_inverse") {
      const ids = cleanup.get(line) ?? new Set<number>();
      for (const g of gates) ids.add(g);
      cleanup.set(line, ids);
    }
  }
  const aux = new Map<number, Set<number>>();
  const ports = new Set(c.synthesis_ports);
  for (const g of c.synthesis_logical ?? [])
    for (const id of g.source_ids ?? []) {
      const line = sites.get(id);
      if (!line) continue;
      const ids = aux.get(line) ?? new Set<number>();
      for (const w of g.wires) if (!ports.has(w)) ids.add(w);
      aux.set(line, ids);
    }
  const lines = Array.from(byLine, ([line, gates]) => ({
    line,
    count: gates.size,
    level: Math.ceil((4 * gates.size) / peak),
    cleanup: cleanup.get(line)?.size ?? 0,
    aux:
      c.synthesis_ports && c.synthesis_logical
        ? aux.get(line)?.size
        : undefined,
  })).sort((a, b) => b.count - a.count || a.line - b.line);
  return { lines, mapped: byGate.size };
}

export function variants(s: SynthesisSettings, both: boolean) {
  return (both ? [s.basis, !s.basis] : [s.basis]).flatMap((basis) =>
    (s.chip
      ? [!!s.fixedLayout, !s.fixedLayout]
      : s.calibration
        ? [true]
        : [s.line, !s.line]
    ).flatMap((line) =>
      ([s.objective, s.objective === "width" ? "depth" : "width"] as const).map(
        (objective) =>
          s.chip
            ? { ...s, basis, fixedLayout: line, objective }
            : { ...s, basis, line, objective },
      ),
    ),
  );
}
export type Axis =
  | "qubits"
  | "depth"
  | "gates"
  | "pairs"
  | "tvd"
  | "cost"
  | "swaps";
export function frontier<K extends Axis, T extends Record<K, number>>(
  items: T[],
  x: K,
  y: K,
  ...more: K[]
) {
  const keys = [x, y, ...more];
  return new Set(
    items.filter(
      (p) =>
        !items.some(
          (q) =>
            keys.every((k) => q[k] <= p[k]) && keys.some((k) => q[k] < p[k]),
        ),
    ),
  );
}

export const resources = ["qubits", "depth", "pairs", "gates"] as const;
export type Resource = (typeof resources)[number];
export type Costs = Record<Resource, number>;
export function searchSettings(
  s: SynthesisSettings,
  scope: "current" | "objective" | "basis" | "all",
) {
  if (scope === "current") return [s];
  return variants(s, scope !== "objective").filter(
    (v) =>
      (scope === "all" ||
        (v.line === s.line &&
          (!s.chip || v.fixedLayout === !!s.fixedLayout))) &&
      !(s.native !== undefined && s.basis && !v.basis),
  );
}

// Baseline goes first and wins exact ties. Only compare verified, feasible
// plans. A topology change must have been explicitly enabled for this run.
export function rankPlans<T extends Costs & { settings: SynthesisSettings }>(
  plans: T[],
  target: SynthesisSettings,
  goal: Resource,
  across: boolean,
) {
  const order = [goal, ...resources.filter((k) => k !== goal)];
  const allowed = plans.filter(
    (p) =>
      resources.every((k) => Number.isFinite(p[k]) && p[k] >= 0) &&
      p.qubits <=
        Math.min(target.width, target.chip?.readout.length ?? Infinity) &&
      (!target.depth || p.depth <= Number(target.depth)) &&
      p.settings.chip === target.chip &&
      (target.chip ||
        (across && !target.calibration) ||
        p.settings.line === target.line) &&
      (!target.basis ||
        target.native === undefined ||
        (p.settings.basis && p.settings.native === target.native)),
  );
  const front = frontier(allowed, ...resources);
  const best = [...front].sort((a, b) => {
    for (const k of order) if (a[k] !== b[k]) return a[k] - b[k];
    return 0;
  })[0] as T | undefined;
  return { best, front, order };
}

// Chip batches contain only explicitly selected profiles. Generic batches
// require opt-in before recommending a different topology.
export function recommendPlan<
  T extends Record<Axis, number> & {
    row: { source: string; settings: SynthesisSettings };
  },
>(
  results: T[],
  target: SynthesisSettings,
  goal: Axis,
  current: string,
  across: boolean,
) {
  const metrics: Axis[] = ["qubits", "depth", "gates", "pairs"];
  if (target.chip) metrics.unshift("cost", "swaps");
  if (target.calibration) metrics.push("tvd");
  const order = [goal, ...metrics.filter((k) => k !== goal)];
  const eligible = results.filter(
    (r) =>
      (r.row.settings.line === target.line ||
        (across && !target.calibration)) &&
      r.qubits <= target.width &&
      (!target.depth || r.depth <= Number(target.depth)) &&
      order.every((k) => Number.isFinite(r[k]) && r[k] >= 0),
  );
  eligible.sort((a, b) => {
    for (const k of order) if (a[k] !== b[k]) return a[k] - b[k];
    return Number(b.row.source === current) - Number(a.row.source === current);
  });
  return { best: eligible[0] as T | undefined, count: eligible.length, order };
}

// Only a strict improvement in the user's primary goal resets patience.
// Tie-breakers can change the preferred plan without extending the budget.
export function roundProgress(best: number, stale: number, values: number[]) {
  const next = Math.min(best, ...values);
  const idle = next < best ? 0 : stale + 1;
  return { best: next, stale: idle, stop: idle >= 2 };
}
export function optimizationStrategy(
  goal: Resource,
  cost: Costs,
  routing: number | null,
  idle: number,
) {
  if (idle)
    return "Change the algebraic decomposition. Factor common terms or exploit the exact UInt bounds instead of renaming intermediates.";
  if (routing && routing * 4 >= cost.gates)
    return "Routing is expensive. Reduce interactions between distant registers and reuse local intermediates.";
  if (goal === "qubits")
    return "Reduce simultaneously live scratch registers. Inline single-use values and avoid temporary products.";
  if (goal === "depth")
    return "Reduce the critical path by balancing independent sums and products.";
  if (goal === "pairs")
    return "Reduce controlled operations and reversible carry chains; simplify products before addition.";
  return "Eliminate repeated arithmetic and redundant compute/uncompute work on the hottest lines.";
}
