import { useLocale } from "./Locale";
import { Icon } from "./Icons";
import { useState } from "react";
import {
  studyName,
  executing,
  batchComparison,
} from "../../../../packages/workspace-service/research-center.mts";
import { invalid } from "../../../../packages/workspace-service/adaptive.mts";
import { request, type Task, type useStudies } from "../hooks/useStudies";
import { defaults } from "../state/research";

import { OptimizationControls } from "./OptimizationControls";
import type { QueueView } from "./ExperimentHub";
type Jobs = ReturnType<typeof useStudies>;
export function StudyQueue({
  jobs,
  tab,
  choose,
  inspect,
}: {
  jobs: Jobs;
  tab: QueueView;
  choose: (view: QueueView) => void;
  inspect: (id: string) => void;
}) {
  const { t: tr, chinese } = useLocale();
  const [goal, write] = useState(""),
    [backend, setBackend] = useState("dsh"),
    [limits, setLimits] = useState(defaults);
  const [ids, select] = useState<string[]>([]),
    [result, show] = useState<ReturnType<typeof batchComparison>>([]),
    [error, fail] = useState(""),
    [loading, load] = useState(false);
  const running = jobs.list.filter((r) => executing(r.status));
  const waiting = jobs.list
    .filter((r) => r.status === "queued")
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const tasks = [
    ...running,
    ...waiting,
    ...jobs.list.filter((r) => r.status === "paused"),
  ];
  const completed = jobs.list.filter((r) => r.status === "completed");
  const capacity = jobs.list.find((r) => r.capacity)?.capacity ?? 2;
  async function compare() {
    load(true);
    fail("");
    try {
      show(
        batchComparison(
          await Promise.all(ids.map((id) => request<Task>("/" + id))),
        ),
      );
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not compare studies.");
    } finally {
      load(false);
    }
  }
  const title = (r: Jobs["list"][number]) => studyName(r);
  return (
    <div
      className="fq-center fq-queue"
      role="region"
      aria-label={tr("Research queue")}
    >
      <div className="rc-actions queue-nav">
        {(["Tasks", "New study", "Compare"] as const).map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              choose(t);
              fail("");
            }}
          >
            <Icon
              name={
                t === "Tasks" ? "queue" : t === "Compare" ? "compare" : "plus"
              }
            />
            {tr(t)}
          </button>
        ))}
        <small>
          <i aria-hidden="true" />
          {running.length}/{capacity} {tr("running")} · {waiting.length} {tr("queued")}
        </small>
      </div>
      <section className="rc-body">
        {(jobs.error || error) && <p role="alert">{error || jobs.error}</p>}
        {tab === "Tasks" && (
          <>
            {!jobs.error && !tasks.length && (
              <div className="queue-empty">
                <svg
                  viewBox="0 0 170 102"
                  width="170"
                  height="102"
                  aria-hidden="true"
                  fill="none"
                >
                  <g
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  >
                    <ellipse
                      cx="85"
                      cy="59"
                      rx="74"
                      ry="29"
                      opacity=".2"
                      strokeDasharray="3 4"
                    />
                    {[24, 12, 0].map((d, i) => (
                      <g key={d} transform={`translate(0 ${d})`}>
                        <path
                          d="M42 36Q39 38 42 41L81 61Q85 63 89 61L128 41Q131 38 128 36L89 16Q85 14 81 16Z"
                          fill="var(--paper)"
                        />
                        <path
                          d="M42 36Q39 38 42 41L81 61Q85 63 89 61L128 41Q131 38 128 36L89 16Q85 14 81 16Z"
                          fill="currentColor"
                          opacity={0.07 + i * 0.08}
                        />
                      </g>
                    ))}
                    <path
                      d="M74 34l20 10M74 44l20-10M24 24v10m-5-5h10M143 63v10m-5-5h10"
                      strokeLinecap="round"
                      strokeWidth="2"
                    />
                    <circle cx="132" cy="19" r="3" fill="currentColor" />
                    <circle cx="30" cy="79" r="2" fill="currentColor" />
                  </g>
                </svg>
                <h3>{tr("Your queue is empty")}</h3>
                <p>
                  {chinese ? <>最多同时运行 {capacity} 项研究，其余研究将排队等待。</> : <>Run up to {capacity} studies at once. Additional studies wait for a free slot.</>}
                </p>
                <button className="primary" onClick={() => choose("New study")}>
                  <Icon name="plus" />
                  {tr("Start a study")}
                </button>
              </div>
            )}
            {!tasks.length && completed.length > 0 && (
              <div className="queue-recent">
                <h4>{tr("Recently completed")}</h4>
                {completed.slice(0, 2).map((r) => (
                  <button
                    key={r.id}
                    title={r.goal}
                    onClick={() => {
                      inspect(r.id);
                    }}
                  >
                    <Icon name="experiments" />
                    <span>
                      {title(r)}
                      <small>
                        {r.backend} · {r.group}
                      </small>
                    </span>
                    <span aria-hidden="true">›</span>
                  </button>
                ))}
              </div>
            )}
            {tasks.map((r) => (
              <article key={r.id} className="queue-row">
                <div>
                  <strong title={r.goal}>{title(r)}</strong>
                  <small>
                    {r.group} · {r.backend} ·{" "}
                    {r.position ? "Queue #" + r.position : r.status} · {r.label}
                  </small>
                  {r.rounds && (
                    <small>
                      {r.completedRounds}/{r.rounds} rounds ·{" "}
                      {Math.floor((r.elapsed ?? 0) / 1000)}/
                      {(r.minutes ?? 0) * 60}s · ~{r.used}/{r.tokens} tokens
                    </small>
                  )}
                </div>
                <div className="rc-actions">
                  <button
                    onClick={() => {
                      inspect(r.id);
                    }}
                  >
                    View
                  </button>
                  {["running", "queued", "paused"].includes(r.status) && (
                    <button
                      disabled={jobs.busy}
                      onClick={() =>
                        void jobs.control(
                          r.status === "paused" ? "resume" : "pause",
                          r.id,
                        )
                      }
                    >
                      {r.status === "paused" ? "Resume" : "Pause"}
                    </button>
                  )}
                  {r.status !== "cancelling" && (
                    <button
                      disabled={jobs.busy}
                      onClick={() => void jobs.control("cancel", r.id)}
                    >
                      {tr("Cancel")}
                    </button>
                  )}
                </div>
              </article>
            ))}
            {tasks.length > 0 && (
              <small>
                Tasks in the same conversation run in order. Waiting time does
                not count against the study budget.
              </small>
            )}
          </>
        )}
        {tab === "New study" && (
          <form
            id="queue-study"
            className="fq-study queue-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await jobs.independent(backend, goal.trim(), limits)) {
                choose("Tasks");
                write("");
              }
            }}
          >
            <label>
              {tr("Research goal")}
              <textarea
                rows={3}
                value={goal}
                maxLength={2000}
                onChange={(e) => write(e.target.value)}
                placeholder={tr("Describe the experiment and metric")}
              />
            </label>
            <div>
              <label>
                Agent
                <select
                  value={backend}
                  onChange={(e) => setBackend(e.target.value)}
                >
                  <option value="dsh">DSH</option>
                  <option value="codex">Codex</option>
                </select>
              </label>
              {(["rounds", "minutes", "tokens"] as const).map((k) => (
                <label key={k}>
                  {
                    {
                      rounds: tr("Rounds"),
                      minutes: tr("Minutes"),
                      tokens: tr("Est. tokens"),
                    }[k]
                  }
                  <select
                    value={limits[k]}
                    onChange={(e) =>
                      setLimits({ ...limits, [k]: +e.target.value })
                    }
                  >
                    {(k === "tokens"
                      ? [2000, 6000, 12000, 24000, 48000]
                      : k === "minutes"
                        ? [1, 3, 5, 10, 20, 30]
                        : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
                    ).map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <OptimizationControls
              value={limits.optimize}
              change={(optimize) => setLimits({ ...limits, optimize })}
            />
          </form>
        )}
        {tab === "Compare" && (
          <>
            <div className="rc-actions">
              <button
                className="primary"
                disabled={loading || ids.length < 2}
                onClick={() => void compare()}
              >
                Compare selected ({ids.length})
              </button>
              <button
                disabled={loading}
                onClick={() => {
                  select([]);
                  show([]);
                }}
              >
                {tr("Clear")}
              </button>
            </div>
            <small>
              Select 2–8 studies. The first is the baseline. Compare scores only
              for equivalent objectives.
            </small>
            {result.length > 0 && (
              <div className="queue-table">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Study",
                        "Method",
                        "Points",
                        "Best",
                        "Matched",
                        "Max |Δ|",
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.map((r, i) => (
                      <tr key={r.id}>
                        <td>
                          {r.group} · {r.backend}
                        </td>
                        <td>{r.method}</td>
                        <td>{r.points}</td>
                        <td>
                          {r.best === undefined
                            ? "—"
                            : r.direction + " " + Number(r.best.toPrecision(7))}
                        </td>
                        <td>{i ? r.common : "Baseline"}</td>
                        <td>
                          {r.maxDelta == null
                            ? "—"
                            : Number(r.maxDelta.toPrecision(6))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {completed.map((r) => (
              <label key={r.id} className="queue-pick">
                <input
                  type="checkbox"
                  checked={ids.includes(r.id)}
                  disabled={loading || (!ids.includes(r.id) && ids.length >= 8)}
                  onChange={(e) => {
                    select(
                      e.target.checked
                        ? [...ids, r.id]
                        : ids.filter((id) => id !== r.id),
                    );
                    show([]);
                  }}
                />
                <span title={r.goal}>
                  {title(r)}
                  <small>
                    {r.backend} · {r.group}
                  </small>
                </span>
                {ids[0] === r.id && <b>Baseline</b>}
              </label>
            ))}
          </>
        )}
      </section>
      {tab === "New study" && (
        <footer className="queue-submit">
          <small>
            {chinese ? <>将新建 {backend === "dsh" ? "DSH" : "Codex"} 对话，并把目标和仿真结果发送给智能体。</> : <>New {backend === "dsh" ? "DSH" : "Codex"} chat · sends the goal and simulation results to the Agent.</>}
          </small>{" "}
          <button
            form="queue-study"
            type="submit"
            className="primary"
            disabled={
              jobs.busy ||
              !goal.trim() ||
              !!(limits.optimize && invalid(limits.optimize))
            }
          >
            {jobs.busy ? tr("Submitting…") : tr("Submit study")}
          </button>
        </footer>
      )}
    </div>
  );
}
