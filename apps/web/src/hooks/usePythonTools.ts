import { useLayoutEffect, useEffect, useRef, useState } from "react";
import type { Diagnostic } from "../contracts/quantum-workspace";
export function usePythonTools(
  enabled: boolean,
  source: string,
  identity: string,
  apply: (after: string) => void,
) {
  const [diagnostics, setDiagnostics] = useState<{
    source: string;
    issues: Diagnostic[];
  }>();
  const [status, setStatus] = useState("");
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const current = useRef({ source, apply });
  useLayoutEffect(() => {
    current.current = { source, apply };
  });
  useEffect(() => {
    if (!enabled) return;
    const w = new Worker("/assets/ruff.worker.mjs", { type: "module" });
    worker.current = w;
    w.onerror = () => {
      setStatus("Ruff unavailable");
      worker.current = null;
    };
    w.onmessage = ({ data }) => {
      if (sequence.current !== data.id || worker.current !== w) return;
      if (data.error) {
        setStatus(data.error);
        return;
      }
      if (data.format) {
        if (data.after !== current.current.source)
          current.current.apply(data.after);
        else setStatus("Already formatted");
      } else
        setDiagnostics({ source: current.current.source, issues: data.issues });
    };
    return () => {
      w.terminate();
      worker.current = null;
    };
  }, [enabled]);
  useLayoutEffect(() => {
    const id = ++sequence.current;
    setStatus("");
    if (!enabled || !source) return;
    const t = setTimeout(
      () => worker.current?.postMessage({ source, id }),
      300,
    );
    return () => clearTimeout(t);
  }, [enabled, source, identity]);
  function format() {
    if (!worker.current) return setStatus("Ruff unavailable");
    setStatus("Formatting…");
    worker.current.postMessage({ source, format: true, id: sequence.current });
  }
  return {
    issues:
      enabled && diagnostics?.source === source
        ? diagnostics.issues
        : undefined,
    status,
    format,
  };
}
