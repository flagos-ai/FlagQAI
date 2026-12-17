import { useLocale } from "./Locale";
import { useState } from "react";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import {
  type JobGrouping,
  jobActive,
  jobGroups,
  jobStatus,
} from "../state/job-presentation";
import { UIIcon } from "./UIIcon";
import { ResearchRunList } from "./ResearchRunList";

export function JobsLibrary({
  state,
  dispatch,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const { t: tr } = useLocale();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [selection, setSelection] = useState<string[]>([]);
  const selected = selection.filter((id) =>
    state.jobs.some((job) => job.id === id && job.experiment?.has_result),
  );
  const [grouping, setGrouping] = useState<JobGrouping>(() => {
    try {
      const saved = localStorage.getItem("fq-job-grouping");
      if (saved === "source" || saved === "date" || saved === "status")
        return saved;
    } catch {
      /* Storage is optional. */
    }
    return "date";
  });
  const [closed, setClosed] = useState<string[]>([]);
  const groups = jobGroups(state.jobs, query, status, new Date(), grouping);
  return (
    <>
      <div className="fq-pane-title">
        {tr("Jobs")}
        {state.jobs.length > 0 && (
          <span className="fq-jobs-total">{state.jobs.length}</span>
        )}
      </div>
      <div className="fq-jobs-search">
        <label>
          <UIIcon name="search" size={14} />
          <input
            aria-label="Search jobs"
            type="search"
            placeholder="Search jobs…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setClosed([]);
            }}
          />
        </label>
        <select
          aria-label="Filter jobs by status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setClosed([]);
          }}
        >
          <option value="all">All statuses</option>
          <option value="running">{tr("Running")}</option>
          <option value="queued">{tr("Queued")}</option>
          <option value="completed">{tr("Completed")}</option>
          <option value="review">Review required</option>
          <option value="failed">{tr("Failed")}</option>
        </select>
        <select
          aria-label="Group jobs by"
          value={grouping}
          onChange={(e) => {
            const value = e.target.value as JobGrouping;
            setGrouping(value);
            setClosed([]);
            try {
              localStorage.setItem("fq-job-grouping", value);
            } catch {
              /* Keep the in-memory selection. */
            }
          }}
        >
          <option value="date">By date</option>
          <option value="status">By status</option>
          <option value="source">By source</option>
        </select>
      </div>
      <div className="fq-jobs-list" aria-label="Job history">
        {groups.map(([label, jobs]) => (
          <section key={label}>
            <h3 className="fq-job-group">
              <button
                aria-expanded={!closed.includes(label)}
                onClick={() =>
                  setClosed((old) =>
                    old.includes(label)
                      ? old.filter((x) => x !== label)
                      : [...old, label],
                  )
                }
              >
                <UIIcon name="chevron" size={13} />
                {label}
                <span>{jobs.length}</span>
              </button>
            </h3>
            {!closed.includes(label) &&
              jobs.map((job) => (
                <div
                  key={job.id}
                  className={
                    "fq-job-row " +
                    (!state.selectedResearchRunId &&
                    (state.selectedJobId || state.jobs[0]?.id) === job.id
                      ? "selected"
                      : "")
                  }
                >
                  {job.experiment?.has_result && (
                    <input
                      type="checkbox"
                      aria-label={`Compare ${job.name}`}
                      checked={selected.includes(job.id)}
                      disabled={
                        !job.experiment?.has_result ||
                        (selected.length === 2 && !selected.includes(job.id))
                      }
                      onChange={(e) =>
                        setSelection(
                          e.target.checked
                            ? [...selected, job.id]
                            : selected.filter((id) => id !== job.id),
                        )
                      }
                    />
                  )}
                  <button
                    aria-label={`Open job ${job.name}`}
                    title={
                      jobActive(job)
                        ? "Results appear when execution finishes"
                        : job.status === "failed"
                          ? "Open to inspect the error"
                          : `${job.name} · ${jobStatus(job)}${job.experiment ? " · " + new Date(job.experiment.imported_at).toLocaleString() : ""}`
                    }
                    aria-current={
                      !state.selectedResearchRunId &&
                      (state.selectedJobId || state.jobs[0]?.id) === job.id
                        ? "true"
                        : undefined
                    }
                    onClick={() => {
                      if (state.comparison)
                        dispatch({ type: "compare-experiments" });
                      dispatch({ type: "job", id: job.id });
                    }}
                  >
                    <span className="fq-job-row-title">
                      <strong title={job.name}>{job.name}</strong>
                      {job.experiment && (
                        <time
                          title={new Date(
                            job.experiment.imported_at,
                          ).toLocaleString()}
                        >
                          {new Date(
                            job.experiment.imported_at,
                          ).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </time>
                      )}
                    </span>
                    <span className="fq-job-row-summary">
                      <i
                        className={"fq-job-dot " + job.status}
                        title={jobStatus(job)}
                      />
                      <span
                        className={
                          job.status === "completed" ? "fq-sr-only" : undefined
                        }
                      >
                        {jobStatus(job)}
                      </span>
                      {selected.includes(job.id) && (
                        <small className="fq-job-comparison-role">
                          {selected.indexOf(job.id) === 0
                            ? "Baseline"
                            : "Variant"}
                        </small>
                      )}
                      {job.result && (
                        <small>
                          {job.status === "completed" ? "" : "· "}
                          {job.result.qubits} qubits
                          {!job.experiment &&
                            ` · ${job.result.shots.toLocaleString()} shots`}
                        </small>
                      )}
                      {!job.result &&
                        !jobActive(job) &&
                        job.status !== "failed" && (
                          <small>· No measurement result</small>
                        )}
                    </span>
                  </button>
                </div>
              ))}
          </section>
        ))}
        <ResearchRunList
          query={query}
          status={status}
          selectedId={state.selectedResearchRunId}
          dispatch={dispatch}
          empty={
            !groups.length && (
              <p className="fq-jobs-no-match">
                {state.jobs.length || query.trim() || status !== "all"
                  ? "No matching jobs. Try another search or status."
                  : "Your runs and saved results will appear here."}
                {(query.trim() || status !== "all") && (
                  <button
                    className="link"
                    onClick={() => {
                      setStatus("all");
                      setQuery("");
                      setClosed([]);
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </p>
            )
          }
        />
      </div>
      <div className="fq-jobs-compare-action">
        <button
          title="Select two saved results using the checkboxes to compare them"
          disabled={selected.length !== 2}
          onClick={() =>
            dispatch({
              type: "compare-experiments",
              left: selected[0],
              right: selected[1],
            })
          }
        >
          Compare{" "}
          {selected.length ? `${selected.length} / 2` : "two experiments"}
        </button>
        {selected.length > 0 ? (
          <button className="link" onClick={() => setSelection([])}>
            {tr("Clear selection")}
          </button>
        ) : null}
      </div>
    </>
  );
}
