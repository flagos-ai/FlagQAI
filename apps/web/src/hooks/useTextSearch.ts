import { DocumentContext } from "./useDocuments";
import type { ProjectInfo } from "../state/project-workspace";
import { useContext, useEffect, useState, useRef, useMemo } from "react";
import type { Group, Options } from "../state/text-search";
import type { SourceIndex } from "./useProjectIndex";
type Result = {
  groups: Group[];
  done: boolean;
  error?: string;
  missing: number;
  limited?: boolean;
};
const empty: Result = { groups: [], done: true, missing: 0 };
export function useTextSearch(
  options: Options,
  index: SourceIndex,
  tree: ProjectInfo | undefined,
  cn: boolean,
) {
  const [result, set] = useState(empty);
  const [epoch, restart] = useState(0);
  const worker = useRef<Worker | undefined>(undefined);
  const [stopped, stop] = useState(false);
  const documents = useContext(DocumentContext)!;
  const project = tree?.id;
  const extra = tree?.truncated
    ? undefined
    : [
        ...(tree?.documents ?? []),
        ...(tree?.files ?? []).filter(
          (f) => f.kind === "source" && f.size > 32768,
        ),
      ];
  const manifest = JSON.stringify(extra);
  const text = useMemo(
    () =>
      (documents.all ?? [])
        .filter((t) => t.restored !== "clean")
        .map((t) => ({
          id: t.file.id,
          path: t.file.path,
          name: t.file.path,
          python: false,
          source: t.source,
          file: t.file,
          document: true,
          projectId: t.file.project.id,
        })),
    [documents.all],
  );
  const drafts = new Set(text.map((d) => d.id));
  const docs = [...index.index.docs.filter((d) => !drafts.has(d.id)), ...text];
  // Ignore unrelated workspace updates that rebuild the same document list.
  const previous = useRef(docs);
  if (
    previous.current.length !== docs.length ||
    docs.some((d, i) => previous.current[i] !== d)
  )
    previous.current = docs;
  const stable = previous.current;
  useEffect(() => {
    if (stopped) {
      set(empty);
      return;
    }
    if (!options.query) {
      set(empty);
      return;
    }
    set({ ...empty, done: false });
    if (index.loading) return;
    let timeout: number;
    function finish() {
      window.clearTimeout(timeout);
      worker.current?.terminate();
      worker.current = undefined;
    }
    function fail(error: string) {
      finish();
      set({ ...empty, error });
    }
    function watchdog() {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(
        () =>
          fail(
            cn ? "搜索超时，请缩小范围" : "Search timed out. Narrow the query.",
          ),
        10000,
      );
    }
    const timer = window.setTimeout(() => {
      const w = new Worker("/assets/search.worker.mjs", { type: "module" });
      worker.current = w;
      watchdog();
      w.onerror = (e) => fail(e.message || "Search worker unavailable");
      w.onmessage = ({ data }: MessageEvent<Partial<Result>>) => {
        if (worker.current !== w) return;
        if (data.error) return fail(data.error);
        if (data.done) finish();
        else watchdog();
        set((prev) => ({
          ...prev,
          ...data,
          groups: data.groups?.length
            ? prev.groups.concat(data.groups)
            : prev.groups,
        }));
      };
      w.postMessage({
        options,
        docs: stable,
        project,
        extra: extra?.map((f) => f.path),
        missing: Math.max(
          0,
          index.missing -
            (tree?.files?.filter((f) => f.kind === "source" && f.size > 32768)
              .length ?? 0),
        ),
      });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      finish();
    };
  }, [
    options,
    stable,
    index.loading,
    index.missing,
    epoch,
    project,
    manifest,
    cn,
    stopped,
  ]);
  return {
    result,
    stopped,
    refresh: () => {
      stop(false);
      restart((n) => n + 1);
    },
    cancel: () => stop(true),
  };
}
