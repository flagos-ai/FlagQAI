import { useEffect, useState } from "react";
import { projectsAPI, type DirectoryPage } from "../api/projects";

// One watcher per expanded directory. Collapsing a folder aborts its requests
// and releases its rows. The server returns just a version on unchanged polls.
export function useDirectoryPage(id: string | undefined, folder: string, query: string, busy: boolean) {
  const [limit, setLimit] = useState(100);
  const [page, setPage] = useState<DirectoryPage>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!id || busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let version = "";
    const update = async () => {
      try {
        const data = await projectsAPI.browse(id, folder, query, limit, version, controller.signal);
        if (controller.signal.aborted) return;
        if ("files" in data) {
          version = data.version;
          setPage(data);
        }
        setError("");
      } catch (problem) {
        if (controller.signal.aborted) return;
        setError((problem as Error).message);
      }
      timer = setTimeout(update, document.hidden ? 6000 : query ? 2200 : 900);
    };
    timer = setTimeout(update, query ? 140 : 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, folder, query, limit, busy]);
  return {page, error, more: () => setLimit(n => n + 100), remaining: (page?.total ?? 0) - limit};
}
