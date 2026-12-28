import type {
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
import { editFiles, applyBatch, type DraftChange } from "./edit-batch.ts";
export type Checkpoint = {
  id: number;
  time: number;
  label: string;
  files: DraftChange[];
};
export function validPoints(input: unknown): Checkpoint[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter(
      (p) =>
        Number.isSafeInteger(p?.id) &&
        Number.isFinite(p.time) &&
        typeof p.label === "string" &&
        Array.isArray(p.files) &&
        p.files.length &&
        p.files.every(
          (f: DraftChange) =>
            typeof f?.id === "string" &&
            typeof f.name === "string" &&
            typeof f.source === "string" &&
            typeof f.after === "string" &&
            ["python", "qasm"].includes(f.language),
        ),
    )
    .slice(0, 20);
}
export function captureChanges(
  before: WorkspaceState,
  next: WorkspaceState,
  action: WorkspaceAction,
) {
  if (
    (action.type === "disk-reviewed" && action.move) ||
    ![
      "edit-batch",
      "replace-drafts",
      "file-changed",
      "resolve-file",
      "disk-reviewed",
      "project-file-update",
      "project-open-file",
    ].includes(action.type)
  )
    return next;
  const prior = new Map(editFiles(before).map((f) => [f.id, f.source]));
  const files: DraftChange[] = [];
  for (const file of editFiles(next)) {
    const old = prior.get(file.id);
    if (old !== undefined && old !== file.source)
      files.push({ ...file, source: old, after: file.source });
  }
  if (!files.length) return next;
  const time = Date.now();
  const point: Checkpoint = {
    id: Math.max(time, (before.checkpoints?.[0]?.id ?? 0) + 1),
    time,
    label:
      action.type === "replace-drafts"
        ? "Replace"
        : action.type === "edit-batch"
          ? "AI edit"
          : action.type === "disk-reviewed"
            ? "Disk review"
            : "Linked file update",
    files,
  };
  let size = 0;
  const checkpoints = [point, ...(before.checkpoints ?? [])]
    .slice(0, 20)
    .filter((p, i) => {
      size += p.files.reduce((n, f) => n + f.source.length + f.after.length, 0);
      return !i || size <= 600000;
    });
  return { ...next, checkpoints };
}
export function rollbackBlock(state: WorkspaceState, point: Checkpoint) {
  const current = editFiles(state);
  for (const saved of point.files) {
    const file = current.find((f) => f.id === saved.id);
    if (!file) return "Reopen " + saved.name + " to restore this checkpoint.";
    if (
      file.conflict ||
      file.revision !== saved.revision ||
      file.source !== saved.after ||
      file.language !== saved.language
    )
      return (
        saved.name +
        " has changed since this checkpoint. Your newer work is protected."
      );
  }
  return "";
}
export function rollback(state: WorkspaceState, id: number) {
  const point = state.checkpoints?.find((p) => p.id === id);
  if (!point) return state;
  const message = rollbackBlock(state, point);
  if (message) return { ...state, error: { source: state.source, message } };
  const updates = new Map(point.files.map((f) => [f.id, f.source]));
  const changes = editFiles(state)
    .filter((f, i) => i === 0 || updates.has(f.id))
    .map((f) => ({ ...f, after: updates.get(f.id) ?? f.source }));
  const restored = applyBatch(state, changes);
  if (restored.error) return restored;
  return {
    ...restored,
    checkpoints: state.checkpoints?.filter((p) => p.id !== id),
  };
}
