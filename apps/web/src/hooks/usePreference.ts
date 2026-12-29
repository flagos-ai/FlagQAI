import { useMemo, useState } from "react";

export function usePreference(
  key: string,
  fallback = false,
  project?: string,
  [on, off] = ["true", "false"],
) {
  const name = project ? key + ":" + project : key;
  const initial = useMemo(() => {
    try {
      const saved = localStorage.getItem(name) ?? (project ? localStorage.getItem(key) : null);
      return saved === null ? undefined : saved === on;
    } catch {
      return undefined;
    }
  }, [name, key, project, on]);
  const [values, set] = useState<Record<string, boolean>>({});
  return [
    values[name] ?? initial ?? fallback,
    (next: boolean) => {
      set(previous => ({ ...previous, [name]: next }));
      try {
        localStorage.setItem(name, next ? on : off);
      } catch {
        /* Session only */
      }
    },
    values[name] !== undefined || initial !== undefined,
  ] as const;
}
