import type {
  WorkspaceState,
  EditorLink,
} from "../contracts/quantum-workspace";
import { openTabs } from "./editor-tabs.ts";
import { modelFilename } from "./model-filename.ts";
export type EditFile = {
  id: string;
  name: string;
  source: string;
  language: "python" | "qasm";
  revision?: string;
  conflict: boolean;
};
export type DraftChange = EditFile & { after: string };
function snapshot(
  id: string,
  name: string,
  doc: { source: string; language?: string; editorLink?: EditorLink },
): EditFile {
  return {
    id,
    name,
    language: doc.language === "python" ? "python" : "qasm",
    source: doc.source,
    revision: doc.editorLink?.revision,
    conflict: !!doc.editorLink?.incoming,
  };
}
export function editFiles(s: WorkspaceState) {
  const id =
    s.activeLibraryTab ??
    s.activeProjectTab ??
    JSON.stringify(["scratch", s.editorLink?.id, s.name, s.language]);
  return [
    snapshot(id, modelFilename(s.name, s.language), s),
    ...openTabs(s)
      .filter((t) => t.id !== id)
      .map((t) =>
        snapshot(
          t.id,
          "project" in t ? t.project.name + "/" + t.path : t.path,
          t,
        ),
      ),
  ];
}
export function matchesFiles(current: EditFile[], expected: EditFile[]) {
  return (
    current[0]?.id === expected[0]?.id &&
    expected.every((file) =>
      current.some(
        (t) =>
          t.id === file.id &&
          t.source === file.source &&
          t.name === file.name &&
          t.language === file.language &&
          !t.conflict &&
          !file.conflict &&
          t.revision === file.revision,
      ),
    )
  );
}
export function applyBatch(
  s: WorkspaceState,
  files: DraftChange[],
): WorkspaceState {
  if (
    !files.length ||
    new Set(files.map((f) => f.id)).size !== files.length ||
    !matchesFiles(editFiles(s), files)
  )
    return {
      ...s,
      error: {
        source: s.source,
        message: "An edited file changed. No drafts were applied.",
      },
    };
  const updates = new Map(
    files.filter((f) => f.source !== f.after).map((f) => [f.id, f.after]),
  );
  function edit<T extends { source: string; undo: string[] }>(
    doc: T,
    id: string,
  ) {
    const source = updates.get(id);
    return source === undefined
      ? doc
      : { ...doc, source, undo: [...doc.undo, doc.source].slice(-40) };
  }
  return {
    ...edit(s, files[0].id),
    error: null,
    previewTab:
      s.previewTab && updates.has(s.previewTab) ? undefined : s.previewTab,
    libraryTabs: s.libraryTabs?.map((t) => edit(t, t.id)),
    projectTabs: s.projectTabs?.map((t) => edit(t, t.id)),
  };
}
