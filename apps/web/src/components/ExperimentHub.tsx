import { useLocale } from "./Locale";
import { Activity, useEffect, useState } from "react";
import type { WorkspaceAction } from "../contracts/quantum-workspace";
import type { useStudies } from "../hooks/useStudies";
import { pendingStudy } from "../../../../packages/workspace-service/research-center.mts";
import { CloseButton } from "./CloseButton";
import { Icon } from "./Icons";
import { UIIcon } from "./UIIcon";
import { ExperimentCenter } from "./ExperimentCenter";
import { ResearchCenter } from "./ResearchCenter";
import { StudyQueue } from "./StudyQueue";

const views = ["Studies", "Queue", "Python runs"] as const;
export type ExperimentView = (typeof views)[number];
export type QueueView = "Tasks" | "New study" | "Compare";
export function ExperimentHub({
  initial,
  jobs,
  dispatch,
  close,
}: {
  initial: ExperimentView;
  jobs: ReturnType<typeof useStudies>;
  dispatch: React.Dispatch<WorkspaceAction>;
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const [view, switchTo] = useState(initial);
  const [queue, setQueue] = useState<QueueView>("Tasks");
  useEffect(() => {
    if (initial === "Queue") {
      switchTo("Queue");
      setQueue("Tasks");
    }
  }, [initial]);
  const [revision, refresh] = useState(0);
  const [study, setStudy] = useState<string>();
  const [linked, setLinked] = useState(false);
  const [run, setRun] = useState<string>();
  const count = jobs.list.filter((row) => pendingStudy(row.status)).length;
  const start = () => {
    setQueue("New study");
    switchTo("Queue");
  };
  return (
    <section className="fq-ex-hub" aria-label={tr("Experiments")}>
      <header className="fq-hub-heading">
        <h2>
          <Icon name="experiments" />
          {tr("Experiments")}
        </h2>
        <nav aria-label="Experiment views">
          {views.map((name, i) =>
            name === "Python runs" && !linked ? null : (
              <button
                key={name}
                aria-pressed={view === name}
                onClick={() => switchTo(name)}
              >
                <Icon name={["layers", "queue", "model"][i]} />
                {tr(name)}
                {name === "Queue" && count > 0 && <span>{count}</span>}
              </button>
            ),
          )}
        </nav>
        <button
          className="fq-control-icon"
          title={tr("Refresh")}
          aria-label={tr("Refresh")}
          onClick={() => {
            refresh((n) => n + 1);
            jobs.reload();
          }}
        >
          <UIIcon name="refresh" size={16} />
        </button>
        <CloseButton label="Close experiments" onClick={close} />
      </header>
      {linked && (
        <Activity mode={view === "Python runs" ? "visible" : "hidden"}>
          <ExperimentCenter
            dispatch={dispatch}
            onClose={close}
            revision={revision}
            target={run}
            consume={setRun}
          />
        </Activity>
      )}
      <Activity mode={view === "Studies" ? "visible" : "hidden"}>
        <ResearchCenter
          jobs={jobs}
          close={close}
          revision={revision}
          target={study}
          consume={setStudy}
          start={start}
          showRun={(id) => {
            setLinked(true);
            setRun(id);
            switchTo("Python runs");
          }}
        />
      </Activity>
      <Activity mode={view === "Queue" ? "visible" : "hidden"}>
        <StudyQueue
          jobs={jobs}
          tab={queue}
          choose={setQueue}
          inspect={(id) => {
            setStudy(id);
            switchTo("Studies");
          }}
        />
      </Activity>
    </section>
  );
}
