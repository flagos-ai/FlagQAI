import { useLocale } from "./Locale";
import {
  dependencies,
  overview,
  environment,
  type Replay,
} from "../../../../packages/workspace-service/study-replay.mts";
import type { Point } from "../state/research";
import { download } from "../state/exports";
const names = {
  python: "Python",
  flagquantum: "FlagQuantum",
  torch: "PyTorch",
};
const number = (v: number | null) =>
  v === null ? "—" : v === 0 ? "0" : String(+v.toPrecision(7));
const point = (p: Point | undefined) =>
  p ? p.metric + " @ " + p.x + " → " + p.y : "Missing";
export function StudyReplay({
  report,
  select,
  group,
}: {
  report: Replay;
  select: (id: string) => void;
  group: string;
}) {
  const { t: tr } = useLocale();
  const summary = overview(report);
  const warn =
    summary.verdict !== "Reproduced" && summary.verdict !== "Incomplete";
  return (
    <section
      aria-label="Reproduction results"
      className="study-replay"
      data-warning={warn}
    >
      <div className="studio-tools">
        <strong>
          {summary.verdict === "Reproduced" ? "✓ " : warn ? "⚠ " : ""}
          {summary.verdict}
        </strong>
        <span />
        <button onClick={() => select(report.source)}>
          ← Source {report.group}
        </button>
        <button
          onClick={() =>
            download(
              "verification-" + group + ".json",
              JSON.stringify({ group, ...summary, report }, null, 2),
              "application/json",
            )
          }
        >
          Save JSON
        </button>
      </div>
      <dl>
        {[
          ["Environment", summary.environment],
          ["Runs completed", summary.finished + " / " + report.total],
          ["Points matched", summary.matched + " / " + summary.expected],
          ["Max |Δy|", number(summary.maximum)],
          ["Tolerance", report.tolerance.toExponential()],
        ].map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {report.excluded.length > 0 && (
        <p>Excluded unsuccessful rounds · {report.excluded.join(", ")}</p>
      )}
      {report.rounds.map((r) => (
        <details
          key={r.id}
          open={
            !!r.error ||
            !!r.differences.length ||
            environment(r.before, r.after) !== "Matched"
          }
        >
          <summary>
            {r.key} · {environment(r.before, r.after)} ·{" "}
            {r.error
              ? tr("Failed")
              : r.differences.length
                ? r.differences.length + " differences"
                : r.matched + " matching points"}
          </summary>
          <table>
            <thead>
              <tr>
                <th>{tr("Runtime")}</th>
                <th>Original</th>
                <th>Replay</th>
              </tr>
            </thead>
            <tbody>
              {dependencies.map((k) => (
                <tr
                  key={k}
                  data-change={!r.before[k] || r.before[k] !== r.after[k]}
                >
                  <td>{names[k]}</td>
                  <td>{r.before[k] || "Unknown"}</td>
                  <td>{r.after[k] || "Unknown"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.error ? (
            <p role="alert">{r.error}</p>
          ) : (
            !!r.differences.length && (
              <table>
                <thead>
                  <tr>
                    <th>Original</th>
                    <th>Replay</th>
                    <th>|Δy|</th>
                  </tr>
                </thead>
                <tbody>
                  {r.differences.map((d) => (
                    <tr key={d.index} data-change="true">
                      <td>{point(d.before)}</td>
                      <td>{point(d.after)}</td>
                      <td>
                        {d.delta === null ? "Grid mismatch" : number(d.delta)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
          <small>Python run · {r.id}</small>
        </details>
      ))}
    </section>
  );
}
