import { useState } from "react";
import { readJSON } from "../state/persistence";

// A drag is transient until release. Keep the durable owner out of pointer moves.
export function useResizePreview(value: number, commit: (size: number) => void) {
  const [preview, setPreview] = useState<number>();
  const update = (next: number, phase?: "preview" | "cancel") => {
    if (phase === "preview") return setPreview(next);
    setPreview(undefined);
    if (phase !== "cancel") commit(next);
  };
  return [preview ?? value, update, preview !== undefined] as const;
}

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
  return useResizePreview(value, (next) => {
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
  });
}
