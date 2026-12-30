import { onWorkspaceSuspend } from "../state/workspace-lifecycle";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  syncRemote,
  type Entry,
  type RemoteProject,
  type RemoteText,
} from "../api/remote-files";

export type Draft = RemoteText & {
  path: string;
  original: string;
  conflict?: boolean;
  unavailable?: boolean;
};
type Layout = {
  tabs: string[];
  path: string;
  folders: string[];
  cursor: Record<string, number>;
  explorerHidden: boolean;
  review: boolean;
};
export function recall(key: string) {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}
export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Private browsing or storage full. */
  }
}
export function layoutFor(key: string): Layout | undefined {
  try {
    const data = JSON.parse(recall(key));
    if (
      [data.tabs, data.folders].every(
        (a) => Array.isArray(a) && a.every((x) => typeof x === "string"),
      ) &&
      typeof data.explorerHidden === "boolean" &&
      typeof data.review === "boolean" &&
      data.cursor &&
      typeof data.cursor === "object"
    )
      return data;
  } catch {
    /* No previous workspace. */
  }
}

export function useRemoteSync(input: {
  project?: RemoteProject;
  files: Draft[];
  folders: Map<string, Entry[]>;
  path: string;
  setFiles: Dispatch<SetStateAction<Draft[]>>;
  setFolders: Dispatch<SetStateAction<Map<string, Entry[]>>>;
  paused: boolean;
  minimized: boolean;
  review: boolean;
  explorerHidden: boolean;
  key: string;
}) {
  const { project, files, folders, path, explorerHidden, review, key } = input;
  const latest = useRef(input);
  latest.current = input;
  const cursor = useRef<Record<string, number>>({});
  const [health, setHealth] = useState<{
    ms?: number;
    failures: number;
    reason?: string;
    stopped?: boolean;
  }>({ failures: 0 });
  const inFlight = useRef<Promise<unknown> | null>(null);
  const refresh = useRef<() => void>(() => {});
  const generations = useRef(new Map<string, string>());
  useEffect(() => {
    if (!project) return;
    const persist = () => {
      const tabs = files.map((f) => f.path).slice(0, 12);
      if (path && !tabs.includes(path)) tabs[11] = path;
      remember(
        key,
        JSON.stringify({
          tabs,
          path,
          folders: [...folders.keys()].filter(Boolean).slice(0, 7),
          cursor: Object.fromEntries(tabs.map((t) => [t, cursor.current[t]])),
          review,
          explorerHidden,
        }),
      );
    };
    persist();
    const stop = onWorkspaceSuspend(persist);
    return () => {
      persist();
      stop();
    };
  }, [
    project,
    key,
    files.map((f) => f.path).join("\0"),
    folders,
    path,
    review,
    explorerHidden,
  ]);
  useEffect(() => {
    generations.current.clear();
    setHealth({ failures: 0 });
    if (!project?.sync) return;
    let disposed = false,
      timer = 0,
      running = false,
      failures = 0,
      stopped = false,
      offset = 0;
    const abort = new AbortController();
    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (!disposed && !stopped) timer = window.setTimeout(tick, ms);
    };
    async function tick() {
      if (disposed || running || stopped) return;
      const snapshot = latest.current;
      if (snapshot.paused || document.hidden || !navigator.onLine) {
        schedule(5000);
        return;
      }
      running = true;
      const started = performance.now();
      const rotate = <T>(items: T[], size: number) =>
        items.length <= size
          ? items
          : items
              .concat(items)
              .slice(offset % items.length, (offset % items.length) + size);
      const watched = rotate(
        snapshot.files.filter((f) => f.path !== snapshot.path),
        5,
      );
      const focus = snapshot.files.find((f) => f.path === snapshot.path);
      if (focus) watched.unshift(focus);
      const dirs = [
        "",
        ...rotate([...snapshot.folders.keys()].filter(Boolean), 4),
      ];
      offset += 1;
      try {
        const batch = syncRemote(
          project!.session,
          Object.fromEntries(
            watched.map((f) => [f.path, f.unavailable ? "" : f.version]),
          ),
          Object.fromEntries(
            dirs.map((d) => [d, generations.current.get(d) || ""]),
          ),
          abort.signal,
        );
        inFlight.current = batch;
        const result = await batch;
        if (disposed || latest.current.paused) return;
        failures = 0;
        setHealth({ ms: Math.round(performance.now() - started), failures });
        if (result.files.length)
          snapshot.setFiles((all) =>
            all.map((f) => {
              const change = result.files.find((x) => x.path === f.path);
              const before = watched.find((x) => x.path === f.path);
              if (!change || !before || before.version !== f.version) return f;
              if ("error" in change)
                return { ...f, unavailable: true, conflict: true };
              if (
                f.source !== f.original &&
                f.source !== change.source &&
                change.version !== f.version
              )
                return { ...f, conflict: true, unavailable: false };
              if (change.version === f.version && f.source !== f.original)
                return { ...f, conflict: false, unavailable: false };
              return { ...change, original: change.source };
            }),
          );
        if (result.folders.length) {
          const updated = new Map(latest.current.folders);
          for (const item of result.folders) {
            if (
              !updated.has(item.path) ||
              snapshot.folders.get(item.path) !== updated.get(item.path)
            )
              continue;
            if ("error" in item) {
              if (item.path) updated.delete(item.path);
              generations.current.delete(item.path);
            } else {
              generations.current.set(item.path, item.version);
              updated.set(item.path, item.entries);
            }
          }
          snapshot.setFolders(updated);
        }
      } catch (e) {
        if (disposed) return;
        const reason = e instanceof Error ? e.message : String(e);
        stopped =
          /session expired|settings changed|project moved|disconnecting|reopen the remote folder/i.test(
            reason,
          );
        setHealth({ failures: ++failures, reason, stopped });
      } finally {
        if (!disposed) inFlight.current = null;
        running = false;
        schedule(
          failures
            ? Math.min(60000, 2000 * 2 ** Math.min(5, failures - 1))
            : latest.current.minimized
              ? 30000
              : 8000,
        );
      }
    }
    const wake = () => schedule(150);
    refresh.current = wake;
    const offline = () =>
      !stopped && setHealth({ failures: 1, reason: "Offline" });
    window.addEventListener("online", wake);
    window.addEventListener("offline", offline);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    schedule(1600);
    return () => {
      inFlight.current = null;
      disposed = true;
      abort.abort();
      clearTimeout(timer);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", offline);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [project]);
  return {
    cursor,
    health,
    refresh,
    waitForSync: () => inFlight.current?.catch(() => {}),
  };
}
