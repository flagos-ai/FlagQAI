import { useState, useEffect, useRef } from "react";
import type {
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
export type Revision = { revision: string; stamp: number; source: string };
export type DiskFile = {
  id: string;
  path: string;
  revision: string;
  base: string;
  generation: number;
  before?: string;
  after?: string;
  versions?: Revision[];
};
type Decision =
  | { decision: "accept" | "reject" }
  | { source: string }
  | { restore: string };
export const pending = (f: DiskFile) => f.base !== f.revision;
export function useDiskReviews(
  state: WorkspaceState,
  dispatch: React.Dispatch<WorkspaceAction>,
) {
  const [open, setOpen] = useState(false),
    [chosen, choose] = useState(""),
    [files, setFiles] = useState<DiskFile[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [tick, refresh] = useState(0),
    [notice, setNotice] = useState("");
  const project = state.project?.id,
    model =
      state.editorLink && !state.editorLink.project
        ? state.editorLink.id
        : undefined;
  const changes = files.filter(pending);
  const current = files.find((f) => f.id === chosen) ?? changes[0] ?? files[0];
  const detail = open ? current?.id : undefined;
  const lock = useRef(false);
  useEffect(() => {
    setFiles([]);
    choose("");
    setError("");
    setNotice("");
  }, [project, model]);
  useEffect(() => {
    if (!project && !model) return;
    const params = new URLSearchParams();
    if (project) params.set("project", project);
    if (model) params.set("model", model);
    if (detail) params.set("detail", detail);
    const abort = new AbortController();
    let timer: number;
    async function load() {
      try {
        const result = await fetch("/api/reviews?" + params, {
          signal: abort.signal,
        });
        const rows = await result.json();
        if (!result.ok) throw Error(rows.error);
        if (!abort.signal.aborted && !lock.current) setFiles(rows);
      } catch (e) {
        if (!abort.signal.aborted)
          setError(e instanceof Error ? e.message : "Review unavailable");
      }
      if (!abort.signal.aborted)
        timer = window.setTimeout(load, open ? 1100 : 2400);
    }
    void load();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [project, model, detail, open, tick]);
  async function apply(targets: DiskFile[], decision: Decision) {
    if (!targets.length || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          targets.map(({ id, base, revision, generation }) => ({
            id,
            base,
            revision,
            generation,
            ...decision,
          })),
        ),
      });
      const body = await result.json();
      if (!result.ok) throw Error(body.error);
      dispatch({
        type: "disk-reviewed",
        time: Date.now(),
        files: body.map(
          (f: { id: string; source: string; revision: string }, i: number) => ({
            id: f.id,
            source: f.source,
            revision: f.revision,
            expected: targets[i].revision,
          }),
        ),
      });
      setNotice(
        "restore" in decision
          ? "Version restored on disk."
          : "Reviewed " +
              targets.length +
              (targets.length === 1 ? " file." : " files.") +
              " Unsaved drafts retained.",
      );
      setFiles((prev) =>
        prev.map((f) => {
          const next = body.find((x: { id: string }) => x.id === f.id);
          if (!next) return f;
          return {
            ...f,
            revision: next.revision,
            base: next.revision,
            before: next.source,
            after: next.source,
            versions: undefined,
            generation: f.generation + 1,
          };
        }),
      );
      choose(targets[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check files before retrying.");
    } finally {
      lock.current = false;
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  return {
    files,
    changes,
    current,
    open,
    busy,
    error,
    notice,
    apply,
    available: !!(project || model),
    select: (id: string) => {
      choose(id);
      setNotice("");
    },
    show: (id = "") => {
      choose(id);
      setOpen(true);
      setNotice("");
      setError("");
    },
    close: () => {
      if (!lock.current) setOpen(false);
    },
  };
}
export type DiskReviews = ReturnType<typeof useDiskReviews>;
