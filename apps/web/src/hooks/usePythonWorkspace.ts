import { editFiles, matchesFiles, type DraftChange } from "../state/edit-batch";
import { synthesisFiles } from "../state/synthesis-files";
import { editorFiles } from "../api/editor-files";
import { reviewActionValid, type ReviewAction } from "../state/agent-review";
import { workspaceReducer } from "../state/reducer";
import { saveProjectTab } from "./useProjectWorkspace";
import { projectsAPI } from "../api/projects";
import { checkpointProject, projectDirty } from "../state/project-workspace";
import { matchesPythonExperiment } from "../state/python-workspace";
import { importExperiment, readExperiment } from "../api/experiments";
import { loadPythonExperiments } from "../api/python-experiments";
import { quantumAPI } from "../api/quantum-workspace";
import { useEffect, useRef, useState } from "react";
import { pythonAPI, PythonRequestError, type PythonRun } from "../api/python-runs";
import { pythonActivityUpdating } from "../state/python-activity";
import { platformAPI } from "../api/platform";
import type {
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
import type { PlatformBridge } from "./usePlatformBridge";
export function usePythonWorkspace(
  state: WorkspaceState,
  dispatch: React.Dispatch<WorkspaceAction>,
  bridge: PlatformBridge,
) {
  const latest = useRef(state);
  latest.current = state;
  const [run, setRun] = useState<PythonRun>();
  const [runs, setRuns] = useState<PythonRun[]>([]);
  const [environment, setEnvironment] = useState<PythonRun["environment"]>();
  const [error, setError] = useState("");
  const [readError, setReadError] = useState<{ id: string; message: string; missing: boolean }>();
  const [stopError, setStopError] = useState<{ id: string; message: string }>();
  const [submitting, setSubmitting] = useState(false);
  const [stopRequests, setStopRequests] = useState<Set<string>>(new Set());
  const cancelLocks = useRef(new Set<string>());
  useEffect(() => {
    if (run && !["running", "queued"].includes(run.status)) {
      setStopError((previous) =>
        previous?.id === run.id ? undefined : previous,
      );
      setStopRequests((previous) => {
        if (!previous.has(run.id)) return previous;
        const next = new Set(previous);
        next.delete(run.id);
        return next;
      });
    }
  }, [run?.id, run?.status]);
  const [recovering, setRecovering] = useState(false);
  const [importing, setImporting] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [previews, setPreviews] = useState<{
    runId: string;
    files: Record<
      string,
      { status: "loading" | "loaded" | "failed"; error?: string }
    >;
  }>({ runId: "", files: {} });
  const recoveryLock = useRef(false);
  const currentRunId = useRef(state.pythonRunId);
  currentRunId.current = state.pythonRunId;
  const lock = useRef(false),
    seen = useRef(new Set<string>());
  useEffect(() => {
    let current = 0;
    const refresh = () => {
      const request = ++current;
      void pythonAPI
        .environment()
        .then((value) => {
          if (request === current) setEnvironment(value);
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener("fq-compute-environment-changed", refresh);
    void pythonAPI
      .list()
      .then(setRuns)
      .catch(() => {});
    return () => {
      current++;
      window.removeEventListener("fq-compute-environment-changed", refresh);
    };
  }, []);
  useEffect(() => {
    setRun(undefined);
    setReadError(undefined);
    setError("");
    setStopError(undefined);
    if (!state.pythonRunId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let received = false;
    const refresh = async () => {
      try {
        const result = await pythonAPI.read(
          state.pythonRunId!,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (result.id !== state.pythonRunId)
          throw Error(
            "Received output for another run. Retrying the selected run.",
          );
        received = true;
        setRun(result);
        setReadError(undefined);
        setRuns((previous) => [
          result,
          ...previous.filter((item) => item.id !== result.id),
        ]);
        if (result.artifact && !seen.current.has(result.id)) {
          seen.current.add(result.id);
          dispatch({
            type: "import-agent-program",
            program: result.artifact.program,
          });
        }
        const pending = (result.experiments || []).filter(
          (reference) => !seen.current.has(result.id + ":" + reference.id),
        );
        setPreviews((previous) => ({
          runId: result.id,
          files: {
            ...(previous.runId === result.id ? previous.files : {}),
            ...Object.fromEntries(
              (result.experiments || []).map((item) => [
                item.id,
                {
                  status: seen.current.has(result.id + ":" + item.id)
                    ? ("loaded" as const)
                    : ("loading" as const),
                },
              ]),
            ),
          },
        }));
        const loaded = await loadPythonExperiments(
          { ...result, experiments: pending },
          readExperiment,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        for (const item of loaded) {
          if (item.record) {
            seen.current.add(result.id + ":" + item.id);
            dispatch({ type: "import-experiment", record: item.record });
          }
        }
        setPreviews((previous) => ({
          runId: result.id,
          files: {
            ...(previous.runId === result.id ? previous.files : {}),
            ...Object.fromEntries(
              loaded.map((item) => [
                item.id,
                {
                  status: item.record
                    ? ("loaded" as const)
                    : ("failed" as const),
                  error: item.error,
                },
              ]),
            ),
          },
        }));
        if (pythonActivityUpdating(result)) timer = setTimeout(refresh, 400);
      } catch (problem) {
        if (!controller.signal.aborted) {
          // Never discard a live run or its logs after a transient polling failure.
          const missing = !received && problem instanceof PythonRequestError && problem.status === 404;
          setReadError({
            id: state.pythonRunId!,
            message: problem instanceof Error ? problem.message : String(problem),
            missing,
          });
          if (!missing) timer = setTimeout(refresh, 2000);
        }
      }
    };
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [state.pythonRunId, refreshVersion, dispatch]);
  const recollect = async () => {
    if (!run || recoveryLock.current) return;
    recoveryLock.current = true;
    setRecovering(true);
    setError("");
    try {
      await pythonAPI.collect(run.id);
      if (currentRunId.current === run.id)
        setRefreshVersion((value) => value + 1);
    } catch (problem) {
      if (currentRunId.current === run.id) setError(String(problem));
    } finally {
      recoveryLock.current = false;
      setRecovering(false);
    }
  };
  const importFile = async (file: File) => {
    if (recoveryLock.current) return;
    recoveryLock.current = true;
    setImporting(true);
    setError("");
    try {
      const record = await importExperiment(file);
      dispatch({ type: "import-experiment", record, open: true });
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : "Cannot import experiment.",
      );
    } finally {
      recoveryLock.current = false;
      setImporting(false);
    }
  };
  const start = async (
    saveProject = false,
    reviewed?: ReviewAction,
    draft?: DraftChange,
    recipe?: { name: string; source: string },
  ) => {
    if (lock.current) {
      if (reviewed || draft)
        throw Error("A Python submission is already in progress.");
      return;
    }
    let draftApplied = false;
    lock.current = true;
    setSubmitting(true);
    setError("");
    try {
      const original = latest.current;
      if (
        reviewed &&
        (!reviewActionValid(original, reviewed) ||
          original.language !== "python")
      )
        throw Error("The review is stale. Refresh before running.");
      if (
        draft &&
        (original.language !== "python" ||
          !matchesFiles(editFiles(original), [draft]) ||
          ["queued", "running"].includes(run?.status || ""))
      )
        throw Error("The draft or run changed. Review before running.");
      const action = {
        type: "edit-batch" as const,
        files: draft ? [draft] : [],
      };
      // Generated synthesis inputs are single-file jobs, never project entries.
      const snapshot = recipe
        ? { ...original, ...recipe, editorLink: undefined }
        : draft
          ? workspaceReducer(original, action)
          : reviewed
            ? workspaceReducer(original, reviewed)
            : original;
      if (reviewed) {
        if (["queued", "running"].includes(run?.status || ""))
          throw Error(
            "Wait for the current Python run before accepting and running.",
          );
        const project = snapshot.editorLink?.project;
        const blocked = snapshot.projectTabs?.filter(
          (tab) =>
            tab.project.id === project?.id &&
            tab.id !== snapshot.activeProjectTab &&
            (projectDirty(tab) ||
              tab.editorLink.incoming ||
              tab.editorLink.change?.outcome === "pending"),
        );
        if (blocked?.length)
          throw Error(
            "Review and save project dependencies first: " +
              blocked.map((tab) => tab.path).join(", "),
          );
        const check = await pythonAPI.check(snapshot.source);
        if (check.diagnostic)
          throw Error(
            `Syntax error at line ${check.diagnostic.line}, column ${check.diagnostic.column}: ${check.diagnostic.message}`,
          );
        const file = project
          ? await projectsAPI.read(project.id, project.path)
          : await editorFiles.read(reviewed.id, new AbortController().signal);
        if (file.revision !== reviewed.revision) {
          dispatch({
            type: "file-changed",
            id: reviewed.id,
            revision: file.revision,
            source: file.source,
            time: Date.now(),
          });
          throw Error(
            "The Agent file changed during validation. Refresh the review; nothing was run.",
          );
        }
        if (
          !reviewActionValid(latest.current, reviewed) ||
          latest.current.name !== original.name ||
          latest.current.language !== original.language ||
          latest.current.activeProjectTab !== original.activeProjectTab
        )
          throw Error(
            "The editor or Agent file changed during validation. Refresh the review; nothing was run.",
          );
        dispatch(reviewed);
      }
      const project = snapshot.editorLink?.project;
      const dirtyDependencies =
        project &&
        snapshot.projectTabs?.filter(
          (tab) =>
            tab.project.id === project.id &&
            tab.id !== snapshot.activeProjectTab &&
            projectDirty(tab),
        );
      let entryRevision = snapshot.editorLink?.revision;
      if (project && saveProject) {
        for (const tab of checkpointProject(snapshot).projectTabs || []) {
          if (tab.project.id !== project.id || !projectDirty(tab)) continue;
          const saved = await saveProjectTab(tab, dispatch);
          if (tab.id === snapshot.activeProjectTab)
            entryRevision = saved.revision;
        }
      }
      if (!saveProject && dirtyDependencies && dirtyDependencies.length)
        throw Error(
          "Save project dependencies before running: " +
            dirtyDependencies.map((tab) => tab.path).join(", ") +
            ". The entry draft can run without saving.",
        );
      if (draft) {
        if (snapshot.error) throw Error(snapshot.error.message);
        const check = await pythonAPI.check(snapshot.source);
        if (check.diagnostic)
          throw Error(
            "Syntax error at line " +
              check.diagnostic.line +
              " · " +
              check.diagnostic.message,
          );
        if (
          !matchesFiles(editFiles(latest.current), [draft]) ||
          (project &&
            latest.current.projectTabs?.some(
              (tab) =>
                tab.project.id === project.id &&
                tab.id !== snapshot.activeProjectTab &&
                (projectDirty(tab) ||
                  !!tab.editorLink.incoming ||
                  tab.editorLink.change?.outcome === "pending"),
            ))
        )
          throw Error("The editor changed during validation. Nothing was run.");
        dispatch(action);
        draftApplied = true;
      }
      const result = project
        ? bridge.ready && bridge.session
          ? (
              await platformAPI.action<{ python_run: PythonRun }>({
                client: bridge.client,
                session: bridge.session,
                request_id: crypto.randomUUID(),
                origin: "ui",
                operation: "project.run",
                project_id: project.id,
                entry: project.path,
                source: snapshot.source,
                expected_revision: entryRevision,
              })
            ).python_run
          : await projectsAPI.run(
              project.id,
              project.path,
              snapshot.source,
              entryRevision!,
            )
        : bridge.ready && bridge.session
          ? (
              await platformAPI.action<{ python_run: PythonRun }>({
                client: bridge.client,
                session: bridge.session,
                request_id: crypto.randomUUID(),
                origin: "ui",
                operation: "python.run",
                synthesis_path: synthesisFiles.find(
                  (file) => file.path === snapshot.name,
                )?.path,
                source: snapshot.source,
                name: snapshot.name,
              })
            ).python_run
          : await pythonAPI.run(
              snapshot.source,
              snapshot.name,
              synthesisFiles.find((file) => file.path === snapshot.name)?.path,
            );
      if ((reviewed || draft || recipe) && result.source !== snapshot.source)
        throw Error(
          "The run reported a different source snapshot. Inspect run history before retrying.",
        );
      setRun(result);
      setRuns((previous) => [
        result,
        ...previous.filter((item) => item.id !== result.id),
      ]);
      dispatch({ type: "python-run", id: result.id, projectId: state.project?.id });
      return result;
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : "Python submission failed.",
      );
      if (reviewed || (draft && !draftApplied)) throw problem;
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  };
  const cancel = async () => {
    if (
      !run ||
      currentRunId.current !== run.id ||
      cancelLocks.current.has(run.id) ||
      stopRequests.has(run.id)
    )
      return;
    const id = run.id;
    setError("");
    setStopError(undefined);
    cancelLocks.current.add(id);
    setStopRequests((previous) => new Set(previous).add(id));
    try {
      await pythonAPI.cancel(id);
      // Keep "Stopping" until polling confirms a terminal state.
    } catch (problem) {
      setStopRequests((previous) => {
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
      if (currentRunId.current === id)
        setStopError({
          id,
          message:
            problem instanceof Error
              ? problem.message
              : "Could not request a stop. Try again.",
        });
    } finally {
      cancelLocks.current.delete(id);
    }
  };
  const openCircuit = () => {
    if (run?.artifact) {
      dispatch({ type: "program", id: run.artifact.program.id });
      dispatch({ type: "navigate", page: "program" });
    }
  };
  const openResults = async () => {
    if (run?.artifact?.job) {
      try {
        const job = await quantumAPI.job(run.artifact.job.id);
        dispatch({ type: "merge-jobs", jobs: [job] });
        dispatch({ type: "job", id: run.artifact.job.id });
        dispatch({ type: "navigate", page: "jobs" });
      } catch (problem) {
        setError(String(problem));
      }
    }
  };
  const openExperiment = async (id: string, target: "program" | "jobs") => {
    const reference = run?.experiments?.find((item) => item.id === id);
    if (!run || !reference) return;
    try {
      const record = await readExperiment(id);
      if (currentRunId.current !== run.id) return;
      if (!matchesPythonExperiment(run, reference, record))
        throw Error(
          "Saved experiment does not match this Python source snapshot.",
        );
      dispatch({ type: "import-experiment", record, open: true });
      if (target === "jobs" && record.job) {
        dispatch({ type: "job", id: record.job.id });
        dispatch({ type: "navigate", page: "jobs" });
      }
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : "Cannot open saved experiment.",
      );
    }
  };
  const failure = readError?.id === state.pythonRunId ? readError : undefined;
  return {
    run,
    runs,
    environment,
    error:
      error ||
      (stopError && stopError.id === state.pythonRunId
        ? stopError.message
        : "") ||
      failure?.message || "",
    missingRun: !!failure?.missing && !error && !submitting,
    updatesInterrupted: !!failure && !failure.missing,
    submitting,
    selectedRunId: state.pythonRunId,
    stopping: stopRequests.has(state.pythonRunId || ""),
    recovering,
    importing,
    previews: previews.runId === state.pythonRunId ? previews.files : {},
    retryLoading: () => {
      setError("");
      setRefreshVersion((value) => value + 1);
    },
    recollect,
    importFile,
    start,
    synthesize: (recipe: { name: string; source: string }) =>
      start(false, undefined, undefined, {
        name: recipe.name,
        source: recipe.source,
      }),
    startDraft: (file: DraftChange) => start(false, undefined, file),
    startReviewed: (action: ReviewAction) => start(false, action),
    cancel,
    openCircuit,
    openResults,
    openExperiment,
  };
}
export type PythonWorkspace = ReturnType<typeof usePythonWorkspace>;
