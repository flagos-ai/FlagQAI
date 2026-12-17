import { useLocale } from "./Locale";
import { Icon } from "./Icons";
import { pendingStudy } from "../../../../packages/workspace-service/research-center.mts";
import type { ExperimentView } from "./ExperimentHub";
import { JointChart } from "./JointChart";
import { optimizationSummary } from "../../../../packages/workspace-service/adaptive.mts";
import { useState } from "react";
import { pythonAPI } from "../api/python-runs";
import { prepareStudy } from "../state/study-export";
import { downloadStudy } from "./StudyExport";

import { ResultsStudio, StudioPreview } from "./ResultsStudio";
import { studyPlot } from "../state/studio";
import type { useStudies } from "../hooks/useStudies";
import { reportHTML } from "../state/research";
export function StudyDock({
  jobs,
  show,
}: {
  jobs: ReturnType<typeof useStudies>;
  show: (view: ExperimentView) => void;
}) {
  const { t: tr } = useLocale();
  const count = jobs.list.filter((row) => pendingStudy(row.status)).length;
  const { task: t, active, open, setOpen, busy, control } = jobs;
  const s = t?.study;
  const plot = s && studyPlot(s);
  const [saving, setSaving] = useState(false);
  async function save() {
    if (!s) return;
    if (t?.status === "completed" && plot?.series.length) {
      setSaving(true);
      try {
        await downloadStudy(
          await prepareStudy(s, (id) => pythonAPI.read(id)),
          "html",
        );
      } catch (e) {
        window.alert(
          e instanceof Error ? e.message : "Unable to export report.",
        );
      } finally {
        setSaving(false);
      }
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([reportHTML(s)], { type: "text/html;charset=utf-8" }),
    );
    a.download = "research-" + s.group + ".html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return (
    <section className="fq-study-dock" aria-label="Research tasks">
      <header data-expanded={open}>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          {active && <span className="pulse">●</span>} {tr("Research")}{" "}
          {open ? "⌄" : "⌃"}
        </button>
        <button
          className="queue-launch"
          onClick={() => show("Queue")}
          title="Open research queue"
        >
          <Icon name="queue" />
          {tr("Queue")}{count > 0 ? " · " + count : ""}
        </button>
        {open && <button onClick={() => show("Studies")}>{tr("Studies")}</button>}
        <span title={active?.goal || s?.goal}>
          {tr(t?.label ||
            active?.label ||
            (jobs.error ? "Research unavailable" : "No studies yet"))}
        </span>
        {active && active.id !== t?.id && (
          <button
            onClick={() => {
              jobs.select(active.id);
              setOpen(true);
            }}
          >
            View active
          </button>
        )}
        {t && s && (
          <>
            {(t.status === "queued" ||
              (t.status === "running" && !s.reporting)) && (
              <button
                disabled={busy}
                onClick={() => void control("pause")}
                title="Pause after the current round"
              >
                Pause
              </button>
            )}
            {t.status === "paused" && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => void control("resume")}
              >
                Resume
              </button>
            )}
            {["queued", "paused", "running", "pausing"].includes(t.status) && (
              <button disabled={busy} onClick={() => void control("cancel")}>
                {tr("Cancel")}
              </button>
            )}
            {plot && (
              <div className="fq-study-result">
                <ResultsStudio plot={plot} jobs={jobs} />
              </div>
            )}
            {(s.trials.length > 0 || s.analysis) && (
              <button
                className="fq-study-report"
                disabled={saving}
                onClick={save}
              >
                {saving ? "Preparing…" : "Report ↓"}
              </button>
            )}
          </>
        )}
      </header>
      {open && (
        <div className="study-body">
          {jobs.error && <p role="alert">{jobs.error}</p>}
          {jobs.list.length > 0 && (
            <select
              aria-label="Study history"
              value={t?.id || ""}
              onChange={(e) => jobs.select(e.target.value)}
            >
              {jobs.list.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.status} · {r.group} · {r.title || r.goal}
                </option>
              ))}
            </select>
          )}
          {!s && (
            <p>Start a study from Queue or review previous work in Studies.</p>
          )}
          {t && s && (
            <>
              {s.replay && (
                <button onClick={() => jobs.select(s.replay!.source)}>
                  ← Source {s.replay.group}
                </button>
              )}
              {s.link && (
                <div className="studio-tools">
                  <button onClick={() => jobs.select(s.link!.id)}>
                    ← Source {s.link.group}
                  </button>
                  <strong>
                    {s.link.mode === "ask" ? "Question" : "Branch"} · {s.group}
                  </strong>
                </div>
              )}
              {s.link && <p>{s.goal}</p>}
              <small>
                {s.replay ? "Python replay" : t.backend} · {s.trials.length}/
                {s.replay?.total ?? s.limits.rounds} rounds ·{" "}
                {!s.replay && (
                  <>
                    ~{s.used}/{s.limits.tokens} tokens ·{" "}
                  </>
                )}
                {Math.floor(t.elapsed / 1000)}s / {s.limits.minutes} min
              </small>
              <p>
                {t.label}
                {t.status === "paused" ? " · Ready to resume" : ""}
              </p>
              {s.limits.optimize && <p>{optimizationSummary(s)}</p>}
              {s.limits.optimize?.joint ? (
                <JointChart key={s.group} study={s} />
              ) : (
                plot && <StudioPreview key={s.group} plot={plot} />
              )}
              {s.trials.map((r, i) => (
                <details key={i}>
                  <summary>
                    <b>R{i + 1}</b>{" "}
                    {r.error
                      ? tr("Failed")
                      : r.points.length
                        ? r.points.length + " points"
                        : t.status === "running"
                          ? "Simulating"
                          : "Incomplete"}{" "}
                    · {r.plan.replace(/[*#]/g, "").slice(0, 110)}
                  </summary>
                  <p>{r.plan}</p>
                  {r.error && <p role="alert">{r.error}</p>}
                  <table>
                    <tbody>
                      {r.points.map((p, j) => (
                        <tr key={j}>
                          <td>{p.metric}</td>
                          <td>{p.x}</td>
                          <td>{Number(p.y.toPrecision(7))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {r.id && <small>Python run · {r.id}</small>}
                  <pre>{r.code}</pre>
                </details>
              ))}
              {s.analysis && (
                <details open>
                  <summary>Findings</summary>
                  <article>{s.analysis}</article>
                </details>
              )}
              {![
                "queued",
                "running",
                "pausing",
                "cancelling",
                "paused",
              ].includes(t.status) && <small>{s.reason}</small>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
