import { useState } from "react";
export function usePreference(key: string, fallback = false) {
  const [value, set] = useState(() => {
    try {
      return (localStorage.getItem(key) ?? String(fallback)) === "true";
    } catch {
      return fallback;
    }
  });
  return [
    value,
    (next: boolean) => {
      set(next);
      try {
        localStorage.setItem(key, String(next));
      } catch {
        /* Session only */
      }
    },
  ] as const;
}
