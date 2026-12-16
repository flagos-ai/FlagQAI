import {
  coordinate,
  history,
} from "../../../../packages/workspace-service/joint.mts";
import type { Study, Point } from "./research.ts";
import { previewStateDistribution } from "./saved-state.ts";

export type Kind = "line" | "bar" | "heatmap" | "bloch";
export type Sample = { x: number; y: number; label?: string; params?: string };
export type Series = { name: string; points: Sample[] };
export type Vector = [number, number][];
export type Plot = {
  title: string;
  series: Series[];
  x: string;
  y: string;
  kind: Kind;
  direction?: "min" | "max";
  vector?: Vector;
  analysis?: string;
  note?: string;
};
export function groupPoints(points: Point[], prefix = ""): Series[] {
  const map = new Map<string, Sample[]>();
  for (const { x, y, metric } of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (!map.has(metric)) map.set(metric, []);
    map.get(metric)!.push({ x, y });
  }
  return [...map].map(([name, points]) => ({
    name: prefix + name,
    points: points.sort((a, b) => a.x - b.x),
  }));
}
export function studyPlot(s: Study): Plot {
  const link = s.link;
  const original =
    link?.trials.flatMap((t, i) =>
      t.error
        ? []
        : groupPoints(
            t.points,
            (link.origin ?? link.group) + " · R" + (i + 1) + " · ",
          ),
    ) ?? [];
  const current = s.trials.flatMap((t, i) =>
    t.error ? [] : groupPoints(t.points, "R" + (i + 1) + " · "),
  );
  const joint = s.limits?.optimize?.joint;
  if (joint) {
    const params = new Map(
      history(s).map((p) => [p.x, coordinate(joint, p.v)]),
    );
    for (const series of current)
      for (const p of series.points) p.params = params.get(p.x);
  }
  const comparison = link?.comparison;
  const baseline =
    comparison?.trials.flatMap((t, i) =>
      t.error
        ? []
        : groupPoints(t.points, comparison.group + " · R" + (i + 1) + " · "),
    ) ?? [];
  const series = [...current, ...original, ...baseline];
  const tags = (current.length ? s.trials : (link?.trials ?? [])).flatMap(
    (t) => (t.error ? [] : t.points.map((p) => p.metric)),
  );
  const probability =
    tags.length > 0 &&
    tags.every((m) => /^(p|probability|prob|p\(.+\))$/i.test(m)) &&
    series.every((r) => r.points.every((p) => p.y >= 0 && p.y <= 1.00001));
  const noise = tags.some((m) => /noise|noisy|flip|readout/i.test(m));
  const grid =
    tags.length > 1 && tags.every((m) => /^(scan|beta|β)[ _=:]/i.test(m));
  const chart = s.chart ?? link?.chart;
  const kind = chart?.kind ?? (probability ? "bar" : grid ? "heatmap" : "line");
  return {
    title:
      s.goal.length > 45
        ? chart
          ? chart.y + " vs " + chart.x
          : "Research · " + s.group
        : s.goal,
    series,
    kind,
    x:
      chart?.x ||
      (probability ? "Basis index" : noise ? "Noise parameter" : "x"),
    y: chart?.y || (probability ? "Probability" : "Value"),
    direction: chart?.direction,
    analysis: s.analysis,
    note: joint
      ? "Evaluation order · " + joint.method
      : link
        ? (link.mode === "ask" ? "Recorded data · " : "Comparison with ") +
          link.group +
          (current.length
            ? " · Check matching axes and units before comparing."
            : "")
        : chart
          ? "Agent chart suggestion"
          : noise
            ? "Noise sweep · check the error model in the study."
            : "Recorded research points",
  };
}
export function amplitudes(state: unknown, n: number): Vector | undefined {
  const dist = previewStateDistribution(state, n);
  if (!dist || Math.abs(dist.total_probability - 1) > 1e-4) return;
  const v = state as { complex: boolean; values: any[] };
  return v.complex ? v.values : v.values.map((a) => [a, 0]);
}
export function bloch(v: Vector, q: number) {
  const n = Math.log2(v.length);
  if (
    !Number.isInteger(n) ||
    n < 1 ||
    n > 20 ||
    !Number.isInteger(q) ||
    q < 0 ||
    q >= n
  )
    throw Error("Invalid qubit");
  const mask = 2 ** (n - q - 1);
  let x = 0,
    y = 0,
    z = 0,
    norm = 0;
  for (let i = 0; i < v.length; i++) {
    if (i & mask) continue;
    const [a, b] = v[i],
      [c, d] = v[i + mask];
    x += 2 * (a * c + b * d);
    y += 2 * (a * d - b * c);
    z += a * a + b * b - c * c - d * d;
    norm += a * a + b * b + c * c + d * d;
  }
  if (!Number.isFinite(norm) || Math.abs(norm - 1) > 1e-4)
    throw Error("Incomplete state");
  return {
    x: x / norm,
    y: y / norm,
    z: z / norm,
    length: Math.hypot(x, y, z) / norm,
  };
}
export function probabilityPlot(
  title: string,
  counts: Record<string, number>,
  vector?: Vector,
): Plot {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const n = vector ? Math.log2(vector.length) : 0;
  const data = total
    ? Object.entries(counts).map(([label, k]) => ({ label, y: k / total }))
    : (vector?.map(([a, b], i) => ({
        label: i.toString(2).padStart(n, "0"),
        y: a * a + b * b,
      })) ?? []);
  data.sort((a, b) => b.y - a.y || a.label.localeCompare(b.label));
  return {
    title,
    series: [
      {
        name: total ? "Measured" : "Statevector",
        points: data.slice(0, 256).map((p, x) => ({ ...p, x })),
      },
    ],
    kind: "bar",
    x: "Basis state",
    y: "Probability",
    vector,
    note:
      (total ? total + " shots" : "Exact statevector") +
      (data.length > 256 ? " · Top 256 only" : ""),
  };
}
export function summary(s: Series, direction?: Plot["direction"]) {
  const ordered = [...s.points].sort((a, b) => a.y - b.y);
  const q1 = ordered[Math.floor(ordered.length * 0.25)]?.y,
    q3 = ordered[Math.floor(ordered.length * 0.75)]?.y;
  const margin = 1.5 * (q3 - q1);
  const outliers =
    ordered.length >= 8
      ? ordered.filter((p) => p.y < q1 - margin || p.y > q3 + margin)
      : [];
  const first = s.points[0],
    last = s.points.at(-1)!;
  return {
    low: ordered[0],
    high: ordered.at(-1)!,
    best:
      direction === "min"
        ? ordered[0]
        : direction === "max"
          ? ordered.at(-1)
          : undefined,
    delta: last.y - first.y,
    outliers,
  };
}
export function csv(series: Series[], x: string, y: string) {
  const cell = (v: string | number) =>
    typeof v === "number"
      ? String(v)
      : '"' +
        (/^\s*[=@+\-]/.test(v) ? "'" : "") +
        v.replaceAll('"', '""') +
        '"';
  return [
    ["Series", x, y, "Parameters"],
    ...series.flatMap((s) =>
      s.points.map((p) => [s.name, p.label ?? p.x, p.y, p.params ?? ""]),
    ),
  ]
    .map((row) => row.map(cell).join(","))
    .join("\r\n");
}
