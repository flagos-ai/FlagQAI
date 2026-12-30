import { useLocale } from "./Locale";
import { harnessClient } from "../api/harness";
import { useEffect, useRef, useState } from "react";
import { taskRequest, projectsAPI, type ProjectTask } from "../api/projects";
import {
  checkpointProject,
  projectDirty,
  projectNeedsReview,
} from "../state/project-workspace";
import type {
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { TaskEditor } from "./TaskEditor";

export function ProjectTaskPanel({
  hidden,
  inlineReview,
  minimize,
  initialGoal = "",
  initialEntry,
  initialTests = false,
  onProgress,
  initialAgent = "codex",
  state,
  dispatch,
  close,
}: {
  hidden: boolean;
  inlineReview?: import("./TaskEditor").InlineTaskReview;
  minimize: (value: boolean) => void;
  initialGoal?: string;
  initialEntry?: string;
  initialTests?: boolean;
  onProgress?: (task?: ProjectTask) => void;
  initialAgent?: string;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const project = state.project!;
  const [task, setTask] = useState<ProjectTask | null>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [goal, setGoal] = useState(initialGoal),
    [backend, setBackend] = useState(initialAgent);
  const [model, setModel] = useState("");
  const [models, setModels] = useState<{ provider: string; model: string }[]>(
    [],
  );
  const [repairs, setRepairs] = useState(3);
  const [tests, setTests] = useState(initialTests);
  const [run, setRun] = useState(!!initialEntry || initialTests),
    [entry, setEntry] = useState(initialEntry || "main.py");

  const [creating, setCreating] = useState(false);
  const lock = useRef(false);
  const [applying, setApplying] = useState(false);
  const tabs =
    checkpointProject(state).projectTabs?.filter(
      (t) => t.project.id === project.id,
    ) ?? [];
  const blocked = tabs.some((t) => projectDirty(t) || projectNeedsReview(t));
  const running = task?.status === "running" || task?.checking;
  const form = task === null || creating;
  useEffect(() => {
    if (!form) return;
    const c = new AbortController();
    setModels([]);
    void harnessClient
      .listProviders({ backendId: backend, signal: c.signal })
      .then((data) => {
        if (!c.signal.aborted)
          setModels(
            data.configured.flatMap((p) =>
              p.models.map((model) => ({ provider: p.route, model })),
            ),
          );
      })
      .catch(() => {});
    return () => c.abort();
  }, [form, backend]);
  async function call(action: string, extra: object = {}) {
    if (lock.current) {
      // A status poll or an isolated selection check must not swallow Stop.
      // Leave the in-flight request in charge of rendering the eventual result.
      if (action === "cancel" && task && (applying || task.status === "running")) {
        try {
          await taskRequest(project.id, "cancel", { id: task.id });
        } catch (e) {
          if (lock.current)
            setError(e instanceof Error ? e.message : "Stop failed");
        }
      }
      return;
    }
    lock.current = true;
    setApplying(action === "apply");
    setBusy(true);
    setError("");
    try {
      const result = await taskRequest(project.id, action, {
        id: task?.id,
        hash: project.snapshot_hash,
        goal,
        backend,
        model: model ? JSON.parse(model) : undefined,
        tests: run && tests,
        repairs,
        entry: run && !tests ? entry.trim() : "",
        ...extra,
      });
      const next = result.task;

      setTask(next);
      setCreating(
        (!!initialEntry || !!initialGoal) &&
          action === "status" &&
          task === undefined &&
          !!next &&
          ["failed", "cancelled", "applied", "discarded", "undone"].includes(
            next.status,
          ),
      );
      if (result.files) {
        dispatch({
          type: "disk-reviewed",
          files: result.files,
          time: Date.now(),
        });
        if (action === "undo")
          for (const t of tabs)
            if (
              next?.accepted?.includes(t.path) &&
              next.changes.some((c) => c.path === t.path && c.before === null)
            )
              dispatch({ type: "project-close-tab", id: t.id });
        const tree = await projectsAPI.tree(project.id);
        if (tree.id === project.id)
          dispatch({ type: "project-select", project: tree, refresh: true });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Task unavailable");
    } finally {
      lock.current = false;
      setApplying(false);
      setBusy(false);
    }
  }
  useEffect(() => {
    void call("status");
  }, []);
  useEffect(() => {
    if (!running || busy || error) return;
    const timer = setTimeout(() => void call("status"), 400);
    return () => clearTimeout(timer);
  }, [task, busy, error]);
  useEffect(() => {
    if (task !== undefined)
      onProgress?.(form ? undefined : (task ?? undefined));
  }, [task, form, onProgress]);
  if (hidden && task === undefined && !error) return null;
  const count =
    project.files?.filter((f) => f.path.endsWith(".py")).length ?? 0;
  const disclosure = `The selected Agent receives ${count} Python file${count === 1 ? "" : "s"} and diagnostics. ${run ? "Checks run in isolation." : "Syntax only."}`;
  if (task && !form)
    return (
      <TaskEditor
        key={task.id}
        task={task}
        inlineReview={inlineReview}
        hidden={hidden}
        minimize={minimize}
        busy={busy}
        applying={applying}
        blocked={blocked}
        error={error}
        call={call}
        close={close}
        create={() => {
          setRepairs(task.repairs ?? 3);
          setGoal(initialGoal || task.goal);
          setBackend(initialGoal ? initialAgent : task.backend);
          setModel(
            !initialGoal && task.model ? JSON.stringify(task.model) : "",
          );
          setTests(initialTests || (!initialEntry && !!task.tests));
          setRun(
            !!initialEntry || initialTests || !!task.tests || !!task.entry,
          );
          setEntry(initialEntry || task.entry || "main.py");
          setCreating(true);
        }}
      />
    );
  return (
    <Modal
      className="fq-source-control fq-task"
      label="Project task"
      onClose={close}
    >
      <header>
        <strong>Project task</strong>
        <span>{project.name}</span>
        <CloseButton onClick={close} label="Close project task" />
      </header>
      {error && (
        <p role="alert">
          {error}{" "}
          <button disabled={busy} onClick={() => void call("status")}>
            Reload task
          </button>
        </p>
      )}
      {blocked && (
        <p role="alert">
          Save drafts and resolve incoming project changes first.
        </p>
      )}
      {form ? (
        <section className="fq-task-form">
          <label>
            Agent
            <select
              value={backend}
              aria-label="Task Agent"
              onChange={(e) => {
                setBackend(e.target.value);
                setModel("");
              }}
            >
              <option value="dsh">DeepSeek Harness</option>
              <option value="codex">Codex</option>
            </select>
          </label>
          <label>
            {tr("Model")}
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              <option value="">Agent default</option>
              {models.map((m) => (
                <option key={JSON.stringify(m)} value={JSON.stringify(m)}>
                  {m.model} · {m.provider}
                </option>
              ))}
            </select>
          </label>
          <label>
            Task
            <textarea
              rows={5}
              value={goal}
              maxLength={4000}
              onChange={(e) => setGoal(e.target.value)}
            />
          </label>
          <label>
            Automatic repairs
            <select value={repairs} onChange={e => setRepairs(Number(e.target.value))}>
              <option value={0}>Off</option>
              <option value={1}>1 attempt</option>
              <option value={2}>2 attempts</option>
              <option value={3}>3 attempts</option>
            </select>
          </label>
          <label className="fq-task-run">
            <input
              type="checkbox"
              checked={run}
              onChange={(e) => setRun(e.target.checked)}
            />
            Run isolated checks
          </label>
          {run && (
            <label>
              Verification
              <select
                value={tests ? "tests" : "script"}
                onChange={(e) => setTests(e.target.value === "tests")}
              >
                <option value="tests">Discover project tests</option>
                <option value="script">Run one Python script</option>
              </select>
            </label>
          )}
          {run && !tests && (
            <label>
              Entry or test script
              <input
                value={entry}
                onChange={(e) => setEntry(e.target.value)}
                placeholder="tests/check.py"
              />
            </label>
          )}
          {goal.length > 4000 && (
            <p role="alert">Shorten the task to 4,000 characters.</p>
          )}
        </section>
      ) : (
        !error && <p>Loading task…</p>
      )}
      {form && (
        <footer>
          {task && (
            <button onClick={() => setCreating(false)}>{tr("Back")}</button>
          )}
          <span>
            {task?.status === "applied"
              ? "Starting replaces this task’s undo. Its disk checkpoint stays available."
              : ""}
          </span>
          <button
            className="primary"
            disabled={
              blocked ||
              busy ||
              !goal.trim() ||
              goal.length > 4000 ||
              !project.snapshot_hash ||
              (run && !tests && !entry.trim())
            }
            title={disclosure}
            aria-description={disclosure}
            onClick={() => void call("start")}
          >
            {run ? (tests ? "Start and test" : "Start and run") : "Start task"}
          </button>
        </footer>
      )}
    </Modal>
  );
}
