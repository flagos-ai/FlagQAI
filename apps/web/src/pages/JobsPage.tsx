import { jobCircuit, linkedCircuit } from "../state/circuit-context";
import { ExperimentCenter } from "../components/ExperimentCenter";
import { QuafuExecution } from "../components/QuafuExecution";
import { useLocale } from "../components/Locale";
import { ResultsStudio } from "../components/ResultsStudio";
import { amplitudes, probabilityPlot } from "../state/studio";
import { SynthesisEvidenceCard } from "../components/SynthesisEvidence";
import { ResearchRunDetails } from "../components/ResearchRunDetails";
import { readExperiment } from "../api/experiments";
import { SavedStateResult } from "../components/SavedStateResult";
import { UIIcon } from "../components/UIIcon";
import { useJobView } from "../hooks/useJobView";
import { ExportMenu } from "../components/ExportMenu";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  CircuitPreview,
  ExperimentComparison,
} from "../components/ExperimentComparison";
import { ProjectProvenance } from "../components/ProjectProvenance";
import {
  ExperimentDetails,
  RecordedValues,
} from "../components/ExperimentDetails";
import { SourceVersion } from "../components/SourceVersion";
import { CodeExample } from "../components/CodeExample";
import type {
  ProgramSnapshot,
  QuantumJob,
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import { download, jobMeasurementCSV } from "../state/exports";
import {
  leadingState,
  distributionRows,
  jobCounts,
  jobStatus,
} from "../state/job-presentation";

type Props = {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
};
export function JobsPage({
  state,
  dispatch,
  openExperiments,
  historyHost,
}: Props & { openExperiments: () => void; historyHost: HTMLDivElement|null }) {
  const { t: tr, chinese } = useLocale();
  const [revision, refresh] = useState(0);
  if (state.jobSource === "python" || state.jobSource === "hardware") {
    if (!historyHost) return null;
    return state.jobSource === "python" ? (
      <div className="fq-python-history">
        <div className="fq-pane-title">
          {tr("Python runs")}
          <button className="fq-control-icon" aria-label={tr("Refresh")} onClick={()=>refresh(n=>n+1)}>
            <UIIcon name="refresh" size={15}/>
          </button>
        </div>
        <ExperimentCenter dispatch={dispatch} revision={revision} historyHost={historyHost} />
      </div>
    ) : (
      <div className="fq-hardware-history">
        <div className="fq-pane-title">{chinese?"真机任务":"Hardware jobs"} · QUAFU</div>
        <QuafuExecution historyHost={historyHost} />
      </div>
    );
  }
  const job =
    state.jobs.find((item) => item.id === state.selectedJobId) || state.jobs[0];
  if (state.comparison)
    return <ExperimentComparison state={state} dispatch={dispatch} />;
  if (state.selectedResearchRunId)
    return (
      <ResearchRunDetails
        key={state.selectedResearchRunId}
        id={state.selectedResearchRunId}
        onBack={() => dispatch({ type: "research-run" })}
        onOpen={(id) => dispatch({ type: "research-run", id })}
      />
    );
  if (!job)
    return (
      <div className="fq-empty fq-workspace-empty">
        <svg
          className="fq-circuit-glyph"
          viewBox="0 0 128 54"
          aria-hidden="true"
          stroke="currentColor"
          fill="none"
          strokeWidth="1.7"
          strokeLinejoin="round"
        >
          <path d="M16 48h96" />
          {[14, 32, 22, 42, 10].map((h, i) => (
            <rect
              key={i}
              x={24 + i * 17}
              y={48 - h}
              width="11"
              height={h}
              rx="2"
              fill="currentColor"
              fillOpacity=".12"
            />
          ))}
        </svg>
        <h2>{tr("Your results, in one place")}</h2>
        <p>
          {chinese
            ? "运行模型查看结果，或在实验中查找已保存的记录。"
            : "Run a model to see its results or browse saved experiments."}
        </p>
        <div>
          <button
            className="primary"
            onClick={() => dispatch({ type: "navigate", page: "model" })}
          >
            {tr("Open Editor →")}
          </button>
          <button onClick={openExperiments}>
            <UIIcon name="folder" size={15} />
            {chinese ? "浏览实验" : "Browse experiments"}
          </button>
        </div>
      </div>
    );
  return (
    <JobResults key={job.id} job={job} state={state} dispatch={dispatch} />
  );
}
function JobResults({
  job: original,
  state,
  dispatch,
}: Props & { job: QuantumJob }) {
  const { t: tr } = useLocale();
  const [upgraded, setUpgraded] = useState<QuantumJob>();
  const experiment = original.experiment;
  const legacySamples =
    experiment &&
    experiment.sample_histogram_version === undefined &&
    experiment.measurements.some((row) => row.kind === "sample")
      ? experiment.id
      : undefined;
  useEffect(() => {
    if (!legacySamples) return;
    const controller = new AbortController();
    void readExperiment(legacySamples, controller.signal)
      .then(({ job }) => {
        if (!controller.signal.aborted && job?.id === original.id)
          setUpgraded(job);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [legacySamples, original.id]);
  const job = legacySamples ? (upgraded ?? original) : original;
  const id = useId();
  const [tab, setTab] = useState("results");
  const { view: preferences, update } = useJobView(job);
  const {
    counts,
    view,
    sort,
    page,
    measurement: measurementIndex,
    batch: batchIndex,
    query,
  } = preferences;
  const setCounts = (value: boolean) => update("counts", value);
  const setView = (value: "chart" | "table") => update("view", value);
  const setSort = (value: "probability" | "state") => update("sort", value);
  const setPage = (value: number) => update("page", value);
  const setMeasurementIndex = (value: number) => update("measurement", value);
  const setBatchIndex = (value: number) => update("batch", value);
  const measurement = job.experiment?.measurements[measurementIndex];
  const recorded = jobCounts(job, measurementIndex, batchIndex);
  const total = Object.values(recorded).reduce((sum, count) => sum + count, 0);
  const showReturnedValue =
    total === 0 &&
    job.experiment?.value != null &&
    job.experiment.state == null &&
    job.experiment.samples == null &&
    job.experiment.measurements.length === 0;
  const result =
    job.result && job.experiment
      ? { ...job.result, counts: recorded, shots: total, decoded: undefined }
      : job.result;
  const vector = result
    ? amplitudes(job.experiment?.state, result.qubits)
    : undefined;
  const leader = leadingState(recorded);
  const observedStates = Object.keys(recorded).length;
  const rows = distributionRows(recorded, sort, query);
  const filtering = !!query.trim();
  const stateSearch = useRef<HTMLInputElement>(null);
  const clearQuery = () => {
    update("query", "");
    setPage(0);
    stateSearch.current?.focus({ preventScroll: true });
  };
  const lastPage = Math.max(0, Math.ceil(rows.length / 32) - 1);
  const currentPage = Math.min(page, lastPage);
  const tableViewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (tableViewport.current) tableViewport.current.scrollTop = 0;
  }, [currentPage, sort, query, measurementIndex, batchIndex, view]);
  const entries = rows.slice(currentPage * 32, (currentPage + 1) * 32);
  const recent = linkedCircuit(state, job);
  const archiveId = job.experiment?.id ??
    state.jobCircuits?.find((link) => link.job === job.id)?.circuit;
  const [archived, setArchived] = useState<ProgramSnapshot>();
  // An older job can outlive the eight recent circuits.
  useEffect(() => {
    if (recent || !archiveId || !/^fqx-[a-f0-9]{32}$/.test(archiveId)) return;
    const controller = new AbortController();
    void readExperiment(archiveId, controller.signal)
      .then(({ program }) => {
        if (!controller.signal.aborted && program.id === archiveId)
          setArchived(program);
      })
      .catch(() => {}); // The recorded job remains usable without its archive.
    return () => controller.abort();
  }, [archiveId, recent]);
  const linked = recent ?? (archived && archived.id === archiveId &&
    archived.source === job.request.source ? archived : undefined);
  const program = linked ?? jobCircuit(state, job, Date.now());
  const origin = job.origin ?? linked?.origin;
  const source = origin?.source || job.request.source;
  const language = origin?.language || "qasm";
  const openCircuit = () => {
    if (program) dispatch({ type: "open-circuit", program });
  };
  const openSource = () => {
    if (state.source === source && (state.language || "qasm") === language) {
      dispatch({ type: "navigate", page: "model" });
    } else {
      dispatch({
        type: "model",
        model: { name: linked?.name || job.name, source, language },
        preserveDraft: true,
      });
    }
  };
  const elapsed =
    job.experiment?.python_run?.elapsed_seconds ?? result?.elapsed_seconds;
  return (
    <section
      className="fq-jobs fq-jobs-redesign"
      aria-label={tr("Job results")}
    >
      <div className="fq-job-content">
        <header className="fq-job-heading">
          <div className="fq-job-identity">
            <h1>{job.name}</h1>
            <div className="fq-job-subtitle">
              <span className="fq-job-status">
                <i className={"fq-job-dot " + job.status} />
                {jobStatus(job)}
                {job.experiment && (
                  <span>
                    {" "}
                    · {job.experiment.python_run ? "Python" : "Imported .fqx"}
                  </span>
                )}
              </span>
              {job.experiment && (
                <time>
                  {new Date(job.experiment.imported_at).toLocaleString()}
                </time>
              )}
            </div>
          </div>
          {result && (total > 0 || vector) && (
            <ResultsStudio
              key={job.id + ":" + measurementIndex + ":" + batchIndex}
              plot={probabilityPlot(job.name, recorded, vector)}
            />
          )}
          {job.status === "completed" &&
            result &&
            !job.experiment &&
            job.request.seed != null &&
            job.request.source.trim() && (
              <button
                className="fq-run-again"
                disabled={state.busy}
                title="Review the circuit, shots and seed on the current backend before running"
                onClick={() =>
                  dispatch({
                    type: "prepare-rerun",
                    id: job.id,
                    created: Date.now(),
                  })
                }
              >
                <UIIcon name="refresh" size={14} />
                {tr("Review & rerun")}
              </button>
            )}
          <ExportMenu
            hasCounts={!!result && observedStates > 0 && total > 0}
            onJSON={() =>
              download(
                job.name + ".json",
                JSON.stringify(job, null, 2),
                "application/json",
              )
            }
            onCSV={() => {
              if (result)
                download(
                  job.name + ".csv",
                  jobMeasurementCSV(job, measurementIndex, batchIndex),
                  "text/csv",
                );
            }}
          />
        </header>
        {result?.execution_requested && (
          <div
            className="fq-execution-evidence"
            aria-label="Recorded execution configuration"
          >
            <p>
              <strong>{tr("Requested")}</strong> ·{" "}
              {result.execution_requested.target} ·{" "}
              {result.execution_requested.method} ·{" "}
              {result.execution_requested.device} ·{" "}
              {result.execution_requested.scale}
            </p>
            {result.execution_actual && (
              <p>
                <strong>{tr("Actual")}</strong> ·{" "}
                {result.execution_actual.target} ·{" "}
                {result.execution_actual.method} ·{" "}
                {result.execution_actual.device || "device not reported by SDK"}{" "}
                · {result.execution_actual.scale}
              </p>
            )}
          </div>
        )}
        {result && (
          <dl className="fq-job-metrics">
            <div>
              <dt>{tr("Qubits")}</dt>
              <dd>{result.qubits}</dd>
            </div>
            <div>
              <dt>{job.experiment ? tr("Recorded shots") : tr("Shots")}</dt>
              <dd>
                {job.experiment && !measurement?.batches
                  ? "—"
                  : (job.experiment ? total : result.shots).toLocaleString()}
              </dd>
            </div>
            <div>
              <dt>{tr("Observed states")}</dt>
              <dd>
                {job.experiment && !measurement?.batches
                  ? "—"
                  : observedStates.toLocaleString()}
              </dd>
            </div>
            {leader && total > 0 && (
              <div className="fq-leading-state">
                <dt>{leader.ties > 1 ? "Tied for first" : tr("Top state")}</dt>
                <dd
                  title={
                    leader.ties > 1
                      ? `${leader.ties} states with ${leader.peak} counts each`
                      : leader.state
                  }
                >
                  {leader.ties > 1 ? `${leader.ties} states` : leader.state}
                </dd>
                <small>
                  {((100 * leader.peak) / total).toLocaleString(undefined, {
                    maximumSignificantDigits: 4,
                  })}
                  %{leader.ties > 1 ? " each" : ""}
                </small>
              </div>
            )}
            {job.experiment?.measurements.length === 1 && measurement && (
              <div
                className="fq-job-single-measurement"
                aria-label="Saved measurement summary"
              >
                <dt>{tr("Measurement")}</dt>
                <dd>{measurement.kind}</dd>
              </div>
            )}
            {elapsed != null && (
              <div>
                <dt>{job.experiment ? tr("Python run") : tr("Execution")}</dt>
                <dd>
                  {elapsed.toFixed(2)}
                  <small> s</small>
                </dd>
              </div>
            )}
          </dl>
        )}
        <nav className="fq-job-tabs" aria-label="Result sections">
          {["results", "circuit", "code"].map((item) => (
            <button
              key={item}
              aria-pressed={tab === item}
              aria-controls={id + "-panel"}
              onClick={() => setTab(item)}
            >
              {item === "results"
                ? tr("Results")
                : item === "circuit"
                  ? tr("Circuit")
                  : tr("Code")}
            </button>
          ))}
          {tab === "results" && (
            <div className="fq-job-links">
              {program && (
                <button onClick={openCircuit}>{tr("Open in Circuits →")}</button>
              )}
              {source.trim() && (
                <button onClick={openSource}>{tr("Open source in Editor ↗")}</button>
              )}
            </div>
          )}
        </nav>
        <div id={id + "-panel"} className="fq-job-tab-content">
          {tab === "results" && (
            <>
              {job.status === "failed" ? (
                <div role="alert" className="fq-job-notice error">
                  <h2>{tr("Execution failed")}</h2>
                  <p>{job.error || "No error details were returned."}</p>
                  <p>The recorded code is available in Code for inspection.</p>
                </div>
              ) : !result ? (
                <div role="status" className="fq-job-notice">
                  <UIIcon name="clock" size={20} />
                  <h2>
                    {job.status === "queued"
                      ? tr("Waiting to run")
                      : tr("Execution in progress")}
                  </h2>
                  <p>
                    You can switch pages. The result will appear here when it is
                    ready.
                  </p>
                </div>
              ) : (
                <>
                  {job.experiment &&
                    (job.experiment.measurements.length > 1 ||
                      (measurement?.batches?.length || 0) > 1) && (
                      <div className="fq-job-measurements">
                        {job.experiment.measurements.length > 1 && (
                          <label>
                            {tr("Measurement")}{" "}
                            <select
                              aria-label="Saved measurement"
                              value={measurementIndex}
                              onChange={(e) => {
                                setMeasurementIndex(Number(e.target.value));
                                setBatchIndex(0);
                                setPage(0);
                              }}
                            >
                              {job.experiment.measurements.map(
                                (item, index) => (
                                  <option key={index} value={index}>
                                    {index + 1}. {item.kind} · qubits [
                                    {item.qubits.join(", ")}]
                                  </option>
                                ),
                              )}
                            </select>
                          </label>
                        )}
                        {measurement?.batches &&
                          measurement.batches.length > 1 && (
                            <label>
                              Batch{" "}
                              <select
                                aria-label="Saved measurement batch"
                                value={batchIndex}
                                onChange={(e) => {
                                  setBatchIndex(Number(e.target.value));
                                  setPage(0);
                                }}
                              >
                                {measurement.batches.map((_, index) => (
                                  <option key={index} value={index}>
                                    {index + 1}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                      </div>
                    )}
                  {observedStates > 0 && total > 0 ? (
                    <section
                      className="fq-job-distribution"
                      aria-label={tr("Measurement distribution")}
                    >
                      <div className="fq-job-distribution-heading fq-job-chart-controls">
                        <h2>{tr("Measurement distribution")}</h2>
                        <div
                          className="fq-job-segment"
                          aria-label="Distribution view"
                        >
                          {(["chart", "table"] as const).map((item) => (
                            <button
                              key={item}
                              aria-pressed={view === item}
                              onClick={() => setView(item)}
                            >
                              {item === "chart" ? tr("Chart") : tr("Table")}
                            </button>
                          ))}
                        </div>
                        <div
                          className="fq-job-segment"
                          aria-label="Distribution units"
                        >
                          <button
                            aria-pressed={!counts}
                            onClick={() => setCounts(false)}
                          >
                            {tr("Probability")}
                          </button>
                          <button
                            aria-pressed={counts}
                            onClick={() => setCounts(true)}
                          >
                            {tr("Counts")}
                          </button>
                        </div>
                        {(observedStates > 8 || query) && (
                          <div className="fq-job-state-search">
                            <input
                              ref={stateSearch}
                              type="search"
                              aria-label="Find measurement state"
                              placeholder="Find state, e.g. 010"
                              value={query}
                              maxLength={128}
                              title="Filter recorded states · Esc to clear"
                              onKeyDown={(event) => {
                                if (
                                  event.key === "Escape" &&
                                  event.nativeEvent.isComposing
                                ) {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  return;
                                }
                                if (
                                  event.key === "Escape" &&
                                  query &&
                                  !event.nativeEvent.isComposing
                                ) {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  clearQuery();
                                }
                              }}
                              onChange={(event) => {
                                update("query", event.target.value);
                                setPage(0);
                              }}
                            />
                            {query && (
                              <button
                                onClick={clearQuery}
                                aria-label="Clear state search"
                              >
                                {tr("Clear")}
                              </button>
                            )}
                          </div>
                        )}
                        <label>
                          {tr("Sort")}{" "}
                          <select
                            aria-label="Sort measurement states"
                            value={sort}
                            onChange={(e) => {
                              setSort(e.target.value as typeof sort);
                              setPage(0);
                            }}
                          >
                            <option value="probability">
                              {tr("Probability")}
                            </option>
                            <option value="state">{tr("State")}</option>
                          </select>
                        </label>
                      </div>
                      {!rows.length ? (
                        <div className="fq-job-no-states" role="status">
                          <p>No states match your search.</p>
                          <button onClick={clearQuery}>Show all states</button>
                        </div>
                      ) : view === "chart" ? (
                        <div className="fq-job-chart-scroll">
                          <div
                            className="fq-job-chart"
                            style={{
                              minWidth: Math.max(280, entries.length * 60),
                            }}
                          >
                            <div className="fq-job-axis">
                              {(counts && total < 4
                                ? Array.from(
                                    { length: total + 1 },
                                    (_, index) => (total - index) / total,
                                  )
                                : [1, 0.75, 0.5, 0.25, 0]
                              ).map((n) => (
                                <span key={n}>
                                  {counts
                                    ? Math.round(n * total).toLocaleString()
                                    : n * 100 + "%"}
                                </span>
                              ))}
                            </div>
                            <div className="fq-job-bars">
                              {entries.map(([bits, count]) => (
                                <div className="fq-job-bar-slot" key={bits}>
                                  <button
                                    className="fq-job-bar"
                                    style={{
                                      height: `${(count / total) * 100}%`,
                                    }}
                                    aria-label={`${bits}: ${count} shots, ${((count / total) * 100).toFixed(2)}%`}
                                  >
                                    {entries.length <= 6 && (
                                      <span
                                        aria-hidden="true"
                                        className="fq-bar-value"
                                      >
                                        {counts
                                          ? count.toLocaleString()
                                          : ((count / total) * 100).toFixed(2) +
                                            "%"}
                                      </span>
                                    )}
                                    <span className="fq-job-bar-tip">
                                      {bits} · {count.toLocaleString()} shots ·{" "}
                                      {((count / total) * 100).toFixed(2)}%
                                    </span>
                                  </button>
                                  <span
                                    className="fq-job-bar-label"
                                    title={bits}
                                  >
                                    {bits}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div
                          ref={tableViewport}
                          className="fq-job-table-scroll"
                        >
                          <table>
                            <caption className="fq-sr-only">
                              Measurement results table
                            </caption>
                            <thead>
                              <tr>
                                <th>{tr("State")}</th>
                                <th>{tr("Counts")}</th>
                                <th>{tr("Probability")}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {entries.map(([bits, count]) => (
                                <tr key={bits}>
                                  <td>
                                    <code>{bits}</code>
                                  </td>
                                  <td>{count.toLocaleString()}</td>
                                  <td>{((count / total) * 100).toFixed(2)}%</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      <div
                        className="fq-job-chart-footer"
                        hidden={rows.length <= 32 && !filtering}
                      >
                        <span
                          role="status"
                          aria-label="Measurement state range"
                        >
                          {rows.length > 32
                            ? `Showing ${currentPage * 32 + 1}–${Math.min((currentPage + 1) * 32, rows.length)} of ${rows.length} ${filtering ? "matching" : "observed"} states`
                            : `${rows.length} ${filtering ? "matching" : "observed"} ${rows.length === 1 ? "state" : "states"}`}
                          {filtering ? ` of ${observedStates} observed` : ""}
                        </span>
                        {rows.length > 32 && (
                          <div>
                            <button
                              disabled={currentPage === 0}
                              onClick={() => setPage(currentPage - 1)}
                            >
                              {tr("Previous")}
                            </button>
                            <button
                              disabled={currentPage === lastPage}
                              onClick={() => setPage(currentPage + 1)}
                            >
                              {tr("Next")}
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="fq-job-reading-note">
                        <span className="fq-job-order">
                          {measurement
                            ? `Qubit order: [${measurement.qubits.join(", ")}]`
                            : "Bit order: q0 first"}
                        </span>
                        <details>
                          <summary>How to read</summary>
                          <p>
                            {measurement?.kind === "sample"
                              ? "Counts are aggregated from the complete saved shots."
                              : "Keys are shown as saved; integer keys are labeled."}
                            Probabilities use all recorded counts, including
                            states outside the current filter or page.
                          </p>
                        </details>
                      </div>
                    </section>
                  ) : job.experiment?.state != null ||
                    showReturnedValue ? null : (
                    <div className="fq-job-notice">
                      <h2>No counts distribution</h2>
                      <p>
                        {measurement
                          ? "This measurement has no recorded counts. Saved values are available below."
                          : "No counts were saved in this result. Other recorded outputs are available below."}
                      </p>
                    </div>
                  )}
                  {measurement?.value != null && (
                    <details open className="fq-job-details">
                      <summary>Measurement value</summary>
                      <pre>{JSON.stringify(measurement.value, null, 2)}</pre>
                    </details>
                  )}
                  {job.experiment?.state != null && total === 0 && (
                    <SavedStateResult
                      key={job.experiment.id}
                      info={job.experiment}
                      qubits={result.qubits}
                    />
                  )}
                  {program && <SynthesisEvidenceCard program={program} />}
                  {job.experiment && (
                    <RecordedValues
                      info={job.experiment}
                      showReturnedValue={showReturnedValue}
                    />
                  )}
                  {Boolean(
                    result.decoded?.length && result.registers?.length,
                  ) && (
                    <details className="fq-job-details">
                      <summary>Decoded registers</summary>
                      <div className="fq-job-table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th>{tr("State")}</th>
                              {result.registers!.map((r) => (
                                <th key={r.name}>{r.name}</th>
                              ))}
                              <th>{tr("Counts")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {result.decoded!.map((row) => (
                              <tr key={row.state}>
                                <td>{row.state}</td>
                                {result.registers!.map((r) => (
                                  <td key={r.name}>{row.values[r.name]}</td>
                                ))}
                                <td>{row.count}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                </>
              )}
            </>
          )}
          {tab === "circuit" &&
            (program ? (
              <section className="fq-job-circuit">
                <div>
                  <h2>{tr("Recorded circuit")}</h2>
                  <button onClick={openCircuit}>
                    {tr("Open in Circuits →")}
                  </button>
                </div>
                <p>
                  {program.compiled.qubits} qubits · depth{" "}
                  {program.compiled.depth} ·{" "}
                  {program.compiled.instructions.length} operations
                </p>
                <CircuitPreview
                  program={program}
                  changed={new Set()}
                  onOpen={openCircuit}
                  inspect
                />
              </section>
            ) : (
              <p>No compiled circuit is available for this job.</p>
            ))}
          {tab === "code" && (
            <section className="fq-job-code">
              <SourceVersion
                label={tr("Recorded source")}
                source={source}
                language={language}
                currentSource={state.source}
                currentLanguage={state.language || "qasm"}
              />
              <CodeExample
                title="Model used for this result"
                code={source}
                language={language}
                actions={
                  <button onClick={openSource}>
                    {tr("Open source in Editor ↗")}
                  </button>
                }
              />
              {origin && (
                <details className="fq-job-details">
                  <summary>{tr("Generated OpenQASM")}</summary>
                  <CodeExample
                    title={tr("Generated OpenQASM")}
                    code={job.request.source}
                    language="qasm"
                  />
                </details>
              )}
            </section>
          )}
        </div>
        <details className="fq-job-details fq-job-provenance">
          <summary aria-label="Run details and provenance">
            Run details & provenance{" "}
            <span>Configuration, source version and original file</span>
          </summary>
          <div>
            {job.experiment && <ExperimentDetails info={job.experiment} />}
            <ProjectProvenance project={origin?.project} state={state} />
            <SourceVersion
              label={tr("Recorded source")}
              source={source}
              language={language}
              currentSource={state.source}
              currentLanguage={state.language || "qasm"}
            />
            <p>
              {tr("Job")} <code>{job.id}</code> · Seed{" "}
              {result?.seed ?? "not reported"}
              {result &&
                ` · FlagQuantum ${result.version} · ${result.backend || "backend not reported"}`}
              {result?.transport && ` · ${result.transport}`}
            </p>
            {measurement && (
              <details>
                <summary>Measurement metadata and statistics</summary>
                <pre>
                  {JSON.stringify(
                    {
                      metadata: measurement.metadata,
                      statistics: measurement.statistics,
                      shots: measurement.shots,
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            )}
          </div>
        </details>
      </div>
    </section>
  );
}
