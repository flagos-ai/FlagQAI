import { useEffect, useState } from "react";
import { projectsAPI, type DirectoryPage } from "../api/projects";

// One watcher per expanded directory. Collapsing a folder aborts its requests
// and releases its rows. The server returns just a version on unchanged polls.
export function useDirectoryPage(id: string | undefined, folder: string, query: string, busy: boolean, reveal: string) {
  const [{offset, limit}, windowRows] = useState({offset: 0, limit: 100});
  const [page, setPage] = useState<DirectoryPage>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!id || busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let version = "";
    const update = async () => {
      try {
        const data = await projectsAPI.browse(id, folder, query, limit, version, controller.signal, offset, reveal);
        if (controller.signal.aborted) return;
        if ("files" in data) {
          version = data.version;
          setPage(data);
          if (data.offset !== undefined && data.offset !== offset)
            windowRows({offset: data.offset, limit});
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
  }, [id, folder, query, limit, offset, busy, reveal]);
  const remaining = Math.max(0, (page?.total ?? 0) - offset - limit);
  return {
    page, error, remaining, offset,
    previous: () => windowRows({offset: Math.max(0, offset - 500), limit: 500}),
    more: () => windowRows(limit < 500
      ? {offset, limit: limit + 100}
      : {offset: offset + limit, limit}),
  };
}
