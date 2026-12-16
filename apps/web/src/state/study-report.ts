import { prepareStudy, figure, type Bundle } from "./study-export.ts";
import type { Study } from "./research.ts";
import { comparison } from "../../../../packages/workspace-service/research-center.mts";
import { overview } from "../../../../packages/workspace-service/study-replay.mts";

export type Report = Bundle & { baseline?: Bundle; differences?: string[] };
export async function prepareReport(
  study: Study,
  load: Parameters<typeof prepareStudy>[1],
  baseline?: Study,
): Promise<Report> {
  const b = await prepareStudy(study, load);
  if (!baseline) return b;
  const a = await prepareStudy(baseline, load);
  const c = comparison(baseline, study);
  return {
    ...b,
    baseline: a,
    differences: [
      "A · " + a.group + "    /    B · " + b.group,
      ...c.strategies,
      c.code ? "Same recorded programs" : "Programs or parameters differ",
      c.compatible
        ? "Matching axis labels"
        : "Different axes · shown separately",
      ...c.differences.map(
        (d) =>
          d.metric + " · " + d.common + " common points · max |Δy| " + d.max,
      ),
      ...(!c.differences.length
        ? ["No directly comparable coordinates and metrics."]
        : []),
    ],
  };
}
export function reproduction(b: Bundle) {
  const r = b.replay;
  if (!r) return "No replay recorded for this study.";
  const stats = overview(r);
  return [
    stats.verdict,
    stats.matched + "/" + stats.expected + " points",
    "tolerance " + r.tolerance,
    "environment " + stats.environment,
  ].join(" · ");
}
export function versions(b: Report): [string, Bundle][] {
  return b.baseline
    ? [
        ["A · ", b.baseline],
        ["B · ", b],
      ]
    : [["", b]];
}
const esc = (v: string) =>
  v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const lines = (xs: string[]) => xs.map((x) => "<p>" + esc(x) + "</p>").join("");
export function reportDocument(report: Report) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>FlagQAI · ${esc(report.group)}</title><style>
body{margin:0 auto;max-width:820px;padding:32px 5%;color:#15283f;font:15px/1.58 system-ui,sans-serif;overflow-wrap:anywhere}
header{color:#1462b6;font-size:12px;font-weight:700;letter-spacing:.14em;border-bottom:2px solid;padding-bottom:12px}
h1{font-size:25px;line-height:1.35}h2{font-size:17px;color:#155eac;margin:24px 0 6px}p{margin:5px 0;white-space:pre-wrap}
aside,pre{padding:14px 18px;background:#eff6ff;border-radius:10px}
aside{margin-top:18px}aside h2{margin-top:0}
pre{white-space:pre-wrap;font-size:13px;background:#f4f6fa}
svg,table{width:100%;height:auto;max-width:100%}table{border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}td,th{padding:6px;text-align:left;border-bottom:1px solid #dde5ef}
td:nth-child(n+3),th:nth-child(n+3){text-align:right}
article+article{border-top:2px solid #1462b6;margin-top:30px}
@media print{article+article{break-before:page}h1,h2,h3{break-after:avoid}svg,tr,aside{break-inside:avoid}body{padding:0;font-size:11pt}}
</style><body><header>FlagQAI　 /　 RESEARCH REPORT</header>
${report.differences ? "<aside><h2>Version comparison</h2>" + lines(report.differences) + "</aside>" : ""}
${versions(report)
  .map(
    ([prefix, b]) => `<article><h1>${prefix}${esc(b.group)}</h1>
<h2>Objective</h2>${lines([b.goal, b.source])}
<aside>${lines([reproduction(b), b.parameters])}</aside>
<h2>Method</h2>${lines([b.method])}
<h2>Recorded results</h2>${figure(b)}${lines(b.findings)}
<h2>Agent analysis</h2>${lines([b.analysis || "No narrative recorded."])}
<h2>Limitations</h2>${lines([b.limitations])}
<h2>Runtime</h2>${lines(b.environment)}
<h2>Measurements</h2><table><thead><tr><th>Round</th><th>Metric</th><th>x</th><th>y</th></tr></thead><tbody>${b.rows.map((row) => "<tr>" + row.map((v) => "<td>" + esc(v) + "</td>").join("") + "</tr>").join("")}</tbody></table>
<h2>Code and parameters</h2>${b.runs.map((r) => "<h3>" + esc(r.key) + "</h3><pre>" + esc(r.code) + "</pre>").join("")}</article>`,
  )
  .join("")}</body></html>`;
}
