import { switchProject } from "./project-session.ts";
import { activateLibrary, checkpointLibrary, groupTabs, openTabs } from "./editor-tabs.ts";
import type {
  WorkspaceState,
  WorkspaceAction,
  EditorLink,
  SourceLanguage,
} from "../contracts/quantum-workspace";
export type ProjectInfo = {
  id: string;
  name: string;
  path: string;
  root: string;
  folders?: string[];
  documents?: {path:string; size:number; kind:"document"; revision?:string}[];
  files?: {
    path: string;
    size: number;
    kind: "source" | "artifact";
    revision?: string;
  }[];
  snapshot_hash?: string;
  truncated?: boolean;
  errors?: string[];
};
export type ProjectFile = {
  observedAt?: number;
  id: string;
  path: string;
  workspace_path: string;
  source: string;
  revision: string;
  project: { id: string; path: string };
};
export type ProjectTab = {
  id: string;
  project: ProjectInfo;
  path: string;
  name: string;
  source: string;
  language: SourceLanguage;
  undo: string[];
  editorLink: EditorLink;
  pythonRunId?: string;
  closed?: boolean;
};
export type ProjectDraft = Pick<
  WorkspaceState,
  "name" | "source" | "language" | "undo" | "editorLink" | "pythonRunId"
>;
export type ProjectAction =
  | { type: "project-layout"; layout: import("./editor-layout").EditorLayout }
  | { type: "project-select"; project: ProjectInfo; refresh?: boolean }
  | { type: "project-pin"; id: string }
  | {
      type: "project-open-file";
      preview?: boolean;
      project: ProjectInfo;
      file: ProjectFile;
    }
  | { type: "project-reorder"; id: string; target: string }
  | { type: "project-tab"; id?: string }
  | { type: "project-close-tab"; id: string }
  | { type: "project-file-update"; file: ProjectFile }
  | { type: "project-file-saved"; file: ProjectFile; source: string };
export const projectNeedsReview = (tab: ProjectTab) =>
  !!tab.editorLink.incoming || tab.editorLink.change?.outcome === "pending";
export const projectDirty = (tab: ProjectTab) =>
  tab.source !== tab.editorLink.base;
export function checkpointProject(state: WorkspaceState): WorkspaceState {
  if (state.activeLibraryTab) return checkpointLibrary(state);
  if (state.activeProjectTab)
    return {
      ...state,
      projectTabs: state.projectTabs?.map((tab) =>
        tab.id === state.activeProjectTab
          ? {
              ...tab,
              source: state.source,
              undo: state.undo,
              editorLink: state.editorLink || tab.editorLink,
              pythonRunId: state.pythonRunId,
            }
          : tab,
      ),
    };
  return state.project || state.libraryTabs?.length
    ? {
        ...state,
        projectScratch: {
          name: state.name,
          source: state.source,
          language: state.language,
          undo: state.undo,
          editorLink: state.editorLink,
          pythonRunId: state.pythonRunId,
        },
      }
    : state;
}
function activate(state: WorkspaceState, id?: string): WorkspaceState {
  const local = state.libraryTabs?.find((t) => t.id === id);
  if (local) return activateLibrary(state, local);
  state = { ...state, activeLibraryTab: undefined };
  const tab = state.projectTabs?.find((item) => item.id === id);
  if (!tab)
    return {
      ...state,
      ...state.projectScratch,
      activeProjectTab: undefined,
      error: null,
    };
  return {
    ...state,
    name: tab.name,
    source: tab.source,
    language: tab.language,
    editorLink: tab.editorLink,
    undo: tab.undo,
    pythonRunId: tab.pythonRunId,
    activeProjectTab: tab.id,
    project: state.project?.id === tab.project.id ? state.project : tab.project,
    projectTabs: state.projectTabs?.map((item) =>
      item.id === id ? { ...item, closed: false } : item,
    ),
    page: "model",
    error: null,
  };
}
function receive(tab: ProjectTab, file: ProjectFile): ProjectTab {
  const link = tab.editorLink;
  if (file.observedAt && link.savedAt && file.observedAt < link.savedAt)
    return tab;
  if (link.revision === file.revision)
    return link.incoming
      ? { ...tab, editorLink: { ...link, incoming: undefined } }
      : tab;
  if (link.incoming?.revision === file.revision) return tab;
  if (tab.source !== link.base && tab.source !== file.source)
    return {
      ...tab,
      editorLink: {
        ...link,
        incoming: { source: file.source, revision: file.revision },
      },
    };
  return {
    ...tab,
    source: file.source,
    undo: [...tab.undo, tab.source].slice(-40),
    editorLink: {
      ...link,
      base: file.source,
      revision: file.revision,
      incoming: undefined,
      previous: tab.source,
      updated: Date.now(),
      change: {
        before: link.change?.outcome === "pending" && link.change.after === tab.source
          ? link.change.before : tab.source,
        after: file.source,
        agentSource: file.source,
        revision: file.revision,
        outcome: "pending",
      },
    },
  };
}
export function projectTransition(
  state: WorkspaceState,
  action: WorkspaceAction,
): WorkspaceState | undefined {
  switch (action.type) {
    case "project-select":
      if (action.refresh && action.project.id !== state.project?.id) return state;
      return switchProject(state, action.project);
    case "project-layout":
      return { ...state, editorLayout: { ...state.editorLayout, ...action.layout } };
    case "project-pin":
      return state;
    case "project-reorder":
      return state;
    case "project-tab":
      return activate(state, action.id);
    case "project-close-tab": {
      const tabs = state.projectTabs?.map((tab) =>
        tab.id === action.id ? { ...tab, closed: true } : tab,
      );
      const libraryTabs = state.libraryTabs
        ?.filter(t => !t.closed || t.source !== t.base ||
          state.editorLayout?.closed?.slice(0, 15).some(c => c.id === t.id))
        .map((t) => (t.id === action.id ? { ...t, closed: true } : t));
      const next = { ...state, projectTabs: tabs, libraryTabs };
      const index = groupTabs(state).findIndex(t => t.id === action.id);
      const group = groupTabs(next);
      const remaining = group.length ? group : openTabs(next);
      return (state.activeLibraryTab ?? state.activeProjectTab) === action.id
        ? activate(next, (remaining[index] ?? remaining[index - 1])?.id)
        : next;
    }
    case "project-open-file": {
      if (state.project && action.project.id !== state.project.id) return state;
      state = {
        ...state,
        projectTabs: state.projectTabs?.filter(
          (tab) => !tab.closed || projectDirty(tab) || tab.editorLink.incoming,
        ),
      };
      const existing = state.projectTabs?.find(
        (tab) => tab.id === action.file.id,
      );
      if (!existing && (state.projectTabs?.length || 0) >= 32)
        return {
          ...state,
          error: {
            source: state.source,
            message:
              "32 cached project files are open. Existing drafts are retained.",
          },
        };
      const name = action.file.path.replace(/\.(py|qasm)$/, "");
      const { files: _, folders: _folders, documents: _documents, ...project } = action.project;
      const tab: ProjectTab = existing
        ? receive(existing, action.file)
        : {
            id: action.file.id,
            project,
            path: action.file.path,
            name,
            source: action.file.source,
            language: action.file.path.toLowerCase().endsWith(".py")
              ? "python"
              : "qasm",
            undo: [],
            editorLink: {
              ...action.file,
              path: action.file.workspace_path,
              modelName: name,
              base: action.file.source,
            },
          };
      return activate(
        {
          ...state,
          project: action.project,
          projectTabs: existing
            ? state.projectTabs?.map((item) =>
                item.id === tab.id ? tab : item,
              )
            : [...(state.projectTabs || []), tab],
          projectScratch: state.projectScratch || {
            name: state.name,
            source: state.source,
            language: state.language,
            undo: state.undo,
            editorLink: state.editorLink,
            pythonRunId: state.pythonRunId,
          },
        },
        tab.id,
      );
    }
    case "project-file-update": {
      if (action.file.id === state.activeProjectTab) return state; // The active editor uses the shared review reducer.
      return {
        ...state,
        projectTabs: state.projectTabs?.map((tab) =>
          tab.id === action.file.id ? receive(tab, action.file) : tab,
        ),
      };
    }
    case "project-file-saved": {
      const saved = (tab: ProjectTab): ProjectTab => ({
        ...tab,
        editorLink: {
          ...tab.editorLink,
          base: action.source,
          revision: action.file.revision,
          savedAt: Date.now(),
          incoming:
            tab.editorLink.incoming?.revision === action.file.revision
              ? undefined
              : tab.editorLink.incoming,
        },
      });
      const tabs = state.projectTabs?.map((tab) =>
        tab.id === action.file.id ? saved(tab) : tab,
      );
      const active = tabs?.find((tab) => tab.id === state.activeProjectTab);
      return {
        ...state,
        projectTabs: tabs,
        ...(active ? { editorLink: active.editorLink } : {}),
      };
    }
  }
}
