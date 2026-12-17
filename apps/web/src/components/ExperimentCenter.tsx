import { JobSummary } from "./JobSummary";
import { UIIcon } from "./UIIcon";
import { createPortal } from "react-dom";
import { useLocale } from "./Locale";
import { ResultsStudio } from "./ResultsStudio";
import { groupPoints } from "../state/studio";
import { recordedStudy } from "../state/research";
import { useEffect, useState, useRef } from "react";

import { pythonAPI, type PythonRun } from "../api/python-runs";
import { experimentFileURL, readExperiment } from "../api/experiments";
import { pythonRunTime } from "../state/python-history";
import { recordedSearch } from "../state/variational";
import { lineDiff } from "../state/code-diff";
import { download } from "../state/exports";
import type { WorkspaceAction } from "../contracts/quantum-workspace";

export function ExperimentCenter({
  dispatch,
  revision,
  target,
  consume,
  onClose,
  historyHost,
  onRefresh,
}: {
  dispatch: React.Dispatch<WorkspaceAction>;
  onClose?: () => void;
  historyHost?: HTMLDivElement;
  onRefresh?: () => void;
  revision: number;
  target?: string;
  consume?: (value: undefined) => void;
}) {
  const { t: tr, chinese } = useLocale();
  const [runs, setRuns] = useState<PythonRun[]>([]),
    [query, setQuery] = useState(""),
    [selection, pick] = useState(""),
    [run, setRun] = useState<PythonRun>(),
    [pinned, pin] = useState<PythonRun>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [readError, setReadError] = useState("");
  const [retry, retryRead] = useState(0);
  const [listError, setListError] = useState("");
  const [only, setOnly] = useState("all");
  const [notice, setNotice] = useState("");
  const navigation = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!target) return;
    pick(target);
    setQuery("");
    setOnly("all");
    setNotice("");
    consume?.(undefined);
  }, [target, consume]);
  useEffect(() => {
    let live = true;
    setListError("");
    pythonAPI
      .list()
      .then((list) => {
        if (!live) return;
        setRuns(list);
        setLoaded(true);
      })
      .catch((e) => {
        if (live) setListError(e.message);
      });
    return () => {
      live = false;
    };
  }, [revision, retry]);
  const filtered = runs.filter(
    (r) =>
      (only === "all" || r.status === only) &&
      [r.name, r.id].join(" ").toLowerCase().includes(query.toLowerCase()),
  );
  const id =
    target ||
    filtered.find((r) => r.id === selection)?.id ||
    (selection &&
    !query &&
    only === "all" &&
    !runs.some((r) => r.id === selection)
      ? selection
      : filtered[0]?.id);
  useEffect(() => {
    if (!id) setRun(undefined);
    setReadError("");
    setError("");
    if (!id) return;
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const next = await pythonAPI.read(id!, c.signal);
        if (c.signal.aborted) return;
        setRun(next);
        setRuns((prev) =>
          prev.some((r) => r.id === next.id)
            ? prev.map((r) => (r.id === next.id ? next : r))
            : [next, ...prev],
        );
        if (
          ["queued", "running"].includes(next.status) ||
          next.collection_status === "collecting"
        )
          timer = setTimeout(load, 1200);
      } catch (e) {
        if (!c.signal.aborted) setReadError(String(e));
      }
    }
    void load();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [id, revision, retry]);
  useEffect(() => () => navigation.current?.abort(), [id]);
  const current = run?.id === id ? run : undefined;
  const report = current && recordedSearch(current);
  const previous = pinned && pinned.id !== id ? pinned : undefined;
  const study = current && recordedStudy(current);
  const priorStudy = previous && recordedStudy(previous);
  const other = previous && recordedSearch(previous);
  const same =
    report &&
    other &&
    report.plan.algorithm === other.plan.algorithm &&
    report.plan.nodes === other.plan.nodes &&
    JSON.stringify(report.plan.edges) === JSON.stringify(other.plan.edges) &&
    (report.plan.algorithm === "qaoa" ||
      report.plan.field === other.plan.field);
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function rerun() {
    if (!current || (!report && !study)) return;
    void perform(async () => {
      const next = await pythonAPI.run(
        current.source,
        "Replay · " +
          current.id.slice(0, 8) +
          " · " +
          (report ? report.plan.algorithm.toUpperCase() : "Research"),
      );
      pin(current);
      setQuery("");
      setOnly("all");
      setRuns((prev) => [next, ...prev]);
      pick(next.id);
      setNotice(
        "New run started with the saved code and current Python environment.",
      );
    });
  }
  function openFile(id: string, result: boolean) {
    void perform(async () => {
      const controller = new AbortController();
      navigation.current = controller;
      const record = await readExperiment(id, controller.signal);
      if (controller.signal.aborted) return;
      if (result && !record.job)
        throw Error("This circuit has no recorded measurement result.");
      dispatch({ type: "import-experiment", record, open: true });
      if (result && record.job) {
        dispatch({ type: "compare-experiments" });
        dispatch({ type: "job", id: record.job.id });
      }
      onClose?.();
    });
  }
  function compare(left: string, right: string) {
    void perform(async () => {
      const controller = new AbortController();
      navigation.current = controller;
      const records = await Promise.all([
        readExperiment(left, controller.signal),
        readExperiment(right, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      if (!records.every((r) => r.job))
        throw Error("Recorded measurements unavailable.");
      for (const record of records)
        dispatch({ type: "import-experiment", record });
      dispatch({ type: "compare-experiments", left, right });
      onClose?.();
    });
  }
  const actions = current && (
    <div className="ex-actions">
      {study && (
        <ResultsStudio
          key={current.id + previous?.id}
          plot={{
            title: current.name,
            kind: "line",
            x: "x",
            y: "Value",
            series: [
              ...groupPoints(study.points, "Current · "),
              ...(priorStudy
                ? groupPoints(priorStudy.points, "Pinned · ")
                : []),
            ],
          }}
        />
      )}
      {report && (
        <ResultsStudio
          key={current.id + previous?.id}
          plot={{
            title: current.name,
            kind: "line",
            x: "Depth",
            y: "Objective",
            direction: report.plan.algorithm === "vqe" ? "min" : "max",
            series: [report, ...(same && other ? [other] : [])].flatMap(
              (d, i) =>
                (["score", "sampled"] as const).map((k) => ({
                  name: (i ? "Pinned" : "Current") + " · " + k,
                  points: d.rows.map((r) => ({
                    x: r.depth,
                    y: r[k],
                    params: JSON.stringify(r.angles),
                  })),
                })),
            ),
          }}
        />
      )}
      {(report || study) && (
        <button className="primary" disabled={busy} onClick={rerun}>
          Reproduce
        </button>
      )}
      <button
        onClick={() => pin(pinned?.id === current.id ? undefined : current)}
      >
        {pinned?.id === current.id ? "Unpin" : "Pin for comparison"}
      </button>
      <button onClick={() => download(current.id + ".py", current.source)}>
        Save .py
      </button>
      {report && (
        <button
          onClick={() =>
            download(
              current.id + ".json",
              JSON.stringify(report.report, null, 2),
              "application/json",
            )
          }
        >
          Report JSON
        </button>
      )}
    </div>
  );
  const list = (
    <aside>
      <div className="fq-run-search">
        <input
          type="search"
          placeholder={tr("Find a run or ID")}
          aria-label={historyHost ? tr("Search Python runs") : tr("Search experiments")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {onRefresh && (
          <button
            className="fq-control-icon"
            aria-label={tr("Refresh")}
            title={tr("Refresh")}
            onClick={onRefresh}
          >
            <UIIcon name="refresh" size={15} />
          </button>
        )}
      </div>
      <select
        aria-label={tr("Run status")}
        value={only}
        onChange={(e) => setOnly(e.target.value)}
      >
        <option value="all">{tr("All runs")}</option>
        {[
          "completed",
          "running",
          "queued",
          "failed",
          "timed_out",
          "cancelled",
        ].map((s) => (
          <option key={s} value={s}>{tr(s)}</option>
        ))}
      </select>
      <div className="ex-list">
        {filtered.map((r) => (
          <button
            key={r.id}
            aria-current={r.id === id}
            disabled={busy}
            onClick={() => {
              pick(r.id);
              setNotice("");
            }}
          >
            <strong>{r.name}</strong>
            <small>
              {pythonRunTime(r.created_at)} · {tr(r.status)}
            </small>
          </button>
        ))}
      </div>
    </aside>
  );
  return (
    <div className="fq-ex-center" role="region" aria-label={tr("Python runs")}>
      <div className="ex-body">
        {historyHost ? createPortal(list, historyHost) : list}
        <section
          key={id}
          className={historyHost ? "fq-jobs-redesign" : undefined}
        >
          {error && <p role="alert">{error}</p>}
          {(listError || readError) && (
            <div role="alert">
              {listError && <p>{tr("Could not load Python run history.")} {listError}</p>}
              {readError && <p>{tr("Could not refresh this run.")} {readError}</p>}
              <button className="link" onClick={() => retryRead(n => n + 1)}>
                {tr("Retry")}
              </button>
            </div>
          )}
          {!current &&
            !error &&
            !readError &&
            !listError &&
            (!loaded || id ? (
              <p>{tr("Loading run…")}</p>
            ) : (
              <div className="fq-hub-empty">
                <h3>
                  {runs.length ? tr("No matching runs") : tr("No Python runs yet")}
                </h3>
                {runs.length ? (
                  <button
                    onClick={() => {
                      setOnly("all");
                      setQuery("");
                    }}
                  >
                    {tr("Clear filters")}
                  </button>
                ) : (
                  <>
                    <p>
                      {tr("Run Python in Editor to inspect results, source and logs here.")}
                    </p>
                    <button
                      className="primary"
                      onClick={() => {
                        dispatch({ type: "navigate", page: "model" });
                        onClose?.();
                      }}
                    >
                      {tr("Open Editor")}
                    </button>
                  </>
                )}
              </div>
            ))}
          {notice && <p role="status">{notice}</p>}
          {current && (
            <>
              {historyHost ? (
                <>
                  <JobSummary
                    name={current.name}
                    id={current.id}
                    status={current.status}
                    source={"Python · " + current.environment.transport}
                    time={pythonRunTime(current.created_at)}
                  >
                    {actions}
                  </JobSummary>
                  <dl className="fq-job-metrics">
                    <div>
                      <dt>{tr("Execution")}</dt>
                      <dd>
                        {current.elapsed_seconds == null
                          ? "—"
                          : current.elapsed_seconds.toFixed(2) + " s"}
                      </dd>
                    </div>
                    <div>
                      <dt>{chinese ? "实验文件" : "Experiment files"}</dt>
                      <dd>{current.experiments?.length ?? "—"}</dd>
                    </div>
                    <div>
                      <dt>SDK</dt>
                      <dd>{current.runtime?.sdk_version || "—"}</dd>
                    </div>
                    <div>
                      <dt>{chinese ? "源码版本" : "Source version"}</dt>
                      <dd>{current.source_hash?.slice(0, 12) || "—"}</dd>
                    </div>
                  </dl>
                </>
              ) : (
                <>
                  <small>
                    {pythonRunTime(current.created_at)} · {current.status} ·{" "}
                    {current.environment.transport}
                  </small>
                  <h2>{current.name}</h2>
                  <small>
                    Version{" "}
                    {current.source_hash?.slice(0, 12) ||
                      current.id.slice(0, 8)}{" "}
                    · SDK {current.runtime?.sdk_version || "—"}
                  </small>
                  {actions}
                </>
              )}
              {study && (
                <section>
                  {priorStudy && (
                    <p>
                      {JSON.stringify(study.points) ===
                      JSON.stringify(priorStudy.points)
                        ? "Identical data points"
                        : "Data points differ"}
                    </p>
                  )}
                  <details open>
                    <summary>Research · {study.points.length} points</summary>
                    <table>
                      <thead>
                        <tr>
                          <th>Metric</th>
                          <th>x</th>
                          <th>y</th>
                        </tr>
                      </thead>
                      <tbody>
                        {study.points.map((p, i) => (
                          <tr key={i}>
                            <td>{p.metric}</td>
                            <td>{p.x}</td>
                            <td>{Number(p.y.toPrecision(8))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                  <details>
                    <summary>Agent program</summary>
                    <pre>{study.code}</pre>
                  </details>
                  <button
                    onClick={() =>
                      download(
                        current.id + ".json",
                        JSON.stringify(study, null, 2),
                        "application/json",
                      )
                    }
                  >
                    Research JSON
                  </button>
                </section>
              )}
              {pinned && !previous && (
                <p>Choose another run to compare code and results.</p>
              )}
              {previous && (
                <div className="ex-note">
                  <button onClick={() => pin(undefined)}>Unpin</button>Compared
                  with {previous.name}
                  {other && report && (
                    <p>
                      {same
                        ? "Objective change " +
                          (report.best.score - other.best.score).toFixed(6)
                        : "Different objectives or graph definitions"}{" "}
                      · {other.best.score.toFixed(5)} →{" "}
                      {report.best.score.toFixed(5)}
                    </p>
                  )}
                  {current.source === previous.source ? (
                    <small>Identical Python source</small>
                  ) : (
                    <details>
                      <summary>Code changes</summary>
                      <pre>
                        {lineDiff(previous.source, current.source)
                          .filter((row) => row.kind !== "equal")
                          .map(
                            (row) =>
                              (row.kind === "removed" ? "− " : "+ ") + row.text,
                          )
                          .join("\n")}
                      </pre>
                    </details>
                  )}
                  {other && report && other.optimized !== report.optimized && (
                    <button
                      disabled={busy}
                      onClick={() => compare(other.optimized, report.optimized)}
                    >
                      Compare distributions
                    </button>
                  )}
                </div>
              )}
              {report && (
                <>
                  <div className="ex-stats">
                    <div>
                      <small>
                        {report.plan.algorithm === "vqe"
                          ? "Energy"
                          : "Expected cut"}
                      </small>
                      <b>{report.best.score.toFixed(5)}</b>
                    </div>
                    <div>
                      <small>Best depth</small>
                      <b>p = {report.best.depth}</b>
                    </div>
                    <div>
                      <small>Shots · seed</small>
                      <b>
                        {report.report.shots} · {report.report.seed}
                      </b>
                    </div>
                  </div>
                  <table>
                    <thead>
                      <tr>
                        <th>Depth</th>
                        <th>Exact</th>
                        <th>Sampled</th>
                        <th>Angles (γ, β)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((r) => (
                        <tr key={r.depth}>
                          <td>{r.depth || "Base"}</td>
                          <td>{r.score.toFixed(5)}</td>
                          <td>{r.sampled.toFixed(5)}</td>
                          <td>
                            {r.angles
                              .map(
                                (pair) =>
                                  "(" +
                                  pair.map((v) => v.toFixed(4)).join(", ") +
                                  ")",
                              )
                              .join(" ") || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p>
                    {report.plan.nodes} nodes ·{" "}
                    {report.plan.edges.map((e) => e.join("–")).join(", ")}
                    {report.plan.algorithm === "vqe" &&
                      " · field " + report.plan.field}
                  </p>
                  <div className="ex-actions">
                    <button
                      disabled={busy}
                      onClick={() => compare(report.baseline, report.optimized)}
                    >
                      Baseline vs optimized
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => compare(report.optimized, report.replay)}
                    >
                      Verify replay
                    </button>
                  </div>
                </>
              )}
              {current.error && <p role="alert">{current.error}</p>}
              {current.experiments?.map((file) => (
                <div className="fq-hub-file" key={file.id}>
                  <a href={experimentFileURL(file.id)} download={file.filename}>
                    {file.filename} ↓
                  </a>
                  <button
                    disabled={busy}
                    onClick={() => openFile(file.id, false)}
                  >
                    Open circuit
                  </button>
                  {file.has_result && (
                    <button
                      disabled={busy}
                      onClick={() => openFile(file.id, true)}
                    >
                      View result
                    </button>
                  )}
                </div>
              ))}
              <details>
                <summary>Python snapshot</summary>
                <pre>{current.source}</pre>
              </details>
              <details open={current.status === "failed"}>
                <summary>Output & diagnostics</summary>
                <pre>
                  {current.logs.map((l) => l.text).join("")}
                  {current.collection_errors?.map((e) => e.message).join("\n")}
                </pre>
              </details>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
