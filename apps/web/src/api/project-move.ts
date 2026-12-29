import { projectsAPI, type FileOperation } from "./projects.ts";
import { sourceControlRequest } from "./source-control.ts";
import type { MovePlan } from "../state/python-move";
import type { ProjectFile } from "../state/project-workspace";

type Saved = ProjectFile & { expected: string };
export async function applyMove({ id, hash, edits, actions }: MovePlan) {
  const save = (hash: string, files: {path:string; revision:string; source:string}[]) =>
    sourceControlRequest<{ files: Saved[] }>(id, "save-drafts", { hash, files });
  const { files } = await save(hash, edits.map(e => ({
    path: e.path, revision: e.revision, source: e.after,
  })));
  const moved: ProjectFile[] = [];
  const reverse: FileOperation[] = [];
  try {
    for (const op of actions) {
      const revision = files.find(f => f.path === op.path)?.revision ?? op.expected_revision;
      const { file } = await projectsAPI.changeFile(id, { ...op, expected_revision: revision });
      if (!file) throw Error("Missing moved file. Check both locations.");
      moved.push(file);
      reverse.unshift({ action: "move", path: file.path, target: op.path, expected_revision: file.revision });
    }
    const tree = await projectsAPI.tree(id);
    if (!tree.snapshot_hash) throw Error("Cannot verify project.");
    const undo: MovePlan = {
      id, hash: tree.snapshot_hash, actions: reverse,
      edits: edits.map(e => ({
        path: actions.find(a => a.path === e.path)?.target ?? e.path,
        revision: files.find(f => f.path === e.path)!.revision,
        before: e.after, after: e.before,
      })),
    };
    return { files, moved, tree, undo };
  } catch (error) {
    // Compensate only confirmed writes, using their revisions even if the
    // project has since changed. Never restore an entire project snapshot.
    let restored: Saved[];
    try {
      for (const op of reverse) await projectsAPI.changeFile(id, op);
      const tree = await projectsAPI.tree(id);
      restored = (await save(tree.snapshot_hash!, files.map(f => ({
        path: f.path, revision: f.revision, source: edits.find(e => e.path === f.path)!.before,
      })))).files;
    } catch {
      throw Error("Could not roll back the move. Review project files before continuing.");
    }
    const failure = error instanceof Error ? error : Error("Move failed.");
    (failure as Error & { restored?: Saved[] }).restored = restored;
    throw failure;
  }
}
