import { readLayout } from "./editor-layout.ts";
import { splitLegacyTabs, storedSessions } from "./project-session.ts";
import { validPoints } from "./checkpoints.ts";
import { normalizeModelFolder } from "./model-folders.ts";
import { validPythonStyle } from "./python-style.ts";
import {
  pythonExample,
  migrateLegacyPythonExample,
} from "./python-workspace.ts";
import type {
  AgentDraft,
  EditorLink,
  Model,
  ProgramSnapshot,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import { basicExamples, examples } from "./templates.ts";

type WorkspaceStorage = Pick<Storage, "getItem" | "setItem">;
export type BackupStatus =
  | { saved: true }
  | { saved: false; reason: "quota" | "unavailable" | "conflict" };

function readText(storage: Pick<Storage, "getItem">, key: string) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function readJSON<T>(
  storage: Pick<Storage, "getItem">,
  key: string,
  fallback: T,
): T {
  try {
    return JSON.parse(storage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function restoreEditorLink(link: EditorLink | undefined, name: string) {
  return link &&
    link.modelName === name &&
    (/^[a-f0-9]{32}\.(?:qasm|py)$/.test(link.id) || !!link.project) &&
    typeof link.base === "string" &&
    typeof link.revision === "string"
    ? link
    : undefined;
}

function restoreAgentDraft(draft?: AgentDraft): AgentDraft | undefined {
  if (
    !draft ||
    typeof draft.name !== "string" ||
    typeof draft.source !== "string" ||
    (draft.language !== "python" && draft.language !== "qasm") ||
    !Array.isArray(draft.undo)
  )
    return undefined;
  return {
    name: draft.name,
    source: draft.source,
    language: draft.language,
    undo: draft.undo.filter((source) => typeof source === "string").slice(-40),
    editorLink: restoreEditorLink(draft.editorLink, draft.name),
    pythonStyle: validPythonStyle(draft.pythonStyle),
    projectTab:
      typeof draft.projectTab === "string" ? draft.projectTab : undefined,
  };
}

export function restoreWorkspace(
  storage: WorkspaceStorage,
  hash: string,
): WorkspaceState {
  const saved = readJSON<Partial<WorkspaceState>>(
    storage,
    "fq-react-workspace-v1",
    {},
  );
  const legacySource = readText(storage, "fq-code");
  const legacyBell = `qfunc main(output q: qbit[2]) {
    allocate<2>(q);
    H(q[0]);
    CX(q[0], q[1]);
}`;
  const current = saved.source ?? legacySource;
  if (
    (saved.name || readText(storage, "fq-name") || examples[0].name) ===
      "Bell State" &&
    !saved.editorLink &&
    saved.language !== "python" &&
    current?.trim().replaceAll("\r\n", "\n") === legacyBell
  ) {
    try {
      const key = "fq-before-bell-qasm-v1";
      const backup = JSON.stringify({ ...saved, source: current });
      if (!storage.getItem(key)) storage.setItem(key, backup);
      if (storage.getItem(key) === backup) {
        saved.source = basicExamples["Bell State"];
        const draft = saved.languageDrafts?.qasm;
        if (draft?.source === current && draft.name === "Bell State")
          draft.source = saved.source;
      }
    } catch {
      // Preserve the original if the recovery copy cannot be stored.
    }
  }
  // Explicitly supported legacy examples are upgraded with a durable recovery copy.
  const original = JSON.stringify(saved);
  let migrated = false;
  const upgrade = (source: string) => {
    const next = migrateLegacyPythonExample(source);
    migrated ||= next !== source;
    return next;
  };
  const nextSaved = {
    ...saved,
    source:
      typeof saved.source === "string" ? upgrade(saved.source) : saved.source,
    languageDrafts: saved.languageDrafts
      ? Object.fromEntries(
          Object.entries(saved.languageDrafts).map(([key, draft]) => [
            key,
            {
              ...draft,
              source: upgrade(draft.source),
            },
          ]),
        )
      : saved.languageDrafts,
    models: saved.models?.map((model) => ({
      ...model,
      source: upgrade(model.source),
    })),
  };
  if (migrated) {
    try {
      const key = "fq-before-save-load-migration-v1";
      if (!storage.getItem(key)) storage.setItem(key, original);
      Object.assign(saved, nextSaved);
    } catch {
      // Keep the original draft if a recovery copy cannot be saved.
    }
  }

  const fresh = saved.source == null && legacySource == null;
  const source = saved.source ?? legacySource ?? pythonExample;
  const name =
    saved.name ||
    readText(storage, "fq-name") ||
    (fresh ? "Python Bell pair" : examples[0].name);
  const validPrograms = (value: unknown): value is ProgramSnapshot[] =>
    Array.isArray(value);
  const previous = readJSON<ProgramSnapshot[]>(
    storage,
    "fq-quantum-programs-v1",
    [],
  );
  const programs = (validPrograms(saved.programs) ? saved.programs : previous)
    .filter(
      (p) =>
        typeof p.source === "string" && Array.isArray(p.compiled?.instructions),
    )
    .slice(0, 8);
  const page = ["model", "synthesis", "program", "execution", "jobs"].includes(
    hash,
  )
    ? hash
    : "model";
  return splitLegacyTabs({
    checkpoints: validPoints(saved.checkpoints),
    agentDraft: restoreAgentDraft(saved.agentDraft),
    project: saved.project,
    projectSessions: storedSessions(saved.projectSessions),
    projectRuns: Array.isArray(saved.projectRuns) ? saved.projectRuns.filter(
      link => typeof link?.run === "string" && typeof link.project === "string",
    ).slice(0, 100) : [],
    projectTabs: Array.isArray(saved.projectTabs)
      ? saved.projectTabs
          .filter(
            (tab) =>
              typeof tab.path === "string" &&
              typeof tab.source === "string" &&
              tab.editorLink?.project,
          )
          .slice(0, 32)
      : [],
    libraryTabs: Array.isArray(saved.libraryTabs)
      ? saved.libraryTabs
          .filter(
            (t) =>
              typeof t?.id === "string" &&
              typeof t.source === "string" &&
              typeof t.path === "string" &&
              typeof t.base === "string",
          )
          .map((t) => ({ ...t, undo: [] }))
      : [],
    activeLibraryTab: saved.activeLibraryTab,
    previewTab: saved.previewTab,
    editorLayout: readLayout(saved.editorLayout),
    tabOrder: Array.isArray(saved.tabOrder) ? saved.tabOrder : [],
    activeProjectTab: saved.activeProjectTab,
    projectScratch: saved.projectScratch,
    schema: "flagqai.quantum-workspace.v1",
    language: fresh || saved.language === "python" ? "python" : "qasm",
    languageDrafts: saved.languageDrafts,
    comparison:
      saved.comparison &&
      [saved.comparison.left, saved.comparison.right].every(
        (id) => typeof id === "string" && /^fqx-[a-f0-9]{32}$/.test(id),
      ) &&
      saved.comparison.left !== saved.comparison.right
        ? saved.comparison
        : undefined,
    pythonRunId: saved.pythonRunId,
    page: page as WorkspaceState["page"],
    modelPanel:
      saved.modelPanel === "compilation"
        ? "compilation"
        : "output",
    name,
    source,
    editorLink: restoreEditorLink(saved.editorLink, name),
    programs,
    selectedProgramId:
      programs.some((p) => p.id === saved.selectedProgramId) ||
      (typeof saved.selectedProgramId === "string" &&
        /^fqx-[a-f0-9]{32}$/.test(saved.selectedProgramId))
        ? saved.selectedProgramId!
        : programs[0]?.id || null,
    models: Array.isArray(saved.models)
      ? saved.models
      : readJSON<Model[]>(storage, "fq-documents", []),
    pythonStyles: saved.pythonStyles,
    modelFolders: Array.isArray(saved.modelFolders)
      ? [...new Set(saved.modelFolders.map(normalizeModelFolder))]
          .filter((folder): folder is string => folder !== null)
          .slice(-128)
      : [],
    jobs: [],
    jobSource: saved.jobSource === "hardware" || saved.jobSource === "python"
      ? saved.jobSource : undefined,
    jobCircuits: Array.isArray(saved.jobCircuits)
      ? saved.jobCircuits.slice(0, 100).filter(
          (link) => typeof link?.job === "string" &&
            (typeof link.circuit === "string" || typeof link.project === "string"),
        )
      : undefined,
    selectedJobId:
      typeof saved.selectedJobId === "string" ? saved.selectedJobId : null,
    selectedResearchRunId:
      typeof saved.selectedResearchRunId === "string" &&
      /^invsqrt-[a-f0-9]{32}$/.test(saved.selectedResearchRunId)
        ? saved.selectedResearchRunId
        : undefined,
    execution: null,
    runHost: saved.runHost === page && typeof saved.pendingCircuitId === "string" ? saved.runHost : undefined,
    pendingCircuitId: (page === "execution" || saved.runHost === page) && typeof saved.pendingCircuitId === "string"
      ? saved.pendingCircuitId : undefined,
    shots: saved.shots || 2048,
    seed: saved.seed ?? 42,
    jobName: typeof saved.jobName === "string" ? saved.jobName : "",
    zoom: 90,
    agentOpen: saved.agentOpen === true,
    busy: false,
    error: null,
    undo: [],
  });
}
export function workspaceBackup(state: WorkspaceState) {
  const {
    modelPanel,
    source,
    name,
    language,
    languageDrafts,
    comparison,
    pythonRunId,
    agentOpen,
    programs,
    models,
    modelFolders,
    pythonStyles,
    selectedProgramId,
    selectedJobId,
    selectedResearchRunId,
    shots,
    seed,
    jobName,
    schema,
    project,
    projectTabs,
    activeProjectTab,
    projectScratch,
    editorLink,
    agentDraft,
  } = state;
  return JSON.stringify({
    checkpoints: state.checkpoints,

    modelPanel,
    schema,
    project,
    projectSessions: storedSessions(state.projectSessions),
    projectRuns: state.projectRuns,
    libraryTabs: state.libraryTabs?.map((t) => ({ ...t, undo: [] })),
    activeLibraryTab: state.activeLibraryTab,
    previewTab: state.previewTab,
    editorLayout: state.editorLayout,
    tabOrder: state.tabOrder,
    projectTabs: projectTabs?.map((tab) => ({ ...tab, undo: [] })),
    activeProjectTab,
    projectScratch: projectScratch
      ? { ...projectScratch, undo: [] }
      : undefined,
    language,
    languageDrafts,
    comparison,
    pythonRunId,
    agentOpen,
    editorLink,
    agentDraft,
    source,
    name,
    programs: programs.filter((program) => !program.experiment),
    jobSource: state.jobSource,
    jobCircuits: state.jobCircuits,
    runHost: state.runHost,
    pendingCircuitId: state.page === "execution" || state.runHost === state.page
      ? state.execution?.id ?? state.pendingCircuitId : undefined,
    models,
    modelFolders,
    pythonStyles,
    selectedProgramId,
    selectedJobId,
    selectedResearchRunId,
    shots,
    seed,
    jobName,
  });
}

const workspaceKey = "fq-react-workspace-v1";

// Capture the same revision used for initial hydration. Reading the hash later
// must never silently advance this tab's write baseline.
export function workspaceRevision(storage: WorkspaceStorage) {
  return { snapshot: readText(storage, workspaceKey) };
}

function draftIdentity(raw: string | null) {
  if (!raw) return raw;
  try {
    const { source, name, language, languageDrafts, agentDraft, project,
      projectTabs, libraryTabs, projectSessions, projectScratch, models,
      modelFolders, checkpoints, editorLink } = JSON.parse(raw);
    return JSON.stringify([source, name, language, languageDrafts, agentDraft,
      project?.id, projectTabs, libraryTabs, projectSessions, projectScratch,
      models, modelFolders, checkpoints, editorLink]);
  } catch {
    return raw;
  }
}

export function persistWorkspace(
  storage: WorkspaceStorage,
  state: WorkspaceState,
  revision?: ReturnType<typeof workspaceRevision>,
): BackupStatus {
  try {
    // This single write is authoritative. A failure must keep the previous
    // snapshot intact; never clear storage to make room for a new draft.
    const snapshot = workspaceBackup(state);
    const previous = revision ? storage.getItem(workspaceKey) : readText(storage, workspaceKey);
    if (previous === snapshot) {
      if (revision) revision.snapshot = previous;
      return { saved: true };
    }
    if (revision && previous !== revision.snapshot &&
        draftIdentity(previous) !== draftIdentity(revision.snapshot) &&
        draftIdentity(previous) !== draftIdentity(snapshot))
      return { saved: false, reason: "conflict" };
    storage.setItem(workspaceKey, snapshot);
    if (revision) revision.snapshot = snapshot;
  } catch (error) {
    return {
      saved: false,
      reason:
        error instanceof Error && /Quota/i.test(error.name)
          ? "quota"
          : "unavailable",
    };
  }
  try {
    // Legacy mirrors are optional once the complete snapshot is durable.
    const { source, name, programs } = state;
    storage.setItem("fq-code", source);
    storage.setItem("fq-name", name);
    storage.setItem(
      "fq-quantum-programs-v1",
      JSON.stringify(programs.filter((program) => !program.experiment)),
    );
  } catch {
    /* The authoritative workspace snapshot was already saved. */
  }
  return { saved: true };
}
