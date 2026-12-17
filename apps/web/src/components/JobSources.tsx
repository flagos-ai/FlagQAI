import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import { useLocale } from "./Locale";
import { JobsLibrary } from "./JobsLibrary";
import "./job-sources.css";

export function JobSources({
  state,
  dispatch,
  setHost,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  setHost: (node: HTMLDivElement | null) => void;
}) {
  const { chinese, t: tr } = useLocale();
  const source = state.jobSource ?? "circuits";
  return (
    <>
      <div className="fq-pane-title">
        {tr("Jobs")}
        {source === "circuits" && state.jobs.length > 0 && (
          <span className="fq-jobs-total">{state.jobs.length}</span>
        )}
      </div>
      <div
        className="fq-job-sources"
        role="group"
        aria-label={chinese ? "任务来源" : "Job source"}
      >
        {(["circuits", "python", "hardware"] as const).map((key, i) => (
          <button
            key={key}
            aria-pressed={key === source}
            onClick={() => {
              if (key !== source) dispatch({ type: "job-source", source: key });
            }}
          >
            {
              (chinese
                ? ["电路任务", "Python", "真机"]
                : ["Circuit jobs", "Python", "Real QPU"])[i]
            }
          </button>
        ))}
      </div>
      {source === "circuits" ? (
        <JobsLibrary state={state} dispatch={dispatch} />
      ) : (
        <div className="fq-job-source-list fq-ex-center" ref={setHost} />
      )}
    </>
  );
}
