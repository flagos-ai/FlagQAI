import { readLayout } from "./editor-layout.ts";
import type {
  ProgramSnapshot,
  QuantumJob,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import type { ProjectInfo } from "./project-workspace";

// Only editor state and review preferences follow a folder. Never restore a
// live submission, a compute connection or an authorization from this cache.
const fields = [
  "projectTabs",
  "activeProjectTab",
  "projectScratch",
  "libraryTabs",
  "activeLibraryTab",
  "previewTab",
  "tabOrder",
  "editorLayout",
  "languageDrafts",
  "language",
  "source",
  "name",
  "undo",
  "editorLink",
  "agentDraft",
  "modelPanel",
  "pythonRunId",
  "selectedJobId",
  "selectedProgramId",
  "jobSource",
  "shots",
  "seed",
  "jobName",
  "zoom",
] as const;
type View = Pick<WorkspaceState, (typeof fields)[number]>;
export type ProjectSession = { id: string; view: View; agentOpen?: boolean };

function view(state: View): View {
  return Object.fromEntries(fields.map((key) => [key, state[key]])) as View;
}

export function storedSessions(sessions?: ProjectSession[]) {
  if (!Array.isArray(sessions)) return [];
  return sessions.flatMap((item) => {
    if (!item) return [];
    const { id, view: saved } = item;
    if (
      typeof id !== "string" ||
      typeof saved?.source !== "string" ||
      typeof saved.name !== "string" ||
      !Number.isInteger(saved.shots)
    )
      return [];
    const tabs = Array.isArray(saved.projectTabs) ? saved.projectTabs : [];
    const library = Array.isArray(saved.libraryTabs) ? saved.libraryTabs : [];
    return [
      {
        id,
        agentOpen: typeof item.agentOpen === "boolean" ? item.agentOpen : undefined,
        view: {
          ...view(saved),
          editorLayout: readLayout(saved.editorLayout),
          undo: [],
          projectTabs: tabs
            .filter(
              (t) => t?.project?.id === id && t.editorLink?.project?.id === id,
            )
            .map((t) => ({ ...t, undo: [] })),
          libraryTabs: library
            .filter((t) => typeof t?.source === "string")
            .map((t) => ({ ...t, undo: [] })),
          projectScratch: saved.projectScratch && {
            ...saved.projectScratch,
            undo: [],
          },
        },
      },
    ];
  });
}

export function switchProject(
  state: WorkspaceState,
  project: ProjectInfo,
): WorkspaceState {
  if (!state.project || state.project.id === project.id)
    return { ...state, project };
  const sessions = state.projectSessions ?? [];
  const saved = sessions.find((item) => item.id === project.id);
  const restored = saved?.view ?? {
    name: "Untitled",
    language: "python",
    source: "",
    undo: [],
    shots: 2048,
    seed: 42,
    jobName: "",
    zoom: 90,
    selectedProgramId: null,
    selectedJobId: null,
  };
  return {
    ...state,
    ...view(restored),
    project,
    agentOpen: saved?.agentOpen ?? state.agentOpen,
    projectSessions: [
      { id: state.project.id, view: view(state), agentOpen: state.agentOpen },
      ...sessions.filter(
        (item) => item.id !== project.id && item.id !== state.project!.id,
      ),
    ],
    page: "model",
    error: null,
    execution: null,
    pendingCircuitId: undefined,
    runHost: undefined,
    comparison: undefined,
    selectedResearchRunId: undefined,
  };
}

export function circuitProject(
  state: WorkspaceState,
  program: ProgramSnapshot,
) {
  return (
    program.origin?.project?.id ??
    program.projectId ??
    state.projectRuns?.find((item) => item.run === program.origin?.run_id)
      ?.project
  );
}

export function jobProject(state: WorkspaceState, job: QuantumJob) {
  return (
    job.origin?.project?.id ??
    state.projectRuns?.find((item) => item.run === job.origin?.run_id)
      ?.project ??
    state.jobCircuits?.find((item) => item.job === job.id)?.project
  );
}

// Older workspaces kept files from multiple folders in one tab strip. Keep
// the visible file active and move the other tabs to their owning folders.
export function splitLegacyTabs(state: WorkspaceState): WorkspaceState {
  const tabs = state.projectTabs ?? [];
  const active = tabs.find((tab) => tab.id === state.activeProjectTab)?.project;
  const project =
    active && active.id !== state.project?.id ? active : state.project;
  if (!project) return state;
  const sessions = [...(state.projectSessions ?? [])];
  const owners = new Set(tabs.map((tab) => tab.project?.id));
  owners.delete(project.id);
  if (!owners.size && project === state.project) return state;
  for (const id of owners) {
    if (!id) continue;
    const files = tabs.filter((tab) => tab.project?.id === id);
    const first = files.find((tab) => !tab.closed) ?? files[0];
    const existing = sessions.find((item) => item.id === id);
    if (existing) {
      const cached = existing.view.projectTabs ?? [];
      existing.view.projectTabs = [
        ...cached,
        ...files.filter((file) => !cached.some((tab) => tab.id === file.id)),
      ];
    } else {
      sessions.push({
        id,
        view: {
          ...first,
          projectTabs: files,
          activeProjectTab: first.id,
          shots: 2048,
          seed: 42,
          jobName: "",
          zoom: 90,
          selectedProgramId: null,
          selectedJobId: null,
          undo: [],
        },
      });
    }
  }
  return {
    ...state,
    project,
    projectSessions: sessions,
    projectTabs: tabs.filter((tab) => tab.project?.id === project.id),
  };
}
