import { executionSourceBlockedReason } from "../state/execution-source";
import { useComputeBackend } from "./useComputeBackend";
import { listExperiments } from "../api/experiments";
import { platformAPI } from "../api/platform";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { quantumAPI } from "../api/quantum-workspace";
import { workspaceReducer } from "../state/reducer";
import {
  persistWorkspace,
  workspaceRevision,
  restoreWorkspace,
  type BackupStatus,
} from "../state/persistence";
import type {
  CompiledProgram,
  ProgramSnapshot,
  QuantumJob,
} from "../contracts/quantum-workspace";

// Defer the browser storage getter until the persistence boundary can catch it.
const workspaceStorage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) =>
    window.localStorage.setItem(key, value),
};

export function useQuantumWorkspace() {
  const backend = useComputeBackend();
  const backendLabel = backend.label;
  const [compilingSource, setCompilingSource] = useState<string | null>(null);
  const actionContext = useRef<{ client: string; session: string } | undefined>(
    undefined,
  );
  const operation = useRef(false);
  const setActionContext = (
    value: { client: string; session: string } | undefined,
  ) => {
    actionContext.current = value;
  };
  const [revision] = useState(() => workspaceRevision(workspaceStorage));
  const [state, dispatch] = useReducer(workspaceReducer, undefined, () =>
    restoreWorkspace(workspaceStorage, location.hash.slice(1)),
  );
  useEffect(() => {
    let live = true;
    void listExperiments()
      .then((records) => {
        if (live) dispatch({ type: "restore-experiments", records });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  // Resolve IDs only after local archives or job history have loaded. Never
  // silently substitute the editor draft for an unavailable execution source.
  useEffect(() => {
    const id = state.pendingCircuitId;
    if (!id || (state.page !== "execution" && state.page !== state.runHost) || state.busy) return;
    if (state.programs.some(program => program.id === id)) {
      dispatch({ type: "execution-circuit", id });
    } else if (id.startsWith("job-circuit:")) {
      const job = state.jobs.find(item => "job-circuit:" + item.id === id);
      if (job) dispatch({ type: "prepare-rerun", id: job.id, created: Date.now(), restore: true });
    }
  }, [state.page, state.runHost, state.busy, state.pendingCircuitId, state.jobs, state.programs]);
  const [backupStatus, setBackupStatus] = useState<BackupStatus>({
    saved: true,
  });
  const retryBackup = () => {
    const next = persistWorkspace(workspaceStorage, state, revision);
    setBackupStatus(next);
  };
  useEffect(() => {
    setBackupStatus(persistWorkspace(workspaceStorage, state, revision));
  }, [state, revision]);
  useEffect(() => {
    if (backupStatus.saved) return;
    const protectDraft = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, [backupStatus.saved]);
  useEffect(() => {
    history.replaceState(null, "", "#" + state.page);
  }, [state.page]);
  useEffect(() => {
    const change = () => {
      const hash = location.hash.slice(1);
      dispatch({
        type: "navigate",
        page: restoreWorkspace(workspaceStorage, hash).page,
      });
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  const compile = useCallback(
    async (source = state.source, name = state.name, stayInModel = false) => {
      if (state.busy || operation.current) return;
      if (state.language === "python" && source === state.source) {
        dispatch({ type: "navigate", page: "model" });
        dispatch({
          type: "error",
          source,
          message: "Use Run Python in Editor to execute this file.",
        });
        return;
      }
      operation.current = true;
      setCompilingSource(source);
      dispatch({ type: "busy", value: true });
      try {
        const context = actionContext.current;
        const response = context
          ? await platformAPI.action<{ program: ProgramSnapshot }>({
              ...context,
              request_id: crypto.randomUUID(),
              operation: "compile",
              origin: "ui",
              source,
              name,
            })
          : undefined;
        const compiled =
          response?.program.compiled || (await quantumAPI.compile(source));
        dispatch({
          type: "compiled",
          stayInModel,
          program: response?.program || {
            id: crypto.randomUUID(),
            name,
            source,
            compiled,
            created: Date.now(),
          },
        });
      } catch (error) {
        dispatch({
          type: "error",
          source,
          message:
            error instanceof Error ? error.message : "Compilation failed.",
        });
      } finally {
        operation.current = false;
        setCompilingSource(null);
        dispatch({ type: "busy", value: false });
      }
    },
    [state.busy, state.source, state.name, state.language],
  );
  const run = useCallback(async (prepare?: () => Promise<void>) => {
    if (state.busy || operation.current) return;
    const blocked =
      (prepare && backend.targetPreview === "simulator" ? "" : backend.runBlockedReason) || executionSourceBlockedReason(state);
    if (blocked) {
      dispatch({
        type: "error",
        source: state.execution?.source || state.source,
        message: blocked,
      });
      return;
    }
    operation.current = true;
    dispatch({ type: "busy", value: true });
    const source = state.execution?.source || state.source;
    try {
      await prepare?.();
      const context = actionContext.current;
      const job = context
        ? (
            await platformAPI.action<{ job: QuantumJob }>({
              ...context,
              request_id: crypto.randomUUID(),
              operation: "run",
              origin: "ui",
              source,
              shots: state.shots,
              seed: state.seed,
              name: state.jobName || state.execution?.name || state.name,
            })
          ).job
        : await quantumAPI.submit(
            source,
            state.shots,
            state.seed,
            state.jobName || state.execution?.name || state.name,
          );
      dispatch({ type: "submitted", job, program: state.execution });
    } catch (error) {
      dispatch({
        type: "error",
        source,
        message: error instanceof Error ? error.message : "Submission failed.",
      });
    } finally {
      operation.current = false;
      dispatch({ type: "busy", value: false });
    }
  }, [state, backend.runBlockedReason, backend.targetPreview]);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const jobs = await quantumAPI.jobs();
        if (!live) return;
        dispatch({ type: "jobs", jobs });
        for (const job of jobs.slice().reverse())
          if (
            job.result &&
            !job.experiment &&
            !state.programs.some((p) => p.source === job.request.source)
          ) {
            // Recovery is source-bound and never replaces the Model draft or page.
            const { counts: _, ...compiled } = job.result;
            const record = {
              id: job.id,
              name: job.name,
              source: job.request.source,
              compiled: compiled as CompiledProgram,
              created: Date.now(),
            };
            dispatch({ type: "recover-program", program: record });
          }
        timer = setTimeout(refresh, 2000);
      } catch {
        if (live) timer = setTimeout(refresh, 3000);
        /* Existing snapshots stay available while the local service is offline. */
      }
    }
    void refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [state.page]);
  return {
    state,
    dispatch,
    compile,
    compilingSource,
    run,
    setActionContext,
    backendLabel,
    backend,
    backupStatus,
    retryBackup,
  };
}
