import {
  type Joint,
  jointError,
  design,
  bounds,
  coordinate,
  history,
} from "./joint.mts";
import type { Study, Trial, Point } from "../../apps/web/src/state/research.ts";
export type Optimization = {
  joint?: Joint;
  direction: "min" | "max";
  lower: number;
  upper: number;
  target?: number;
  tolerance: number;
  patience: number;
};
export const standard: Optimization = {
  direction: "max",
  lower: 0,
  upper: 3.14159265,
  tolerance: 0.0001,
  patience: 2,
};
export function invalid(o: Optimization) {
  const bounded = (n: number) => Number.isFinite(n) && Math.abs(n) <= 1e12;
  if (!o || !["min", "max"].includes(o.direction))
    return "Choose minimize or maximize.";
  if (!bounded(o.lower) || !bounded(o.upper) || o.lower >= o.upper)
    return "Enter increasing bounds within ±10¹².";
  if (o.target !== undefined && !bounded(o.target))
    return "Enter a finite target within ±10¹².";
  if (!bounded(o.tolerance) || o.tolerance < 0)
    return "Use a non-negative absolute tolerance.";
  if (!Number.isInteger(o.patience) || o.patience < 1 || o.patience > 9)
    return "Patience must be 1–9 rounds.";
  return o.joint === undefined ? "" : jointError(o.joint);
}
export function instructions(o: Optimization) {
  if (o.joint) return design(o.joint, o.direction);
  return (
    "Adaptive optimization. " +
    o.direction +
    "imize a single score for the user's goal over theta in [" +
    o.lower +
    ", " +
    o.upper +
    "]. Explain the choice of parameter and objective. Return one restricted Python block for ONE evaluation. theta is a pre-defined real number. Use theta in the circuit or simulation, do not assign it or loop over it. Start with reset, use at most 8 simulations per evaluation. End with exactly one emit('score',theta,value) where value is the measured objective. The workspace generates all grids and handles convergence."
  );
}
export function sweep(body: string, grid: number[]) {
  const code =
    "for theta in " +
    JSON.stringify(grid) +
    ":\n" +
    body
      .split("\n")
      .map((l) => "    " + l)
      .join("\n");
  if (code.length > 6000)
    throw Error(
      "Shorten the evaluation to fit the 6000 character grid program.",
    );
  return code;
}
export function validateSweep(t: Trial) {
  if (!t.grid || t.error) return;
  if (
    t.points.length !== t.grid.length ||
    t.points.some((p, i) => p.metric !== "score" || p.x !== t.grid![i])
  ) {
    t.points = [];
    t.error = "Emit exactly one score at each supplied parameter, in order.";
  }
}
// Derive the next bracket only from persisted measurements, including after resume.
export function optimization(s: Study) {
  const o = s.limits.optimize;
  if (!o) return;
  const problem = invalid(o);
  if (problem) throw Error(problem);
  const sign = o.direction === "max" ? 1 : -1;
  let best: Point | undefined,
    stale = 0,
    anchor: number | undefined,
    body: string | undefined;
  const all: Point[] = [];
  for (const t of s.trials) {
    if (t.error || !t.points.length) continue;
    body ??= t.body;
    for (const p of t.points) {
      all.push(p);
      if (!best || sign * (p.y - best.y) > 0) best = p;
    }
    if (
      best &&
      (anchor === undefined || sign * (best.y - anchor) > o.tolerance)
    ) {
      anchor = best.y;
      stale = 0;
    } else if (
      o.joint?.method !== "cobyla" ||
      all.length > o.joint.axes.length + 1
    )
      stale++;
  }
  const grid: number[] = [];
  function sample(a: number, b: number, n: number) {
    for (let i = 1; i < n; i++) {
      const x = a + (b - a) * (i / n);
      if (x > a && x < b && !grid.includes(x)) grid.push(x);
    }
  }
  let reason = "";
  if (!best && !o.joint) {
    grid.push(o.lower);
    sample(o.lower, o.upper, 8);
    grid.push(o.upper);
  } else {
    if (!best) return { best, stale, body, grid, reason, count: all.length };
    if (!o.joint) {
      all.sort((a, b) => a.x - b.x);
      const ix = all.indexOf(best);
      if (ix > 0) sample(all[ix - 1].x, best.x, 5);
      if (ix + 1 < all.length) sample(best.x, all[ix + 1].x, 5);
    }
    if (o.target !== undefined && sign * (best.y - o.target) >= 0)
      reason = "Target reached";
    else if (s.trials.at(-1)?.error)
      reason = "Refinement failed · previous best retained";
    else if (stale >= o.patience)
      reason =
        "Plateau · improvement ≤ " + o.tolerance + " over " + stale + " rounds";
    else if (!o.joint && !grid.length) reason = "Parameter precision limit";
  }
  return { best, stale, body, grid, reason, count: all.length };
}
export function optimizationSummary(s: Study) {
  const o = s.limits.optimize,
    r = optimization(s);
  if (!o || !r) return "";
  return [
    o.joint
      ? o.joint.method +
        " · " +
        o.direction +
        " · " +
        bounds(o.joint) +
        (["random", "spsa"].includes(o.joint.method)
          ? " · seed " + o.joint.seed
          : "")
      : o.direction + " score · θ ∈ [" + o.lower + ", " + o.upper + "]",
    o.target === undefined ? "" : "target " + o.target,
    "tolerance " + o.tolerance + " · patience " + o.patience,
    r.best
      ? "Best tested " +
        r.best.y +
        " at " +
        (o.joint
          ? coordinate(
              o.joint,
              history(s).find((p) => p.x === r.best?.x)?.v ?? [],
            )
          : "θ = " + r.best.x) +
        " · " +
        r.count +
        " points · plateau " +
        r.stale +
        "/" +
        o.patience
      : "Awaiting measurements",
  ]
    .filter(Boolean)
    .join(" · ");
}
