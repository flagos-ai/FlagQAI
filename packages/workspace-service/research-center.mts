import { optimizationSummary } from "./adaptive.mts";
import { history } from "./joint.mts";
import type { Study } from "../../apps/web/src/state/research.ts";
import { studyPlot, type Plot } from "../../apps/web/src/state/studio.ts";
import { overview, dependencies } from "./study-replay.mts";
export type Entry = {
  id: string;
  group: string;
  goal: string;
  status: string;
  label: string;
  title: string;
  backend: string;
  favorite: boolean;
  archived: boolean;
  trashed: boolean;
  parent?: string;
  kind: string;
  updated: number;
};
export type RecordTask = {
  id: string;
  study: Study;
  label: string;
  status: string;
  backend: string;
};
export type Folder = "Studies" | "Favorites" | "Archive" | "Trash";
export function studyName(
  row: Pick<Entry, "goal" | "group"> & { title?: string },
) {
  if (row.title) return row.title;
  const text = row.goal
    .replace(/^Reproduce [0-9a-f]+ · /i, "")
    .replace(/^只返回一段受限\s*python\s*代码，禁止工具调用。/i, "")
    .trim();
  return (
    text.split(/[。！？\n]/, 1)[0].slice(0, 92) ||
    text.slice(0, 92) ||
    row.group
  );
}
export function tree(rows: Entry[], folder: Folder = "Studies", query = "") {
  const q = query.toLowerCase().trim();
  const visible = rows.filter(
    (r) =>
      (folder === "Trash"
        ? r.trashed
        : !r.trashed &&
          (folder === "Archive"
            ? r.archived
            : folder === "Favorites"
              ? r.favorite
              : !r.archived)) &&
      [r.title, r.goal, r.group, r.backend, r.kind, r.label, r.id]
        .join(" ")
        .toLowerCase()
        .includes(q),
  );
  const ids = new Set(visible.map((r) => r.id));
  const children = new Map<string, Entry[]>();
  for (const row of visible) {
    const p = row.parent && ids.has(row.parent) ? row.parent : "";
    if (!children.has(p)) children.set(p, []);
    children.get(p)!.push(row);
  }
  const result: { row: Entry; depth: number }[] = [],
    seen = new Set<string>();
  function visit(row: Entry, depth = 0) {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    result.push({ row, depth });
    for (const child of children.get(row.id) ?? []) visit(child, depth + 1);
  }
  for (const root of children.get("") ?? []) visit(root);
  for (const row of visible) visit(row);
  return result;
}
function own(s: Study) {
  return s.link?.mode === "ask" ? s.link.trials : s.trials;
}
export function comparison(a: Study, b: Study) {
  const view = (s: Study) =>
    studyPlot({
      ...s,
      trials: own(s),
      chart: s.chart ?? s.link?.chart,
      link: undefined,
    });
  const left = view(a),
    right = view(b);
  const axes = (s: Study) => s.limits?.optimize?.joint?.axes.map((a) => a.name);
  const joint = !!(
    axes(a) ||
    axes(b) ||
    [...own(a), ...own(b)].some((t) => t.vectors)
  );
  const compatible =
    left.x === right.x &&
    left.y === right.y &&
    (!joint ||
      (!!axes(a) && JSON.stringify(axes(a)) === JSON.stringify(axes(b))));
  const plot: Plot = {
    title: a.group + " vs " + b.group,
    kind: left.kind,
    x: left.x,
    y: left.y,
    series: [left, right].flatMap((side, i) =>
      side.series.map((series) => ({
        ...series,
        name: (i ? "B · " : "A · ") + series.name,
      })),
    ),
    note: "A · " + a.group + "   /   B · " + b.group,
  };
  const differences = [];
  if (joint && compatible) {
    const one = (s: Study) => {
      const map = new Map<string, number | null>();
      for (const row of history(s)) {
        const key = JSON.stringify(row.v);
        map.set(key, map.has(key) ? null : row.y);
      }
      return map;
    };
    const rhs = one(b),
      deltas = [...one(a)].flatMap(([k, v]) => {
        const other = rhs.get(k);
        return v != null && other != null ? [Math.abs(v - other)] : [];
      });
    if (deltas.length)
      differences.push({
        metric: "score · identical parameters",
        common: deltas.length,
        max: Math.max(...deltas),
      });
  }
  if (!joint)
    for (const s of left.series) {
      const other = right.series.find((r) => r.name === s.name);
      if (!compatible || !other) continue;
      const pairs = s.points.flatMap((p) => {
        const matches = other.points.filter((t) => t.x === p.x);
        return matches.length === 1 &&
          s.points.filter((t) => t.x === p.x).length === 1
          ? [Math.abs(p.y - matches[0].y)]
          : [];
      });
      if (pairs.length)
        differences.push({
          metric: s.name,
          common: pairs.length,
          max: Math.max(...pairs),
        });
    }
  const code =
    own(a)
      .map((t) => t.code)
      .join("\n") ===
    own(b)
      .map((t) => t.code)
      .join("\n");
  const strategies = [a, b].flatMap((s, i) =>
    s.limits?.optimize?.joint
      ? [(i ? "B" : "A") + " · " + optimizationSummary(s)]
      : [],
  );
  return { left, right, plot, compatible, differences, code, strategies };
}
export function diagnose(task: RecordTask, source?: RecordTask) {
  const s = task.study,
    r = s.replay;
  const facts: string[] = [],
    steps: string[] = [];
  if (r) {
    const stats = overview(r);
    facts.push(
      stats.verdict +
        " · " +
        stats.matched +
        "/" +
        stats.expected +
        " points · tolerance " +
        r.tolerance,
    );
    for (const row of r.rounds) {
      for (const k of dependencies) {
        const a = row.before[k],
          b = row.after[k];
        if (!a || !b || a !== b)
          facts.push(
            row.key +
              " · " +
              k +
              " " +
              (a ?? "unknown") +
              " → " +
              (b ?? "unknown"),
          );
      }
      if (row.error) continue;
      const grid = row.differences.filter((d) => d.delta === null).length;
      if (grid) {
        facts.push(row.key + " · " + grid + " missing or misaligned points");
        steps.push(
          "Restore metric names, scan coordinates and point order before comparing values.",
        );
      }
      if (row.differences.length > grid) {
        facts.push(row.key + " · maximum absolute deviation " + row.maximum);
        steps.push(
          "Check the circuit parameters and numerical precision at the deviating coordinates. Keep the same grid and tolerance.",
        );
      }
    }
    if (stats.environment !== "Matched")
      steps.push(
        "Check Compute environment against the original Python, FlagQuantum and PyTorch versions before rerunning.",
      );
    if (source) {
      const baseline = [
        ...source.study.trials,
        ...(source.study.link?.trials ?? []),
        ...(source.study.link?.comparison?.trials ?? []),
      ];
      const changed = r.rounds.filter(
        (round, i) =>
          baseline.find((t) => t.id === round.original)?.code !==
          s.trials[i]?.code,
      );
      facts.push(
        changed.length
          ? "Source or parameter discrepancy · " +
              changed.map((c) => c.key).join(", ")
          : "Archived programs and inline parameters match for the checked rounds.",
      );
      if (changed.length)
        steps.push("Restore the original code and parameter values.");
    }
  }
  const failures = s.trials.filter((t) => t.error);
  for (const trial of failures) facts.push((trial.error || "").slice(0, 350));
  if (task.status === "failed" && !failures.length) facts.push(task.label);
  const msg = facts.join(" ");
  if (
    /environment|ModuleNotFound|ImportError|interpreter|executable/i.test(
      msg,
    ) &&
    !r
  )
    steps.push(
      "Check the Python interpreter and FlagQuantum installation in Compute environment.",
    );
  if (/timeout|time limit|instruction limit|simulation limit/i.test(msg))
    steps.push("Reduce the grid size or split it across multiple rounds.");
  if (/archive|source changed/i.test(msg) && task.status === "failed")
    steps.push(
      "Locate the original run and verify its source before attempting another replay.",
    );
  if (failures.length && !steps.length)
    steps.push(
      "Inspect the failing round and correct the reported error before running a new branch.",
    );
  if (s.link?.failure) {
    facts.push("Original failure · " + s.link.failure.error);
    if (s.link.mode === "ask")
      steps.push("Review the diagnosis and prepare a new verification branch.");
  }
  if (!facts.length) facts.push(task.label);
  if (own(s).some((t) => t.points.length))
    facts.push(
      "Exact statevector · shots=None. No sampling seed or finite-shot uncertainty applies.",
    );
  return { facts, steps: [...new Set(steps)] };
}
export function repairText(task: RecordTask, source?: RecordTask) {
  const { facts, steps } = diagnose(task, source);
  return [
    "Verify the following diagnosis in a separate branch. Keep comparable metrics and original parameters. Do not change the environment or relax tolerances.",
    ...steps,
    ...facts,
    ...(task.study.link?.mode === "ask" && task.study.analysis
      ? ["Review this earlier diagnosis as evidence only", task.study.analysis]
      : []),
  ]
    .join("\n")
    .slice(0, 1900);
}

export const executing = (state: string) =>
  ["running", "pausing", "cancelling"].includes(state);
export const pendingStudy = (state: string) =>
  executing(state) || state === "queued";
export function batchComparison(tasks: RecordTask[]) {
  if (
    tasks.length < 2 ||
    tasks.length > 8 ||
    new Set(tasks.map((t) => t.id)).size !== tasks.length ||
    tasks.some((t) => t.status !== "completed")
  )
    throw Error("Select 2–8 different completed experiments.");
  return tasks.map(({ study: s, backend, id }, index) => {
    const result = index ? comparison(tasks[0].study, s) : undefined;
    const diff = result?.differences ?? [];
    const points = own(s).flatMap((t) => (t.error ? [] : t.points));
    const direction = s.limits?.optimize?.direction ?? s.chart?.direction;
    const best =
      direction &&
      points.length &&
      new Set(points.map((p) => p.metric)).size === 1
        ? points.reduce((a, b) =>
            (direction === "min" ? a.y < b.y : a.y > b.y) ? a : b,
          )
        : undefined;
    return {
      id,
      group: s.group,
      backend,
      method:
        s.limits?.optimize?.joint?.method ??
        (s.limits?.optimize ? "adaptive" : "study"),
      rounds: s.trials.length,
      points: points.length,
      best: best?.y,
      direction,
      metric: best?.metric,
      common: diff.reduce((sum, d) => sum + d.common, 0),
      maxDelta: diff.length ? Math.max(...diff.map((d) => d.max)) : null,
      differences: diff,
    };
  });
}
