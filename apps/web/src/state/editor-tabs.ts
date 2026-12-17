import type {
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
import {
  projectDirty,
  projectNeedsReview,
  type ProjectDraft,
} from "./project-workspace.ts";
import { modelFilename } from "./model-filename.ts";

export type LibraryTab = ProjectDraft & {
  id: string;
  path: string;
  base: string;
  closed?: boolean;
};
export function openTabs(s: WorkspaceState) {
  const tabs = [...(s.projectTabs ?? []), ...(s.libraryTabs ?? [])].filter(
    (t) => !t.closed,
  );
  const order = new Map(s.tabOrder?.map((id, i) => [id, i]));
  return tabs.sort(
    (a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity),
  );
}
function snapshot(s: WorkspaceState): ProjectDraft {
  const { name, language, source, undo, editorLink, pythonRunId } = s;
  return { name, language, source, undo, editorLink, pythonRunId };
}
export function checkpointLibrary(s: WorkspaceState): WorkspaceState {
  if (!s.activeLibraryTab) return s;
  return {
    ...s,
    libraryTabs: s.libraryTabs?.map((t) =>
      t.id === s.activeLibraryTab ? { ...t, ...snapshot(s) } : t,
    ),
  };
}
export function activateLibrary(
  s: WorkspaceState,
  tab: LibraryTab,
): WorkspaceState {
  const { name, language, source, undo, editorLink, pythonRunId } = tab;
  return {
    ...s,
    name,
    language,
    source,
    undo,
    editorLink,
    pythonRunId,
    activeLibraryTab: tab.id,
    activeProjectTab: undefined,
    libraryTabs: s.libraryTabs?.map((t) =>
      t.id === tab.id ? { ...t, closed: false } : t,
    ),
    page: "model",
    error: null,
    execution: null,
  };
}
export function openLibrary(
  s: WorkspaceState,
  next: WorkspaceState,
  action: Extract<WorkspaceAction, { type: "model" }>,
): WorkspaceState {
  const id = JSON.stringify([
    action.tab === "saved" ? "saved" : "example",
    next.language,
    next.name,
  ]);
  const existing = s.libraryTabs?.find((t) => t.id === id);
  const tab: LibraryTab = existing ?? {
    ...snapshot(next),
    id,
    path: modelFilename(next.name, next.language),
    base: next.source,
    undo: [],
    pythonRunId: undefined,
  };
  const libraryTabs = existing
    ? s.libraryTabs
    : [...(s.libraryTabs ?? []), tab];
  return activateLibrary(
    {
      ...next,
      libraryTabs,
      projectScratch:
        s.activeLibraryTab || s.activeProjectTab
          ? s.projectScratch
          : snapshot(s),
    },
    tab,
  );
}
export function updateTabs(
  before: WorkspaceState,
  next: WorkspaceState,
  a: WorkspaceAction,
): WorkspaceState {
  const active = next.activeLibraryTab ?? next.activeProjectTab;
  let preview = next.previewTab;
  const opened =
    (a.type === "model" && a.tab) ||
    (a.type === "project-open-file" && a.preview);
  if (opened && active) {
    const restored = next.libraryTabs?.find((t) => t.id === active);
    const disk = next.projectTabs?.find((t) => t.id === active);
    const pinned =
      (a.type === "model" && a.tab !== "preview") ||
      (restored && restored.source !== restored.base) ||
      (disk && (projectDirty(disk) || projectNeedsReview(disk)));
    const existing = openTabs(before).some((t) => t.id === active);
    if (active === preview && pinned) preview = undefined;
    if (!existing) {
      if (preview && !pinned) {
        const prev = before.projectTabs?.find((t) => t.id === preview);
        const local = before.libraryTabs?.find((t) => t.id === preview);
        if (
          (!local || local.base === local.source) &&
          (!prev || (!projectDirty(prev) && !projectNeedsReview(prev)))
        ) {
          next = {
            ...next,
            libraryTabs: next.libraryTabs?.filter((t) => t.id !== preview),
            projectTabs: next.projectTabs?.filter((t) => t.id !== preview),
          };
        }
      }
      if (!pinned) preview = active;
    }
  }
  if (
    (a.type === "project-pin" && a.id === preview) ||
    (a.type === "project-close-tab" && a.id === preview) ||
    (active === preview &&
      ["edit", "save", "undo", "project-file-saved"].includes(a.type))
  )
    preview = undefined;
  if (a.type === "save" && next.activeLibraryTab)
    next = {
      ...next,
      libraryTabs: next.libraryTabs?.map((t) =>
        t.id === active ? { ...t, base: next.source } : t,
      ),
    };
  if (preview !== next.previewTab) next = { ...next, previewTab: preview };
  if (
    a.type === "project-reorder" ||
    opened ||
    a.type === "project-close-tab" ||
    a.type === "project-open-file"
  ) {
    const ids = openTabs(next).map((t) => t.id);
    if (a.type === "project-reorder") {
      const from = ids.indexOf(a.id),
        to = ids.indexOf(a.target);
      if (from >= 0 && to >= 0) ids.splice(to, 0, ids.splice(from, 1)[0]);
    }
    next = { ...next, tabOrder: ids };
    if (a.type === "project-reorder") {
      const ranks = new Map(ids.map((id, i) => [id, i]));
      next.projectTabs = next.projectTabs
        ?.slice()
        .sort(
          (x, y) =>
            (ranks.get(x.id) ?? Infinity) - (ranks.get(y.id) ?? Infinity),
        );
    }
  }
  return next;
}
