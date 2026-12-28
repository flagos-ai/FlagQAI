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
      return saved === null ? fallback : saved === on;
    } catch {
      return fallback;
    }
  }, [name, key, project, fallback, on]);
  const [values, set] = useState<Record<string, boolean>>({});
  return [
    values[name] ?? initial,
    (next: boolean) => {
      set(previous => ({ ...previous, [name]: next }));
      try {
        localStorage.setItem(name, next ? on : off);
      } catch {
        /* Session only */
      }
    },
  ] as const;
}
