import { optimizationSummary } from "../../../../packages/workspace-service/adaptive.mts";
import { researchSource, collect, type Study, type Point } from "./research.ts";
import type { PythonRun } from "../api/python-runs";
import { studyPlot, csv, summary } from "./studio.ts";

type Runtime = {
  python?: string;
  flagquantum?: string;
  torch?: string;
  matplotlib?: string;
  platform?: string;
};
type Run = {
  key: string;
  id?: string;
  code: string;
  points: Point[];
  vectors?: number[][];
  runtime: Runtime;
  verified: boolean;
};
const version = (v: unknown) =>
  typeof v === "string" && /^\d+[.\da-zA-Z+_-]*$/.test(v) ? v : undefined;
const safe = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("[", "&#91;")
    .replaceAll("]", "&#93;");
const json = (o: unknown) => JSON.stringify(o, null, 2);
const format = (n: number) => String(+n.toPrecision(6));
function objective(raw: string) {
  const goal = raw
    .replace(/^Reproduce [0-9a-f]+ · /i, "")
    .replace(/^只返回一段受限\s*python\s*代码，禁止工具调用。/i, "")
    .replace(/最后在报告回合[\s\S]*$/, "")
    .trim();
  return goal.match(/^研究[^。]+。(?=两组对照)/)?.[0] || goal || raw;
}
const plain = (s: string) =>
  s
    .replace(/^⏵.*$/gm, "")
    .replace(/\\[()]/g, "")
    .replace(/\\rangle/g, "⟩")
    .replace(/\\langle/g, "⟨")
    .replace(/\\(?:ldots|dots)/g, "…")
    .replace(/\\(?:times|cdot)/g, "×")
    .replace(/\*\*|`/g, "")
    .trim();
export async function archivedRounds(
  s: Study,
  load: (id: string) => Promise<PythonRun>,
) {
  const runs: Run[] = [];
  const excluded: string[] = [];
  const groups = [
    { group: s.group, trials: s.trials },
    ...(s.link
      ? [{ group: s.link.origin ?? s.link.group, trials: s.link.trials }]
      : []),
    ...(s.link?.comparison ? [s.link.comparison] : []),
  ];
  for (const g of groups) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(g.group))
      throw Error("Invalid study identifier.");
    for (const [i, t] of g.trials.entries()) {
      const key = g.group + "-R" + (i + 1);
      if (t.error || !t.points.length) {
        excluded.push(key);
        continue;
      }
      const source = researchSource(t.code);
      const run = t.id ? await load(t.id).catch(() => undefined) : undefined;
      if (
        run &&
        (run.id !== t.id ||
          run.source !== source ||
          JSON.stringify(collect(run)) !== JSON.stringify(t.points))
      )
        throw Error("Archive mismatch in " + key + ".");
      const env = run?.runtime,
        manifest = env?.environment_manifest;
      const pkgs = manifest?.packages as Record<string, string> | undefined;
      const runtime = {
        python: version(env?.python),
        flagquantum: version(env?.sdk_version),
        torch: version(pkgs?.torch),
        matplotlib: version(pkgs?.matplotlib),
        platform: manifest
          ? [manifest.system, manifest.machine].filter(Boolean).join(" ")
          : undefined,
      };
      runs.push({
        key,
        code: t.code,
        points: t.points,
        vectors: t.vectors,
        id: t.id,
        runtime,
        verified: !!run,
      });
    }
  }
  return { runs, excluded };
}
export async function prepareStudy(
  s: Study,
  load: (id: string) => Promise<PythonRun>,
) {
  const plot = studyPlot(s);
  if (!plot.series.length) throw Error("No measured points to export.");
  const { runs, excluded } = await archivedRounds(s, load);
  const rows = runs.flatMap((r) =>
    r.points.map((p) => [r.key, p.metric, String(p.x), String(p.y)]),
  );
  const environment = [
    ...new Set(
      runs.map(
        (r) =>
          Object.entries(r.runtime)
            .filter(([, v]) => v)
            .map(([k, v]) => k + " " + v)
            .join(" · ") || "Versions unavailable",
      ),
    ),
  ];
  const source = s.link
    ? "Source " +
      s.link.group +
      " · " +
      s.link.mode +
      " · " +
      objective(s.link.goal)
    : "";
  const method =
    "FlagQuantum · PyTorch CPU · exact statevector · no shot sampling. Basis index i follows q0 first. P(i) = |ψ(i)|²." +
    (runs.some((r) => /\bcut\s*\(/.test(r.code))
      ? " Independent readout flips change edge parity with probability 2p(1 − p)."
      : "");
  const limitations =
    "Only recorded settings are compared. Simulated probabilities do not establish hardware performance or a global optimum." +
    (excluded.length ? " Excluded rounds · " + excluded.join(", ") : "") +
    (runs.some((r) => !r.verified)
      ? " Archive unavailable for some rounds. Replay uses the saved study code."
      : "");
  const findings = plot.series.map((series) => {
    const { low, high, best } = summary(series, plot.direction);
    return (
      series.name +
      " · " +
      series.points.length +
      " points · " +
      format(low.y) +
      (low.y === high.y ? "" : " – " + format(high.y)) +
      (best ? " · Best tested " + format(best.y) + " at " + format(best.x) : "")
    );
  });
  return {
    replay: s.replay,
    parameters: [
      plot.x + " → " + plot.y,
      "shots=None",
      ...(s.limits?.optimize ? [optimizationSummary(s), s.reason] : []),
      ...(s.limits
        ? [
            "Limits · " +
              s.limits.rounds +
              " rounds · " +
              s.limits.minutes +
              " min · " +
              s.limits.tokens +
              " tokens",
          ]
        : []),
    ].join(" · "),
    group: s.group,
    goal: objective(s.goal),
    originalRequest: s.goal,
    source,
    method,
    limitations,
    environment,
    findings,
    analysis: s.analysis?.replace(/^⏵.*$/gm, "").trim() || "",
    runs,
    rows,
    excluded,
    plot,
    limits: s.limits,
    reason: s.reason,
  };
}
export type Bundle = Awaited<ReturnType<typeof prepareStudy>>;
export function figure(b: Bundle) {
  const { series, x, y, kind } = b.plot;
  const points = series.flatMap((s) => s.points),
    xs = [...new Set(points.map((p) => p.x))].sort((a, b) => a - b);
  const heat = kind === "heatmap",
    bars = kind === "bar";
  const lo = Math.min(...points.map((p) => p.y), ...(bars ? [0] : [])),
    hi = Math.max(...points.map((p) => p.y), ...(bars ? [0] : []));
  const h = heat ? Math.max(200, series.length * 28) : 220,
    left = heat ? 170 : 84,
    w = 776 - left;
  const X = (v: number) =>
    left +
    w *
      (bars || heat
        ? (xs.indexOf(v) + 0.5) / xs.length
        : xs.length === 1
          ? 0.5
          : (v - xs[0]) / (xs.at(-1)! - xs[0]));
  const Y = (v: number) => 44 + h * (hi === lo ? 0.5 : (hi - v) / (hi - lo));
  const colors = [
    "#1963c6",
    "#008278",
    "#c3671a",
    "#9249aa",
    "#c63e73",
    "#607d2e",
  ];
  const text = (v: string, a: number, c: number, align = "start") =>
    '<text x="' +
    a +
    '" y="' +
    c +
    '" text-anchor="' +
    align +
    '">' +
    safe(v) +
    "</text>";
  const parts = [
    text(y + (heat ? " · " + format(lo) + " – " + format(hi) : ""), left, 23),
    text(x, left + w / 2, h + 92, "middle"),
  ];
  if (!heat)
    for (let i = 0; i <= (hi === lo ? 0 : 4); i++) {
      const value = lo + ((hi - lo) * i) / 4;
      parts.push(
        '<path stroke="#dfe7f1" d="M' + left + " " + Y(value) + "h" + w + '"/>',
        text(format(value), left - 8, Y(value) + 4, "end"),
      );
    }
  let last = -100;
  for (const v of xs)
    if (X(v) > last + 70) {
      parts.push(text(format(v), X(v), h + 65, "middle"));
      last = X(v);
    }
  series.forEach((s, j) => {
    const color = colors[j % colors.length],
      row = h / series.length;
    if (heat)
      parts.push(
        text(s.name.slice(0, 21), left - 8, 48 + row * (j + 0.5), "end"),
      );
    else {
      const a = 32 + (j % 2) * 382,
        c = h + 122 + 22 * Math.floor(j / 2);
      parts.push(
        '<circle cx="' +
          a +
          '" cy="' +
          (c - 4) +
          '" r="5" fill="' +
          color +
          '"/>',
        text(s.name.slice(0, 42), a + 12, c),
      );
      if (!bars)
        parts.push(
          '<polyline fill="none" stroke="' +
            color +
            '" stroke-width="2.4" points="' +
            s.points.map((p) => X(p.x) + "," + Y(p.y)).join(" ") +
            '"/>',
        );
    }
    for (const p of s.points) {
      const a = X(p.x),
        c = Y(p.y),
        width = w / xs.length;
      if (heat)
        parts.push(
          `<rect x="${a - width / 2}" y="${44 + j * row}" width="${width}" height="${row}" fill="#1259bd" fill-opacity="${0.12 + (0.88 * (p.y - lo)) / (hi - lo || 1)}"/>`,
        );
      else if (bars)
        parts.push(
          `<rect x="${a - width * 0.4 + (j * 0.8 * width) / series.length}" y="${Math.min(c, Y(0))}" width="${(0.77 * width) / series.length}" height="${Math.max(0.5, Math.abs(Y(0) - c))}" fill="${color}"/>`,
        );
      else parts.push(`<circle cx="${a}" cy="${c}" r="3.6" fill="${color}"/>`);
    }
  });
  const height = h + 110 + (heat ? 0 : Math.ceil(series.length / 2) * 22);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${height}" viewBox="0 0 800 ${height}" font-size="13" font-family="sans-serif" fill="#304360"><rect width="800" height="${height}" fill="white"/>${parts.join("")}</svg>`;
}
export function markdown(
  b: Bundle,
  src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(figure(b)),
  prefix = "",
  verdict = "",
) {
  const cell = (s: string) =>
    safe(s).replaceAll("|", "&#124;").replace(/\s+/g, " ");
  return (
    [
      "# " + prefix + "FlagQAI · Research " + b.group,
      "## Objective",
      safe(b.goal),
      safe(b.source),
      "## Method",
      safe(b.parameters),
      b.method,
      "## Recorded results",
      "![Experimental results](" + src + ")",
      b.findings.map((f) => "- " + safe(f)).join("\n"),
      "## Agent analysis",
      safe(b.analysis || "No narrative recorded.")
        .replace(/\|([01]+)\\rangle/g, "\\vert $1\\rangle")
        .replace(/\\\((.*?)\\\)/g, (_, v) => "$" + v + "$"),
      "## Limitations",
      b.limitations,
      "## Reproduction",
      safe(verdict),
      ...b.environment.map(safe),
      "## Measurements",
      [
        "| Round | Metric | x | y |",
        "|---|---|---:|---:|",
        ...b.rows.map((row) => "| " + row.map(cell).join(" | ") + " |"),
      ].join("\n"),
      "## Code and parameters",
      ...b.runs.map(
        (r) =>
          "### " +
          safe(r.key) +
          "\n\n" +
          r.code
            .split("\n")
            .map((line) => "    " + line)
            .join("\n"),
      ),
    ]
      .filter(Boolean)
      .join("\n\n") + "\n"
  );
}
export { plain };
function dependencies(b: Bundle) {
  return (
    (["flagquantum", "torch", "matplotlib"] as const)
      .map((k) => {
        const versions = new Set(b.runs.map((r) => r.runtime[k]));
        const v = [...versions][0];
        return k + (versions.size === 1 && v ? "==" + v : "");
      })
      .join("\n") + "\n"
  );
}
const replay = `import json, math, subprocess, sys

def replay(records):
    results = []
    for record in records:
        process = subprocess.run([sys.executable, "-c", record["program"]],
                                 capture_output=True, text=True, timeout=180)
        if process.returncode:
            raise RuntimeError(record["key"] + " " + process.stderr[-2000:])
        line = next(s for s in process.stdout.splitlines() if s.startswith("FQ_STUDY "))
        points = json.loads(line[9:])
        expected = record["points"]
        if len(points) != len(expected):
            raise ValueError("Point count changed in " + record["key"])
        errors = []
        for a, b in zip(points, expected):
            if a["metric"] != b["metric"] or not math.isclose(a["x"], b["x"], rel_tol=0, abs_tol=1e-10):
                raise ValueError("Scan grid or metric changed in " + record["key"])
            errors.append(abs(a["y"] - b["y"]))
        error = max(errors)
        print(record["key"], len(points), "points, max absolute deviation", error)
        results.append(dict(key=record["key"], points=points, max_error=error))
    return results

def plot(results, xlabel, ylabel, kind):
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(9, 4.8), layout="constrained")
    groups = {}
    for run in results:
        for p in run["points"]:
            key = run["key"] + " · " + p["metric"]
            groups.setdefault(key, []).append((p["x"], p["y"]))
    grid = sorted({x for pairs in groups.values() for x, _ in pairs})
    if kind == "heatmap":
        matrix = [[dict(pairs).get(x, float("nan")) for x in grid] for pairs in groups.values()]
        fig.colorbar(ax.imshow(matrix, aspect="auto", cmap="Blues"), ax=ax, label=ylabel)
        ax.set_yticks(range(len(groups)), list(groups))
    else:
        for i, (key, pairs) in enumerate(groups.items()):
            x, y = zip(*sorted(pairs))
            if kind == "bar":
                width = 0.8 / len(groups)
                ax.bar([grid.index(v) + (i-(len(groups)-1)/2)*width for v in x], y, width, label=key)
            else:
                ax.plot(x, y, "o-", label=key)
        ax.legend(fontsize=8)
        ax.set_ylabel(ylabel)
        ax.grid(axis="y", alpha=0.2)
    if kind in ("bar", "heatmap"):
        ticks = range(0, len(grid), max(1, len(grid)//10))
        ax.set_xticks(list(ticks), [str(grid[i]) for i in ticks])
    ax.set_xlabel(xlabel)
    return fig
`;
const pyJSON = (data: unknown) =>
  "json.loads(" + JSON.stringify(JSON.stringify(data)) + ")";
const axes = (b: Bundle) => [b.plot.x, b.plot.y, b.plot.kind];
export function notebook(b: Bundle) {
  const cells: object[] = [];
  function cell(type: string, source: string) {
    cells.push({
      cell_type: type,
      id: "study-" + cells.length,
      metadata: {},
      source,
      ...(type === "code" ? { execution_count: null, outputs: [] } : {}),
    });
  }
  cell(
    "markdown",
    [
      "# FlagQAI · " + b.group,
      safe(b.goal),
      safe(b.source),
      b.method,
      "## Environment",
      ...b.environment.map(safe),
      "Use a Python kernel with these dependencies installed. Review the programs before execution.",
      "```text\n" + dependencies(b) + "```",
    ].join("\n\n"),
  );
  cell("code", replay + "\nrecords = []");
  for (const run of b.runs) {
    cell(
      "markdown",
      "## " +
        run.key +
        "\n\n```python\n" +
        run.code.replaceAll("```", "   ") +
        "\n```",
    );
    cell(
      "code",
      "records.append(" +
        pyJSON({
          key: run.key,
          points: run.points,
          program: researchSource(run.code),
        }) +
        ")",
    );
  }
  cell(
    "markdown",
    "## Original data\n\n" + b.findings.map((f) => "- " + safe(f)).join("\n"),
  );
  cell("code", "axes = " + pyJSON(axes(b)) + "\nplot(records, *axes)");
  Object.assign(cells.at(-1)!, {
    outputs: [
      {
        output_type: "display_data",
        metadata: {},
        data: {
          "image/svg+xml": figure(b),
          "text/plain": b.findings.join("\n"),
        },
      },
    ],
  });
  cell(
    "markdown",
    "## Recompute and compare\n\nThe check uses an absolute tolerance of 1e-6.",
  );
  cell(
    "code",
    "results = replay(records)\nplot(results, *axes)\nif any(r['max_error'] > 1e-6 for r in results):\n    raise ValueError('Deviation above tolerance')",
  );
  cell(
    "markdown",
    "## Original analysis\n\n" +
      safe(b.analysis || "No narrative recorded.") +
      "\n\n## Limitations\n\n" +
      b.limitations,
  );
  return json({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: {
        name: "python3",
        display_name: "Python 3",
        language: "python",
      },
      language_info: { name: "python" },
    },
    cells,
  });
}
export function project(b: Bundle) {
  const files: Record<string, string> = {
    "README.md": [
      "# FlagQAI · " + b.group,
      safe(b.goal),
      safe(b.source),
      "## Run locally",
      ...b.environment.map(safe),
      "Use the recorded Python version. Install the matching FlagQuantum SDK from its original distribution if it is unavailable on your package index. Review rounds/ before execution. No Agent credentials are needed.",
      "```sh\npython -m venv .venv\n. .venv/bin/activate\npython -m pip install -r requirements.txt\npython reproduce.py\n```",
      "On Windows use .venv/Scripts/python.exe for the install and replay steps. Each script in rounds/ contains the original scan settings and validated runtime. parameters.json records the limits, axes and methods. recorded.json preserves exact input order. results.csv uses sorted series. Replay writes replay.json and replay.png and exits nonzero for deviations above 1e-6. Missing or conflicting package versions are left unpinned. See recorded.json for per-round versions.",
      b.limitations,
    ].join("\n\n"),
    "requirements.txt": dependencies(b),
    "report.md": markdown(b, "figure.svg"),
    "figure.svg": figure(b),
    "results.csv": csv(b.plot.series, b.plot.x, b.plot.y),
    "parameters.json": json({
      group: b.group,
      goal: b.goal,
      originalRequest: b.originalRequest,
      source: b.source,
      axes: axes(b),
      limits: b.limits,
      stop: b.reason,
      excluded: b.excluded,
      device: "cpu",
      backend: "pytorch",
      shots: null,
      rounds: b.runs.map((r) => ({ key: r.key, code: r.code })),
    }),
    "recorded.json": json(b.runs.map(({ code, ...r }) => r)),
    "reproduce.py":
      replay +
      `
from pathlib import Path
root = Path(__file__).resolve().parent
records = json.loads((root / "recorded.json").read_text(encoding="utf8"))
for r in records:
    r["program"] = (root / "rounds" / (r["key"] + ".py")).read_text(encoding="utf8")
results = replay(records)
(root / "replay.json").write_text(json.dumps(results, indent=2), encoding="utf8")
axes = json.loads((root / "parameters.json").read_text(encoding="utf8"))["axes"]
plot(results, *axes).savefig(root / "replay.png", dpi=180)
if any(r["max_error"] > 1e-6 for r in results):
    raise SystemExit("Deviation above tolerance")
`,
  };
  for (const r of b.runs)
    files["rounds/" + r.key + ".py"] = researchSource(r.code);
  return files;
}
