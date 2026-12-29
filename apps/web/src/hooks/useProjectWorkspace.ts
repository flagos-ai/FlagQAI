import { isTextDocument } from "../state/document-language";
import { documentDirty, type Documents } from "./useDocuments";
import { pastePaths } from "../state/file-copy";
import { applyMove } from "../api/project-move";
import { moveImports, type MovePlan } from "../state/python-move";
import type { SourceIndex } from "./useProjectIndex";
import { useEffect, useRef, useState } from "react";
import { projectsAPI, type FileOperation } from "../api/projects";
import {
  projectDirty,
  projectNeedsReview,
  checkpointProject,
  type ProjectInfo,
  type ProjectTab,
} from "../state/project-workspace";
import type {
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
const largeSource = (source: string) =>
  new TextEncoder().encode(source).length > 32768;

export function useProjectWorkspace(
  state: WorkspaceState,
  dispatch: React.Dispatch<WorkspaceAction>,
  index: SourceIndex,
  documents: Documents,
  autoSave: boolean,
) {
  const [registry, setRegistry] = useState<{
    workspace_root: string;
    projects: ProjectInfo[];
  }>({ workspace_root: "", projects: [] });
  const [refreshError, setRefreshError] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const latest = useRef(state);
  latest.current = state;
  const operation = useRef(false);
  const refreshRegistry = () =>
    projectsAPI
      .list()
      .then(setRegistry)
      .catch((problem) => setError(String(problem)));
  useEffect(() => {
    void refreshRegistry();
  }, []);
  useEffect(() => {
    if (!state.project) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const previous = latest.current.project;
        if (!previous || previous.id !== state.project!.id) return;
        const tree = await projectsAPI.tree(previous.id, controller.signal);
        if (controller.signal.aborted) return;
        if (
          previous.snapshot_hash !== tree.snapshot_hash ||
          JSON.stringify(previous) !== JSON.stringify(tree)
        )
          dispatch({ type: "project-select", project: tree, refresh: true });
        setRefreshError("");
        const revisions = new Map(tree.files?.map((file) => [file.path, file.revision]));
        for (const tab of latest.current.projectTabs || []) {
          const revision = tab.editorLink.incoming?.revision ?? tab.editorLink.revision;
          if (
            tab.closed ||
            tab.id === latest.current.activeProjectTab ||
            (revision && revisions.get(tab.path) === revision)
          )
            continue;
          try {
            const started = Date.now();
            const file = await projectsAPI.pollSource(
              tab.project.id, tab.path, revision, controller.signal,
            );
            if (controller.signal.aborted) return;
            if (!("source" in file)) continue;
            file.observedAt = started;
            if (!controller.signal.aborted)
              dispatch({ type: "project-file-update", file });
          } catch {
            /* Missing files retain their cached drafts. Reopening reports the error. */
          }
        }
      } catch (problem) {
        if (!controller.signal.aborted) setRefreshError(String(problem));
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, document.hidden ? 10000 : 2000);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [state.project?.id, dispatch]);
  const perform = async (
    task: () => Promise<void>,
    report: (message: string) => void = setError,
  ) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
      return true;
    } catch (problem) {
      report(
        problem instanceof Error ? problem.message : "Project action failed.",
      );
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };
  const openProject = async (
    path: string,
    create = false,
    signal?: AbortSignal,
    report?: (message: string) => void,
  ) => {
    const success = await perform(
      async () => {
        const project = await projectsAPI.open(path, create, signal);
        if (signal?.aborted) return;
        dispatch({ type: "project-select", project });
        void refreshRegistry();
      },
      (message) => {
        if (!signal?.aborted) (report ?? setError)(message);
      },
    );
    return !!success && !signal?.aborted;
  };
  const opening = useRef<{ path: string; preview: boolean } | null>(null);
  const openFile = async (
    path: string,
    preview = false,
    onText?: () => void,
  ) => {
    if (opening.current?.path === path && !preview)
      opening.current.preview = false;
    if (operation.current) return;
    const request = { path, preview };
    opening.current = request;
    try {
      return await perform(async () => {
        const project = latest.current.project;
        if (!project) return;
        if (path.toLowerCase().endsWith(".fqx")) {
          const record = await projectsAPI.artifact(project.id, path);
          dispatch({ type: "import-experiment", record, open: true });
          return;
        }
        try {
          const file = await projectsAPI.read(
            project.id,
            path,
            undefined,
            true,
          );
          if (project.id !== latest.current.project?.id)
            throw Error("Project changed.");
          if (largeSource(file.source)) {
            const cached = checkpointProject(latest.current).projectTabs?.find(
              (t) => t.id === file.id,
            );
            if (
              cached &&
              (projectDirty(cached) || projectNeedsReview(cached))
            ) {
              dispatch({ type: "project-tab", id: file.id });
              dispatch({ type: "project-file-update", file });
              return;
            }
            await documents.open(path, file);
            if (cached) dispatch({ type: "project-close-tab", id: file.id });
            onText?.();
            return;
          }
          dispatch({
            type: "project-open-file",
            project,
            file,
            preview: request.preview,
          });
          if (!request.preview) dispatch({ type: "project-pin", id: file.id });
        } catch (problem) {
          const cached = latest.current.projectTabs?.find(
            (tab) => tab.project.id === project.id && tab.path === path,
          );
          if (cached) dispatch({ type: "project-tab", id: cached.id });
          throw problem;
        }
      });
    } finally {
      opening.current = null;
    }
  };
  const refreshFiles = async (id: string) => {
    try {
      const tree = await projectsAPI.tree(id);
      dispatch({ type: "project-select", project: tree, refresh: true });
      return tree;
    } catch {
      setRefreshError("Refresh project files to see the latest changes.");
    }
  };
  const save = () =>
    perform(async () => {
      const current = latest.current;
      const tab = current.projectTabs?.find(
        (item) => item.id === current.activeProjectTab,
      );
      if (tab) {
        const saved = await saveProjectTab(
          {
            ...tab,
            source: current.source,
            editorLink: current.editorLink || tab.editorLink,
          },
          dispatch,
          { allowDocument: true },
        );
        if (
          largeSource(saved.source) &&
          latest.current.activeProjectTab === tab.id &&
          latest.current.source === saved.source
        ) {
          await documents.open(tab.path, saved);
          dispatch({ type: "project-close-tab", id: tab.id });
        }
        await refreshFiles(tab.project.id);
      } else dispatch({ type: "save" });
    });
  const saveAll = () =>
    perform(async () => {
      const snapshot = checkpointProject(latest.current);
      await documents.saveAll();
      for (const tab of snapshot.projectTabs || []) {
        if (
          tab.closed ||
          tab.project.id !== snapshot.project?.id ||
          !projectDirty(tab)
        )
          continue;
        try {
          await saveProjectTab(tab, dispatch);
        } catch (problem) {
          documents.activate();
          dispatch({ type: "project-tab", id: tab.id });
          throw problem;
        }
      }
      if (latest.current.project) await refreshFiles(latest.current.project.id);
    });
  // Only edits made while enabled are eligible. Never flush a restored draft on mount.
  const previous = useRef(state);
  const pending = useRef(new Map<string, string>());
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (!autoSave || before.project?.id !== state.project?.id)
      pending.current.clear();
    // Bulk replacement and rollback leave drafts for explicit review.
    if (
      before.checkpoints !== state.checkpoints &&
      (state.checkpoints?.[0]?.label === "Replace" ||
        before.checkpoints?.[0]?.label === "Replace")
    ) {
      for (const tab of state.projectTabs ?? []) {
        if (pending.current.get(tab.id) !== tab.source)
          pending.current.delete(tab.id);
      }
      return;
    }
    if (
      !autoSave ||
      before.activeProjectTab !== state.activeProjectTab ||
      !state.activeProjectTab ||
      before.source === state.source
    )
      return;
    pending.current.set(state.activeProjectTab, state.source);
  }, [autoSave, state]);
  useEffect(() => {
    if (!autoSave || busy || !pending.current.size) return;
    const timer = setTimeout(() => {
      const snapshot = checkpointProject(latest.current);
      void perform(async () => {
        const edits = new Map(pending.current);
        pending.current.clear();
        for (const tab of snapshot.projectTabs ?? []) {
          if (edits.get(tab.id) !== tab.source) continue;
          if (
            tab.closed ||
            !projectDirty(tab) ||
            projectNeedsReview(tab) ||
            tab.project.id !== snapshot.project?.id ||
            largeSource(tab.source)
          )
            continue;
          await saveProjectTab(tab, dispatch);
        }
      });
    }, 1200);
    return () => clearTimeout(timer);
  }, [autoSave, busy, state.source, state.activeProjectTab, state.project?.id]);
  const createFile = (path: string, report?: (message: string) => void) =>
    perform(async () => {
      const project = latest.current.project;
      if (!project) return;
      const text = isTextDocument(path);
      const create = text ? projectsAPI.createDocument : projectsAPI.save;
      const file = await create(project.id, path, "");
      if (latest.current.project?.id !== project.id) return;
      rememberFiles(project, [
        { action: "trash", path, expected_revision: file.revision },
      ], "create");
      try {
        if (text) await documents.open(path, file);
        else dispatch({ type: "project-open-file", project, file });
      } finally {
        await refreshFiles(project.id);
      }
    }, report);
  type CopiedFile = { path: string; revision: string; source?: string };
  const [clipboard, copy] = useState<{ id: string; files: CopiedFile[] }>();
  const copied =
    clipboard?.id === state.project?.id ? clipboard?.files : undefined;
  const copyFiles = (files: CopiedFile[]) => {
    const current = checkpointProject(latest.current);
    if (!current.project || !files.length) return;
    const id = current.project.id;
    copy({
      id,
      files: files.map((f) => {
        const tab = current.projectTabs?.find(
          (t) => t.path === f.path && t.project.id === id && !t.closed,
        );
        const text = documents.tabs.find((t) => t.file.path === f.path);
        return {
          ...f,
          source: text && text.restored !== "clean" ? text.source : tab?.source,
        };
      }),
    });
  };
  const pasteFiles = (folder: string) =>
    perform(async () => {
      const project = latest.current.project;
      if (!project || !copied || project.id !== clipboard?.id) return;
      const taken = project.truncated
        ? (await projectsAPI.names(project.id, folder)).paths
        : undefined;
      const paths = pastePaths(
        project,
        copied.map((f) => f.path),
        folder,
        taken,
      );
      const contents: string[] = [];
      for (const item of copied) {
        if (item.source !== undefined) contents.push(item.source);
        else {
          const disk = await (
            isTextDocument(item.path) ? projectsAPI.document : projectsAPI.read
          )(project.id, item.path);
          if (disk.revision !== item.revision)
            throw Error("File changed. Copy again: " + item.path);
          contents.push(disk.source);
        }
      }
      const saved: { path: string; revision: string }[] = [];
      try {
        for (const [i, path] of paths.entries()) {
          if (latest.current.project?.id !== project.id)
            throw Error("Project changed.");
          saved.push(
            await (
              isTextDocument(path)
                ? projectsAPI.createDocument
                : projectsAPI.save
            )(project.id, path, contents[i]),
          );
        }
      } catch (error) {
        const results = await Promise.allSettled(
          saved.map((f) =>
            projectsAPI.changeFile(project.id, {
              action: "trash",
              path: f.path,
              expected_revision: f.revision,
            }),
          ),
        );
        if (results.some((r) => r.status === "rejected"))
          throw Error(
            "Some copies remain. Review the destination before retrying.",
          );
        throw error;
      } finally {
        await refreshFiles(project.id);
      }
      rememberFiles(
        project,
        saved.map((f) => ({
          action: "trash",
          path: f.path,
          expected_revision: f.revision,
        })),
        "paste",
      );
    });
  const [undo, setUndo] = useState<MovePlan>();
  type UndoKind = "create" | "paste" | "restore" | "move";
  const [fileUndo, setFileUndo] = useState<{
    id: string;
    actions: FileOperation[];
    kind: UndoKind;
  }>();
  function rememberFiles(
    project: ProjectInfo,
    actions: FileOperation[],
    kind: UndoKind,
  ) {
    setUndo(undefined);
    setFileUndo(actions.length ? { id: project.id, actions, kind } : undefined);
  }
  function checkDocuments(actions: FileOperation[]) {
    const paths = new Set(actions.flatMap((a) => [a.path, a.target]));
    if (
      [...documents.tabs, ...documents.retained].some(
        (t) =>
          paths.has(t.file.path) &&
          (documentDirty(t) ||
            t.incoming ||
            t.saving ||
            t.error ||
            actions.some((a) => a.target === t.file.path)),
      )
    )
      throw Error("Save drafts and review pending changes first.");
  }
  function checkTabs(project: ProjectInfo, actions: FileOperation[]) {
    checkDocuments(actions);
    const tabs =
      checkpointProject(latest.current).projectTabs?.filter(
        (t) =>
          t.project.id === project.id &&
          (t.language === "python" ||
            actions.some((a) => a.path === t.path || a.target === t.path)),
      ) ?? [];
    if (tabs.some((t) => projectDirty(t) || projectNeedsReview(t)))
      throw Error("Save drafts and review pending changes first.");
    if (
      tabs.some(
        (t) =>
          !t.closed &&
          t.editorLink.revision !==
            project.files?.find((f) => f.path === t.path)?.revision,
      )
    )
      throw Error("File changed on disk. Review it before continuing.");
    return tabs;
  }
  function planMove(
    project: ProjectInfo,
    actions: FileOperation[],
  ): MovePlan | undefined {
    if (!actions.some((a) => a.action === "move" && /\.py$/i.test(a.path)))
      return;
    // File moves remain exclusive and revision-checked even when a complete
    // import rewrite is unavailable.
    if (project.truncated) return;
    checkTabs(project, actions);
    if (index.loading || index.missing || project.errors?.length)
      throw Error("Complete the project index before moving Python files.");
    const docs = index.index.docs.filter(
      (d) => d.python && d.projectId === project.id,
    );
    if (
      docs.some(
        (d) =>
          d.file &&
          d.file.revision !==
            project.files?.find((f) => f.path === d.file!.path)?.revision,
      )
    )
      throw Error("File changed on disk. Review it before continuing.");
    const edits = moveImports(docs, actions);
    if (!edits.length) return;
    if (!project.snapshot_hash)
      throw Error("Refresh project files before continuing.");
    return {
      id: project.id,
      hash: project.snapshot_hash,
      actions,
      edits: edits.map((e) => ({
        ...e,
        revision: project.files!.find((f) => f.path === e.path)!.revision!,
      })),
    };
  }
  const refactor = (plan: MovePlan, report?: (message: string) => void) =>
    perform(async () => {
      const project = latest.current.project;
      if (
        !project ||
        project.id !== plan.id ||
        project.snapshot_hash !== plan.hash
      )
        throw Error("Project changed. Review files before continuing.");
      const tabs = checkTabs(project, plan.actions);
      let applied: Awaited<ReturnType<typeof applyMove>>;
      try {
        applied = await applyMove(plan);
      } catch (error) {
        const restored = (
          error as Error & {
            restored?: {
              id: string;
              path: string;
              revision: string;
              source: string;
              expected: string;
            }[];
          }
        ).restored;
        if (restored) {
          dispatch({ type: "disk-reviewed", files: restored, time: Date.now(), move: true });
          const tree = await projectsAPI.tree(plan.id).catch(() => undefined);
          if (tree) dispatch({ type: "project-select", project: tree, refresh: true });
        }
        throw error;
      }
      const { tree, files, moved, undo: inverse } = applied;
      setFileUndo(undefined);
      setUndo(plan === undo ? undefined : inverse);
      dispatch({ type: "disk-reviewed", files, time: Date.now(), move: true });
      if (latest.current.project?.id !== plan.id) return;
      dispatch({ type: "project-select", project: tree, refresh: true });
      const active = latest.current.activeProjectTab;
      for (const [i, op] of plan.actions.entries()) {
        if (isTextDocument(op.path)) {
          documents.relocated(op.path, moved[i]);
          continue;
        }
        const tab = tabs.find((t) => t.path === op.path);
        if (!tab) continue;
        dispatch({ type: "project-close-tab", id: tab.id });
        if (!tab.closed)
          dispatch({
            type: "project-open-file",
            project: tree,
            file: moved[i],
          });
      }
      if (active) {
        const from = tabs.find((t) => t.id === active);
        const to = plan.actions.findIndex((a) => a.path === from?.path);
        dispatch({ type: "project-tab", id: moved[to]?.id ?? active });
      }
    }, report);
  const changeFiles = (
    project: ProjectInfo,
    actions: FileOperation[],
    report: (message: string) => void,
    complete: (path: string) => void,
    reversing = false,
  ) =>
    perform(async () => {
      const state = checkpointProject(latest.current);
      if (state.project?.id !== project.id) return;
      const tabs =
        state.projectTabs?.filter((t) => t.project.id === project.id) ?? [];
      const paths = new Set(actions.flatMap((a) => [a.path, a.target]));
      checkDocuments(actions);
      if (
        tabs.some(
          (tab) =>
            paths.has(tab.path) &&
            (projectDirty(tab) || projectNeedsReview(tab)),
        )
      )
        throw Error("Save drafts and review pending changes first.");
      if (reversing) {
        const tree = await projectsAPI.tree(project.id);
        const entries = new Map(
          [...(tree.files ?? []), ...(tree.documents ?? [])].map((f) => [
            f.path,
            f.revision,
          ]),
        );
        for (const op of actions) {
          if (tree.truncated && op.action !== "restore")
            entries.set(
              op.path,
              (
                await (
                  isTextDocument(op.path)
                    ? projectsAPI.document
                    : projectsAPI.read
                )(project.id, op.path)
              ).revision,
            );
          if (
            op.action !== "restore" &&
            entries.get(op.path) !== op.expected_revision
          )
            throw Error("File changed on disk. Review it before continuing.");
          const dest = op.action === "restore" ? op.path : op.target;
          if (dest && (entries.has(dest) || tree.folders?.includes(dest)))
            throw Error("A file already exists at the destination.");
        }
      }
      const inverse: FileOperation[] = [];
      try {
        for (const [index, action] of actions.entries()) {
          if (latest.current.project?.id !== project.id) return;
          const tab = tabs.find((t) => t.path === action.path);
          const result = await projectsAPI.changeFile(project.id, action);
          if (latest.current.project?.id !== project.id) return;
          if (reversing) {
            const remaining = actions.slice(index + 1);
            setFileUndo((previous) =>
              remaining.length && previous ? { ...previous, actions: remaining } : undefined,
            );
          } else {
            if (action.action === "trash" && result.token)
              inverse.unshift({
                ...action,
                action: "restore",
                token: result.token,
              });
            if (action.action === "move" && result.file)
              inverse.unshift({
                action: "move",
                path: result.file.path,
                target: action.path,
                expected_revision: result.file.revision,
              });
            rememberFiles(project, [...inverse], action.action === "trash" ? "restore" : "move");
          }
          if (isTextDocument(action.path) && action.action !== "restore")
            documents.relocated(action.path, result.file);
          if (tab && action.action !== "restore")
            dispatch({ type: "project-close-tab", id: tab.id });
          if (result.file && tab && !tab.closed)
            dispatch({ type: "project-open-file", project, file: result.file });
          complete(action.path);
        }
      } finally {
        await refreshFiles(project.id);
      }
    }, report);
  const currentUndo =
    state.project && fileUndo?.id === state.project.id ? fileUndo : undefined;
  const undoFiles =
    currentUndo && state.project
      ? () =>
          changeFiles(
            state.project!,
            currentUndo.actions,
            setError,
            () => {},
            true,
          )
      : undefined;
  return {
    planMove,
    refactor,
    undoFiles,
    undoKind: currentUndo?.kind,
    undoTarget: currentUndo?.actions.length === 1
      ? currentUndo.actions[0].path
      : currentUndo?.actions.length,
    copyFiles,
    pasteFiles,
    copied,
    createFolder: (path: string, report: (message: string) => void) =>
      perform(async () => {
        const project = latest.current.project;
        if (!project) return;
        await projectsAPI.createFolder(project.id, path);
        await refreshFiles(project.id);
      }, report),
    undoMove:
      undo &&
      undo.id === state.project?.id &&
      undo.hash === state.project.snapshot_hash
        ? () => refactor(undo)
        : undefined,
    openFiles: (paths: string[]) =>
      perform(async () => {
        const project = latest.current.project;
        if (!project) return;
        const cached =
          latest.current.projectTabs?.filter(
            (tab) =>
              !tab.closed || projectDirty(tab) || tab.editorLink.incoming,
          ) ?? [];
        const extra = paths.filter(
          (path) =>
            !cached.some(
              (tab) => tab.project.id === project.id && tab.path === path,
            ),
        );
        if (cached.length + extra.length > 32)
          throw Error("Select fewer files or close tabs first (32 maximum).");
        for (const path of paths) {
          if (isTextDocument(path)) {
            await documents.open(path);
            continue;
          }
          const file = await projectsAPI.read(project.id, path);
          documents.activate();
          if (project.id !== latest.current.project?.id) return;
          dispatch({ type: "project-open-file", project, file });
          dispatch({ type: "project-pin", id: file.id });
        }
      }),
    changeFiles,
    createNotebook: (id: string, requestId: string) =>
      perform(async () => {
        const { project, file } = await projectsAPI.notebook(id, requestId);
        dispatch({ type: "project-select", project });
        dispatch({ type: "project-open-file", project, file });
        await refreshRegistry();
      }),
    registry,
    error: error || refreshError,
    clearError: () => setError(""),
    openDocument: (task: () => Promise<void>) => perform(task),
    busy,
    openProject,
    openFile,
    createFile,
    save,
    saveAll,
    documentDirty: documents.dirty,
  };
}
export type ProjectWorkspace = ReturnType<typeof useProjectWorkspace>;

export async function saveProjectTab(
  tab: ProjectTab,
  dispatch: React.Dispatch<WorkspaceAction>,
  { allowDocument = false } = {},
) {
  if (tab.editorLink.incoming)
    throw Error(`Review incoming changes in ${tab.path} before saving.`);
  try {
    // Execution and bulk source operations must keep their bounded source API.
    const save =
      allowDocument &&
      (largeSource(tab.source) || largeSource(tab.editorLink.base))
        ? projectsAPI.saveDocument
        : projectsAPI.save;
    const file = await save(
      tab.project.id,
      tab.path,
      tab.source,
      tab.editorLink.revision,
    );
    dispatch({ type: "project-file-saved", file, source: tab.source });
    return file;
  } catch (problem) {
    try {
      const file = await projectsAPI.read(
        tab.project.id,
        tab.path,
        undefined,
        allowDocument,
      );
      dispatch({
        type: "file-changed",
        id: file.id,
        source: file.source,
        revision: file.revision,
        time: Date.now(),
      });
      dispatch({ type: "project-file-update", file });
    } catch {
      /* Retain the browser draft if the disk file is unavailable. */
    }
    throw Error(
      tab.path +
        ": " +
        (problem instanceof Error ? problem.message : "Cannot save file."),
    );
  }
}
