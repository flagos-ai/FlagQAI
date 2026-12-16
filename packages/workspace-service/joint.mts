import type { Study } from "../../apps/web/src/state/research.ts";
export type Axis = { name: string; lower: number; upper: number };
export const methods = ["grid", "random", "spsa", "cobyla"] as const;
export type Joint = {
  axes: Axis[];
  method: (typeof methods)[number];
  seed: number;
};
export const defaultAxis = (i: number): Axis => ({
  name: ["gamma", "beta", "gamma2", "beta2"][i],
  lower: 0,
  upper: i % 2 ? 1.57079633 : 3.14159265,
});
export const jointDefaults = (): Joint => ({
  axes: [defaultAxis(0), defaultAxis(1)],
  method: "grid",
  seed: 42,
});
export function jointError(j: Joint) {
  if (
    !j ||
    !methods.includes(j.method) ||
    !Array.isArray(j.axes) ||
    j.axes.length < 2 ||
    j.axes.length > 4
  )
    return "Choose 2–4 parameters and a search method.";
  if (!Number.isInteger(j.seed) || j.seed < 0 || j.seed > 4294967295)
    return "Use an integer seed from 0 to 4294967295.";
  const names = new Set();
  for (const a of j.axes) {
    if (
      !a ||
      typeof a.name !== "string" ||
      !/^[a-z][a-z0-9_]{0,15}$/.test(a.name) ||
      names.has(a.name) ||
      "score sample reset emit cut probabilities x h ry rz rx cx pi sin cos tan len list min max range sum abs round int float sqrt exp log and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield"
        .split(" ")
        .includes(a.name)
    )
      return "Use distinct lowercase parameter names, e.g. gamma and beta.";
    names.add(a.name);
    if (
      ![a.lower, a.upper].every(
        (v) => Number.isFinite(v) && Math.abs(v) <= 1e12,
      ) ||
      a.lower >= a.upper
    )
      return "Enter increasing bounds within ±10¹² for " + a.name + ".";
  }
  return "";
}
export const bounds = (j: Joint) =>
  j.axes
    .map((a) => a.name + " ∈ [" + a.lower + ", " + a.upper + "]")
    .join(", ");
export function design(j: Joint, direction: string) {
  return (
    "Joint optimization. " +
    direction +
    "imize a single score. " +
    bounds(j) +
    ". Write the restricted Python body for ONE evaluation only. All named parameters are supplied as real variables. Use each in the circuit or simulation and never assign them. Start with reset, use at most 5 simulations, then assign the measured numeric objective to score. Do not call emit or loop over parameters. The workspace supplies the sweep and emit call."
  );
}
export function jointProgram(
  j: Joint,
  body: string,
  grid: number[],
  vectors: number[][],
) {
  if (/\bemit\s*\(/.test(body) || !/^\s*score\s*=/m.test(body))
    throw Error("Assign the result to score without calling emit.");
  const names = j.axes.map((a) => a.name);
  for (const name of names)
    if (
      !new RegExp("\\b" + name + "\\b").test(body) ||
      new RegExp("\\b" + name + "\\s*=(?!=)").test(body)
    )
      throw Error("Use the supplied " + name + " without assigning it.");
  const rows = vectors.map((v, i) => [grid[i], ...v]);
  const code =
    "for sample," +
    names.join(",") +
    " in " +
    JSON.stringify(rows) +
    ":\n    score=[]\n" +
    body
      .split("\n")
      .map((l) => "    " + l)
      .join("\n") +
    "\n    emit('score',sample,score)";
  if (code.length > 6000)
    throw Error("Shorten the evaluation to fit the grid.");
  return code;
}
export function history(s: Study) {
  return s.trials.flatMap((t, i) =>
    t.error
      ? []
      : t.points.flatMap((p, k) =>
          t.vectors?.[k] ? [{ ...p, v: t.vectors[k], round: i + 1 }] : [],
        ),
  );
}
export function coordinate(j: Joint, v: number[]) {
  return j.axes.map((a, i) => a.name + "=" + v[i]).join(", ");
}
export function bestPath(s: Study) {
  const rows = history(s);
  let best: (typeof rows)[number] | undefined;
  return rows.map((p) => {
    if (
      !best ||
      (s.limits.optimize?.direction === "min" ? p.y < best.y : p.y > best.y)
    )
      best = p;
    return { ...p, best };
  });
}
const clip = (v: number) => Math.max(0, Math.min(1, v));
export function candidates(s: Study, j: Joint) {
  const good = s.trials.filter((t) => !t.error && t.points.length);
  const n = good.length,
    seen = history(s);
  const unscale = (v: number[]) =>
    j.axes.map((a, i) => (v[i] - a.lower) / (a.upper - a.lower));
  const scale = (v: number[]) =>
    j.axes.map((a, i) =>
      Math.max(
        a.lower,
        Math.min(a.upper, a.lower + clip(v[i]) * (a.upper - a.lower)),
      ),
    );
  let seed = (j.seed + Math.imul(n, 0x9e3779b9)) >>> 0;
  const rng = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  if (j.method === "random")
    return Array.from({ length: 9 }, () => scale(j.axes.map(rng)));
  if (j.method === "spsa") {
    // Center and paired perturbations in normalized coordinates.
    let center = j.axes.map(() => 0.5);
    const last = good.at(-1);
    if (last?.vectors) {
      const [x, plus, minus] = last.vectors.map(unscale);
      const delta =
        (last.points[1].y - last.points[2].y) *
        (s.limits.optimize?.direction === "min" ? -1 : 1);
      center = x.map((v, i) =>
        clip(
          v +
            ((0.12 / Math.pow(n, 0.602)) * delta) /
              (plus[i] - minus[i] || Infinity),
        ),
      );
    }
    const d = center.map(
      () => ((rng() < 0.5 ? -1 : 1) * 0.15) / Math.pow(n + 1, 0.101),
    );
    return [
      center,
      center.map((v, i) => v + d[i]),
      center.map((v, i) => v - d[i]),
    ].map(scale);
  }
  const best = bestPath(s).at(-1)?.best;
  const center = best ? unscale(best.v) : j.axes.map(() => 0.5);
  const radius = 0.5 / (j.axes.length === 2 ? 4 : 2) ** n;
  let grid: number[][] = [[]];
  for (const x of center) {
    const choices =
      j.axes.length === 2
        ? [-0.75, -0.25, 0.25, 0.75].map((k) => x + radius * k)
        : [x - radius * 0.5, x + radius * 0.5];
    grid = grid.flatMap((row) => choices.map((v) => [...row, v]));
  }
  const keys = new Set(seen.map((p) => JSON.stringify(p.v)));
  return grid.map(scale).filter((v) => {
    const key = JSON.stringify(v);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}
export function jointCSV(s: Study) {
  const j = s.limits.optimize!.joint!;
  return [
    [
      "round",
      "evaluation",
      ...j.axes.map((a) => a.name),
      "score",
      "best_so_far",
    ],
    ...bestPath(s).map((p) => [p.round, p.x, ...p.v, p.y, p.best.y]),
  ]
    .map((r) => r.join(","))
    .join("\r\n");
}
