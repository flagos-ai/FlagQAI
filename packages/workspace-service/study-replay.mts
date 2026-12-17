import { archivedRounds } from "../../apps/web/src/state/study-export.ts";
import {
  researchSource,
  collect,
  type Point,
  type Study,
} from "../../apps/web/src/state/research.ts";
import type { PythonRun } from "../../apps/web/src/api/python-runs.ts";
export const replayPrefix = "flagqai.study.reproduce.v1\n";
export const tolerance = 1e-6;
type Parent = {
  id: string;
  session: string;
  native: string;
  backend: string;
  status: string;
  study: Study;
};
type Versions = { python?: string; flagquantum?: string; torch?: string };
export const dependencies = ["python", "flagquantum", "torch"] as const;
export function replayRequest(parent: Parent) {
  if (parent.status !== "completed" || !/^[a-f0-9]{32}$/.test(parent.id))
    throw Error("Choose a completed research task.");
  const s = parent.study;
  const rounds = [
    ...s.trials,
    ...(s.link?.trials ?? []),
    ...(s.link?.comparison?.trials ?? []),
  ].filter((t) => !t.error && t.points.length).length;
  if (!rounds) throw Error("No successful rounds to reproduce.");
  return {
    session: parent.session,
    native: parent.native,
    backend: parent.backend,
    goal: "Reproduce " + s.group + " · " + s.goal.slice(0, 100),
    prompt: replayPrefix + parent.id,
    limits: { minutes: 30, tokens: 2000, rounds: Math.min(10, rounds) },
  };
}
export function environment(before: Versions, after: Versions) {
  const changed = dependencies.some(
    (k) => before[k] && after[k] && before[k] !== after[k],
  );
  return changed
    ? "Changed"
    : dependencies.every((k) => before[k] && after[k])
      ? "Matched"
      : "Unknown";
}
export function comparePoints(before: Point[], after: Point[]) {
  const differences = [];
  let maximum: number | null = null,
    matched = 0;
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const a = before[i],
      b = after[i];
    if (
      !a ||
      !b ||
      a.metric !== b.metric ||
      !Number.isFinite(a.x) ||
      !Number.isFinite(b.x) ||
      Math.abs(a.x - b.x) > 1e-10 ||
      !Number.isFinite(a.y) ||
      !Number.isFinite(b.y)
    ) {
      differences.push({ index: i, before: a, after: b, delta: null });
      continue;
    }
    const delta = Math.abs(a.y - b.y);
    maximum = Math.max(maximum ?? 0, delta);
    if (delta > tolerance)
      differences.push({ index: i, before: a, after: b, delta });
    else matched++;
  }
  return { maximum, matched, differences };
}
type Round = ReturnType<typeof comparePoints> & {
  key: string;
  id: string;
  original: string;
  before: Versions;
  after: Versions;
  expected: number;
  error?: string;
};
export type Replay = {
  source: string;
  group: string;
  total: number;
  excluded: string[];
  rounds: Round[];
  tolerance: number;
};
export function overview(report: Replay) {
  const { rounds, total } = report;
  const states = rounds.map((r) => environment(r.before, r.after));
  const env = states.includes("Changed")
    ? "Changed"
    : states.includes("Unknown") || rounds.length !== total
      ? "Unknown"
      : "Matched";
  const max = rounds.flatMap((r) => (r.maximum === null ? [] : [r.maximum]));
  const failed = rounds.some((r) => r.error);
  const verdict = failed
    ? "Execution failed"
    : rounds.length !== total || !total
      ? "Incomplete"
      : rounds.some((r) => r.differences.length)
        ? "Differences found"
        : env === "Matched"
          ? "Reproduced"
          : "Values match · environment " + env.toLowerCase();
  return {
    environment: env,
    verdict,
    maximum: max.length ? Math.max(...max) : null,
    matched: rounds.reduce((n, r) => n + r.matched, 0),
    expected: rounds.reduce((n, r) => n + r.expected, 0),
    finished: rounds.filter((r) => !r.error).length,
  };
}
export async function replayStudy(
  s: Study,
  parent: Parent,
  io: {
    read: (id: string) => Promise<PythonRun>;
    run: (source: string, name: string) => Promise<PythonRun>;
    checkpoint: () => void;
    show: (label: string) => void;
  },
) {
  replayRequest(parent);
  const original = parent.study;
  const bundle = await archivedRounds(original, io.read);
  if (bundle.runs.some((r) => !r.verified || !r.id))
    throw Error("Original Python archive unavailable. Cannot verify source.");
  const report: Replay = (s.replay ??= {
    source: parent.id,
    group: original.group,
    total: bundle.runs.length,
    excluded: bundle.excluded,
    rounds: [],
    tolerance,
  });
  if (
    report.source !== parent.id ||
    report.total !== bundle.runs.length ||
    report.rounds.length !== s.trials.length
  )
    throw Error("Invalid reproduction checkpoint.");
  if (original.limits?.optimize?.joint)
    s.limits.optimize = original.limits.optimize;
  s.chart = original.chart ?? original.link?.chart;
  for (const r of bundle.runs.slice(report.rounds.length)) {
    io.checkpoint();
    io.show(
      "Reproducing " +
        r.key +
        " · " +
        (report.rounds.length + 1) +
        "/" +
        report.total,
    );
    const source = researchSource(r.code);
    const run = await io.run(source, "Reproduce · " + s.group + " · " + r.key);
    if (run.source !== source || !run.id || run.id === r.id)
      throw Error("Unexpected replay source or identifier.");
    const packages = run.runtime?.environment_manifest?.packages as
      | Record<string, string>
      | undefined;
    const before = {
      python: r.runtime.python,
      flagquantum: r.runtime.flagquantum,
      torch: r.runtime.torch,
    };
    const after = {
      python: run.runtime?.python,
      flagquantum: run.runtime?.sdk_version ?? undefined,
      torch: packages?.torch,
    };
    let points: Point[] = [],
      error: string | undefined;
    try {
      points = collect(run);
    } catch (e) {
      error = (e as Error).message;
    }
    report.rounds.push({
      key: r.key,
      original: r.id!,
      id: run.id,
      before,
      after,
      error,
      expected: r.points.length,
      ...comparePoints(r.points, points),
    });
    s.trials.push({
      plan: "Replay of " + r.key,
      code: r.code,
      vectors: r.vectors,
      points,
      id: run.id,
      error,
    });
    io.show("Checked " + report.rounds.length + "/" + report.total);
  }
  const summary = overview(report);
  s.reason = summary.verdict;
  return summary;
}
