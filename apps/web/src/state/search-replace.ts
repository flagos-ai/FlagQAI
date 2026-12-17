import type { WorkspaceState } from "../contracts/quantum-workspace";
import {
  projectTransition,
  checkpointProject,
  type ProjectFile,
} from "./project-workspace.ts";
import { applyBatch, editFiles } from "./edit-batch.ts";
import { captureChanges } from "./checkpoints.ts";
export type Replacement = {
  id: string;
  source: string;
  after: string;
  file?: ProjectFile;
};
export function replaceDrafts(state: WorkspaceState, changes: Replacement[]) {
  const fail = (message: string) => ({
    ...state,
    error: { source: state.source, message },
  });
  const active = state.activeProjectTab ?? state.activeLibraryTab;
  let work = checkpointProject(state);
  for (const { file } of changes) {
    if (!file) continue;
    const project = state.project;
    if (!project || project.id !== file.project.id)
      return fail("Project changed. Search again.");
    work = projectTransition(work, {
      type: "project-open-file",
      project,
      file,
    })!;
    if (work.activeProjectTab !== file.id)
      return fail("Too many tabs. Close some tabs and search again.");
  }
  if (
    work.activeProjectTab !== state.activeProjectTab ||
    work.activeLibraryTab !== state.activeLibraryTab
  )
    work = projectTransition(work, { type: "project-tab", id: active })!;
  const files = editFiles(work);
  const targets = new Map(changes.map((c) => [c.id, c]));
  if (
    !changes.length ||
    changes.some(
      (c) =>
        !files.some(
          (f) => f.id === c.id && f.source === c.source && !f.conflict,
        ),
    )
  )
    return fail("Search results changed. Refresh before replacing.");
  const batch = files
    .filter((f, i) => !i || targets.has(f.id))
    .map((f) => ({ ...f, after: targets.get(f.id)?.after ?? f.source }));
  const next = applyBatch(work, batch);
  if (next.error) return fail(next.error.message);
  return captureChanges(work, checkpointProject(next), {
    type: "replace-drafts",
    changes,
  });
}
