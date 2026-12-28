import { useEffect, useMemo, useRef, useState } from "react";
import { projectsAPI } from "../api/projects";
import type { WorkspaceState } from "../contracts/quantum-workspace";
import { editFiles } from "../state/edit-batch";
import { manifest, projectIndex, type SourceDoc } from "../state/project-index";

export function useProjectIndex(state: WorkspaceState) {
  const project = state.project;
  const drafts = editFiles(state);
  const key = project?.truncated ? project.id + ":open" : manifest(project);
  const currentProject = project?.id;
  const [epoch, refresh] = useState(0);
  const cache = useRef(new Map<string, { revision: string; doc: SourceDoc }>());
  const [disk, setDisk] = useState<{
    key: string;
    docs: SourceDoc[];
    missing: number;
  }>();
  const open =
    state.projectTabs
      ?.filter((t) => !t.closed && t.project.id === currentProject)
      .map((t) => t.path) ?? [];
  const token = JSON.stringify([key, open, epoch]);
  useEffect(() => {
    if (!project) {
      cache.current.clear();
      setDisk(undefined);
      return;
    }
    const c = new AbortController();
    // Large folders have a separate path index. Avoid fetching or parsing
    // arbitrary entries from the bounded execution manifest.
    const paths = (project.truncated ? [] : project.files ?? []).filter(
      (f) => f.kind === "source" && !open.includes(f.path),
    );
    async function load() {
      if (!project) return;
      const next = new Map<string, { revision: string; doc: SourceDoc }>();
      const docs: SourceDoc[] = [];
      let missing = 0;
      for (let i = 0; i < paths.length && !c.signal.aborted; i += 4) {
        const part = await Promise.all(
          paths.slice(i, i + 4).map(async (f) => {
            // Large files are text documents, outside the execution index.
            if (f.size && f.size > 32768) return;
            const revision = f.revision ?? project.snapshot_hash ?? "";
            const previous = cache.current.get(f.path);
            if (
              revision &&
              previous?.revision === revision &&
              previous.doc.projectId === project.id
            )
              return previous;
            try {
              const file = await projectsAPI.read(project.id, f.path, c.signal);
              if (file.project.id !== project.id || file.path !== f.path)
                return;
              return {
                revision,
                doc: {
                  id: file.id,
                  name: f.path,
                  source: file.source,
                  file,
                  projectId: project.id,
                  python: /\.py$/i.test(f.path),
                },
              };
            } catch {
              return;
            }
          }),
        );
        for (const entry of part)
          if (entry) {
            next.set(entry.doc.name, entry);
            docs.push(entry.doc);
          } else missing++;
      }
      if (!c.signal.aborted) {
        cache.current = next;
        setDisk({ key: token, docs, missing });
      }
    }
    void load();
    return () => c.abort();
  }, [token]);
  const prior = useRef<SourceDoc[]>([]);
  const local = useMemo(
    () =>
      drafts.map((f) => {
        const tab = state.projectTabs?.find((t) => t.id === f.id);
        return (
          prior.current.find(
            (doc) =>
              doc.id === f.id &&
              doc.source === f.source &&
              doc.name === f.name &&
              doc.path === tab?.path &&
              doc.python === (f.language === "python"),
          ) ?? {
            id: f.id,
            name: f.name,
            path: tab?.path,
            workspacePath: tab
              ? [tab.project.path === "." ? "" : tab.project.path, tab.path]
                  .filter(Boolean)
                  .join("/")
              : undefined,
            source: f.source,
            python: f.language === "python",
            projectId: tab?.project.id,
          }
        );
      }),
    [
      state.source,
      state.language,
      state.name,
      state.activeProjectTab,
      state.activeLibraryTab,
      state.projectTabs,
      state.libraryTabs,
      state.editorLink?.id,
    ],
  );
  useEffect(() => {
    prior.current = local;
  }, [local]);
  const loaded = disk?.key === token ? disk : undefined;
  const index = useMemo(
    () => projectIndex([...local, ...(loaded?.docs ?? [])]),
    [local, loaded],
  );
  return {
    index,
    activeId: drafts[0].id,
    missing: loaded?.missing ?? 0,
    loading: !!project && !loaded,
    refresh: () => {
      cache.current.clear();
      refresh((n) => n + 1);
    },
  };
}
export type SourceIndex = ReturnType<typeof useProjectIndex>;
