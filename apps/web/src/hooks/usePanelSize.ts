import { useState } from "react";
import { readJSON } from "../state/persistence";

export function usePanelSize(
  key: string,
  initial: number,
  min: number,
  max: number,
  project?: string,
) {
  const name = project ? key + ":" + project : key;
  const [sizes, setSizes] = useState(() => {
    try {
      return readJSON<Record<string, number>>(localStorage, "fq-pane-layout-v1", {}) ?? {};
    } catch {
      return {};
    }
  });
  const stored = sizes[name] ?? sizes[key];
  const value = Number.isFinite(stored) ? Math.min(max, Math.max(min, stored)) : initial;
  const update = (next: number) => {
    const v = Math.max(min, Math.min(max, next));
    setSizes(previous => ({ ...previous, [name]: v }));
    try {
      const saved = readJSON<Record<string, number>>(
        localStorage,
        "fq-pane-layout-v1",
        {},
      );
      localStorage.setItem(
        "fq-pane-layout-v1",
        JSON.stringify({ ...saved, [name]: v }),
      );
    } catch {}
  };
  return [value, update] as const;
}
