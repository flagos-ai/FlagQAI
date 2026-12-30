import { onWorkspaceSuspend } from "../state/workspace-lifecycle";
import { createContext, useEffect, useRef, useState } from "react";
import { projectsAPI } from "../api/projects";
import { documentLanguage } from "../state/document-language";
import type { ProjectFile } from "../state/project-workspace";

type Tab = {
  file: ProjectFile;
  source: string;
  incoming?: ProjectFile;
  error?: string;
  saveError?: string;
  saving?: boolean;
  closed?: boolean;
  restored?: "clean" | "draft";
};
export function documentDirty(tab: Tab) {
  return tab.restored === "draft" || tab.source !== tab.file.source;
}
type Session = {
  tabs: Tab[];
  active?: string;
  side?: string;
  left?: boolean;
  ratio?: number;
  order?: string[];
  recent?: string;
};
function restore(id: string): Session {
  try {
    const saved = JSON.parse(
      localStorage.getItem("fq-text-" + id) ??
        sessionStorage.getItem("fq-text-" + id) ??
        "null",
    );
    if (
      saved &&
      (!saved.order ||
        (Array.isArray(saved.order) &&
          saved.order.every((key: unknown) => typeof key === "string"))) &&
      Array.isArray(saved.tabs) &&
      saved.tabs.every(
        (t: Tab) =>
          t?.file?.project?.id === id &&
          typeof t.source === "string" &&
          typeof t.file.source === "string" &&
          typeof t.file.path === "string" &&
          documentLanguage(t.file.path),
      )
    )
      return saved;
  } catch {}
  return { tabs: [] };
}
export function useDocuments(id = "", autoSave = false) {
  const [sessions, set] = useState<Record<string, Session>>(() => ({
    [id]: restore(id),
  }));
  const session = sessions[id];
  const [storageError, storage] = useState(false);
  const current = useRef(id);
  current.current = id;
  // Inactive clean documents can be reloaded by revision. Never evict drafts or conflicts.
  const lastProject = useRef(id);
  useEffect(() => {
    const previous = lastProject.current;
    lastProject.current = id;
    if (!previous || previous === id) return;
    set((all) => {
      const prior = all[previous];
      if (!prior) return all;
      const tabs = prior.tabs.map((tab): Tab =>
        documentDirty(tab) || tab.incoming || tab.saving || tab.error || tab.saveError
          ? tab
          : { ...tab, file: { ...tab.file, source: "" }, source: "", restored: "clean" },
      );
      return { ...all, [previous]: { ...prior, tabs } };
    });
  }, [id]);
  useEffect(() => {
    if (!session) {
      const saved = restore(id);
      set((s) => (s[id] ? s : { ...s, [id]: saved }));
      return;
    }
  }, [session, id]);
  // Cache only unsaved text. The disk revision, not a second copy of every
  // file, is enough to detect conflicts when a session is restored.
  const pending = useRef<Session | undefined>(undefined);
  const versions = useRef(new Map<string, string | null>());
  const saveTimer = useRef<number | undefined>(undefined);
  const flushSession = useRef<() => void>(() => {});
  useEffect(() => {
    if (!id) return;
    const key = "fq-text-" + id;
    try {
      if (!versions.current.has(id))
        versions.current.set(id, localStorage.getItem(key));
    } catch {
      storage(true);
    }
    function flush() {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
      const value = pending.current;
      if (!value) return;
      try {
        const encoded = JSON.stringify({
          ...value,
          tabs: value.tabs.map((t) => {
            const dirty = documentDirty(t);
            return {
              file: { ...t.file, source: "" },
              source: dirty ? t.source : "",
              closed: t.closed,
              restored: dirty ? "draft" : "clean",
            };
          }),
        });
        const previous = localStorage.getItem(key);
        if (previous !== versions.current.get(id) && previous !== encoded) {
          storage(true);
          return;
        }
        localStorage.setItem(key, encoded);
        versions.current.set(id, encoded);
        pending.current = undefined;
        storage(false);
      } catch {
        storage(true);
      }
    }
    flushSession.current = flush;
    const stop = onWorkspaceSuspend(flush);
    return () => {
      stop();
      flush();
    };
  }, [id]);
  useEffect(() => {
    pending.current = session;
    if (!session || !id) return;
    // Continuous typing must not postpone crash recovery indefinitely.
    if (saveTimer.current === undefined)
      saveTimer.current = window.setTimeout(() => flushSession.current(), 200);
  }, [session, id]);
  const hasDraft = session?.tabs.some(documentDirty);
  useEffect(() => {
    if (!id || !hasDraft) return;
    const protectDraft = (event: BeforeUnloadEvent) => {
      // The window may close before the scheduled write detects quota or a
      // conflicting backup. Prompt only if the final write actually failed.
      flushSession.current();
      if (!pending.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, [id, hasDraft]);
  function update(fn: (s: Session) => Session) {
    set((all) => ({ ...all, [id]: fn(all[id] ?? { tabs: [] }) }));
  }
  function patch(path: string, fn: (t: Tab) => Tab) {
    update((s) => ({
      ...s,
      tabs: s.tabs.map((t) => (t.file.path === path ? fn(t) : t)),
    }));
  }
  function activate(path?: string) {
    update((s) =>
      s.active === path
        ? s
        : { ...s, active: path, side: path === s.side ? undefined : s.side },
    );
  }
  function close(path: string, deleted = false) {
    update((s) => {
      const tabs = s.tabs.flatMap((t) =>
        t.file.path !== path
          ? [t]
          : documentDirty(t)
            ? [{ ...t, closed: true }]
            : [],
      );
      return {
        ...s,
        tabs,
        recent: deleted ? undefined : path,
        side: s.side === path ? undefined : s.side,
        active:
          s.active === path
            ? tabs.filter((t) => !t.closed && t.file.path !== s.side).at(-1)
                ?.file.path
            : s.active,
      };
    });
  }
  const tabs = session?.tabs ?? [];
  const [selection, select] = useState<{
    id: string;
    start: number;
    length: number;
  }>();
  type Edit = { file?: ProjectFile; source: string; after: string; id: string };
  function canReplace(edits: Edit[]) {
    const extra = edits.filter((e) => !tabs.some((t) => t.file.id === e.id));
    return (
      tabs.length + extra.length <= 32 &&
      edits.every((e) => {
        const tab = tabs.find((t) => t.file.id === e.id);
        return (
          e.file?.project.id === id &&
          (!tab ||
            (!tab.error &&
              !tab.incoming &&
              !tab.saving &&
              tab.file.revision === e.file.revision &&
              (tab.restored === "clean" || tab.source === e.source)))
        );
      })
    );
  }
  function replaceDocuments(edits: Edit[]) {
    if (!edits.length) return;
    for (const e of edits) queued.current.delete(e.id);
    update((s) => {
      const next = s.tabs.slice();
      for (const e of edits) {
        const index = next.findIndex((t) => t.file.id === e.id);
        const replacement = { file: e.file!, source: e.after };
        if (index < 0) next.push(replacement);
        else next[index] = replacement;
      }
      return { ...s, tabs: next };
    });
  }
  const active = tabs.find((t) => t.file.path === session?.active && !t.closed);
  function relocated(path: string, file?: ProjectFile) {
    if (!file) return close(path, true);
    update((s) => {
      const previous = s.tabs.find((t) => t.file.path === path);
      if (!previous) return s;
      return {
        ...s,
        active: s.active === path ? file.path : s.active,
        side: s.side === path ? file.path : s.side,
        order: s.order?.map((key) =>
          key === previous.file.id ? file.id : key,
        ),
        tabs: s.tabs.map((t) =>
          t === previous
            ? {
                ...t,
                file,
                source: documentDirty(t) ? t.source : file.source,
                restored: undefined,
              }
            : t,
        ),
      };
    });
  }
  function receive(t: Tab, file: ProjectFile): Tab {
    if (t.saving) return t;
    if (t.file.revision === file.revision)
      return {
        ...t,
        file,
        source: t.restored === "clean" ? file.source : t.source,
        restored: undefined,
        error: undefined,
        incoming: undefined,
      };
    if (documentDirty(t) && file.source !== t.source) {
      return { ...t, incoming: file, error: undefined };
    }
    return {
      ...t,
      file,
      source: file.source,
      restored: undefined,
      incoming: undefined,
      error: undefined,
    };
  }
  async function open(path: string, loaded?: ProjectFile) {
    const existing = tabs.find((t) => t.file.path === path);
    if (!existing && tabs.length >= 32)
      throw Error("Close a document before opening more files.");
    const file = loaded ?? (await projectsAPI.document(id, path));
    if (current.current !== id) throw Error("Project changed.");
    update((s) => ({
      ...s,
      active: path,
      recent: s.recent === path ? undefined : s.recent,
      side: s.side === path ? undefined : s.side,
      tabs: s.tabs.some((t) => t.file.path === path)
        ? s.tabs.map((t) =>
            t.file.path === path ? { ...receive(t, file), closed: false } : t,
          )
        : [...s.tabs, { file, source: file.source }],
    }));
  }
  const side = tabs.find((t) => t.file.path === session?.side && !t.closed);
  function useDisk(tab?: Tab) {
    const active = tab;
    const path = active?.file.path;
    useEffect(() => {
      if (!path || active?.saving) return;
      const c = new AbortController();
      let timer: number;
      async function poll(name: string) {
        try {
          const known =
            active?.incoming?.revision ??
            (active?.restored ? "" : active?.file.revision);
          const file = await projectsAPI.pollDocument(
            id,
            name,
            known ?? "",
            c.signal,
          );
          if (c.signal.aborted) return;
          if ("source" in file) {
            queued.current.delete(file.id);
            patch(name, (t) => receive(t, file));
          } else if (active?.error)
            patch(name, (t) => ({ ...t, error: undefined }));
        } catch (e) {
          if (!c.signal.aborted)
            patch(name, (t) => ({ ...t, error: (e as Error).message }));
        }
        if (!c.signal.aborted)
          timer = window.setTimeout(
            () => poll(name),
            document.hidden ? 6000 : 1500,
          );
      }
      void poll(path);
      return () => {
        c.abort();
        window.clearTimeout(timer);
      };
    }, [
      id,
      path,
      active?.saving,
      active?.file.revision,
      active?.restored,
      active?.incoming?.revision,
      !!active?.error,
    ]);
  }
  useDisk(active);
  useDisk(side);
  const writing = useRef(new Set<string>());
  async function save(tab = active) {
    const active = tab;
    const path = tab?.file.path;
    if (
      !active ||
      !path ||
      active.incoming ||
      active.restored === "clean" ||
      writing.current.has(active.file.id) ||
      active.saving ||
      !documentDirty(active)
    )
      return;
    writing.current.add(active.file.id);
    patch(path, (t) => ({ ...t, saving: true, saveError: undefined }));
    try {
      const file = await projectsAPI.saveDocument(
        id,
        path,
        active.source,
        active.file.revision,
      );
      patch(path, (t) => ({
        ...t,
        file,
        saving: false,
        restored: undefined,
        incoming: undefined,
      }));
      return true;
    } catch (e) {
      patch(path, (t) => ({
        ...t,
        saving: false,
        saveError: (e as Error).message,
      }));
    } finally {
      writing.current.delete(active.file.id);
    }
  }
  const queued = useRef(new Set<string>());
  useEffect(() => {
    if (!autoSave) queued.current.clear();
    if (!autoSave || !queued.current.size) return;
    const timer = setTimeout(() => {
      for (const tab of tabs) {
        if (tab.saving || !queued.current.delete(tab.file.id)) continue;
        if (
          !tab.closed &&
          !tab.error &&
          !tab.saveError &&
          !tab.restored &&
          !tab.incoming
        )
          void save(tab);
      }
    }, 1200);
    return () => clearTimeout(timer);
  }, [session, autoSave]);
  useEffect(() => {
    queued.current.clear();
  }, [id]);
  async function saveAll() {
    for (const tab of tabs) {
      if (tab.closed || !documentDirty(tab)) continue;
      const path = tab.file.path;
      if (tab.incoming || !(await save(tab))) {
        if (current.current === id) activate(path);
        throw Error("Review " + path + " before saving.");
      }
    }
  }
  function resolve(useDisk: boolean, path = active?.file.path) {
    if (path)
      patch(path, (t) =>
        t.incoming
          ? {
              ...t,
              file: t.incoming,
              restored: undefined,
              source: useDisk ? t.incoming.source : t.source,
              incoming: undefined,
              saveError: undefined,
              error: undefined,
            }
          : t,
      );
  }
  return {
    active,
    all: session?.tabs,
    selection,
    select,
    canReplace,
    replaceDocuments,
    side,
    ratio:
      typeof session?.ratio === "number"
        ? Math.max(0.2, Math.min(0.8, session.ratio))
        : 0.5,
    resize: (ratio: number) =>
      update((s) => ({ ...s, ratio: Math.min(0.8, Math.max(0.2, ratio)) })),
    left: session?.left,
    order: session?.order,
    recent: session?.recent,
    saveAll,
    relocated,
    dirty: tabs.some((t) => !t.closed && documentDirty(t)),
    retained: tabs.filter((t) => t.closed),
    reopen: async (path: string) => {
      try {
        await open(path);
      } catch (e) {
        update((s) => ({
          ...s,
          active: path,
          recent: undefined,
          tabs: s.tabs.map((t) =>
            t.file.path === path
              ? { ...t, closed: false, error: (e as Error).message }
              : t,
          ),
        }));
      }
    },
    reorder: (order: string[]) => update((s) => ({ ...s, order })),
    split: (path?: string, left = false, main?: string) =>
      update((s) => ({ ...s, side: path, left, active: main })),
    has: (name: string) => tabs.some((t) => t.file.path === name),
    tabs: tabs.filter((t) => !t.closed),
    storageError,
    activate,
    close,
    open,
    save,
    resolve,
    change: (source: string, path = active?.file.path) => {
      const tab = tabs.find((t) => t.file.path === path);
      if (autoSave && tab) queued.current.add(tab.file.id);
      if (path) patch(path, (t) => ({ ...t, source, saveError: undefined }));
    },
  };
}
export type Documents = ReturnType<typeof useDocuments>;
export const DocumentContext = createContext<Documents | null>(null);
