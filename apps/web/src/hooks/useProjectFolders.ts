import { useState } from "react";
import { readFolders } from "../state/workspace-continuity";
export function useProjectFolders(projectId?: string, lazy = false) {
  const key = lazy ? "fq-expanded-folders-v1" : "fq-project-folders-v1";
  const [groups, setGroups] = useState(() => {
    try {
      return readFolders(localStorage, key);
    } catch {
      return {};
    }
  });
  const paths = projectId ? groups[projectId] ?? [] : [];
  const folded = (path: string) => lazy !== paths.includes(path);
  const toggle = (path: string, close: boolean) => {
    const listed = close !== lazy;
    if (!projectId) return;
    setGroups((previous) => {
      const paths = previous[projectId] ?? [];
      if (paths.includes(path) === listed) return previous;
      const next = Object.fromEntries(
        [
          ...Object.entries(previous).filter(([key]) => key !== projectId),
          [
            projectId,
            (listed
              ? [...paths, path]
              : paths.filter((item) => item !== path)
            ).slice(-128),
          ],
        ].slice(-32),
      );
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* Folder controls remain usable without storage. */
      }
      return next;
    });
  };
  return { folded, toggle };
}
