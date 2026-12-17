import {
  prepareReport,
  reportDocument,
  type Report,
} from "../state/study-report";
import { useEffect, useRef, useState } from "react";
import { pythonAPI } from "../api/python-runs";
import type { Study } from "../state/research";
import { prepareStudy } from "../state/study-export";
import { formats, exportFile, type Format } from "../state/study-files";

export function StudyExport({ study }: { study: Study }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (e: PointerEvent) => {
      const el = menu.current;
      if (
        el?.open &&
        !busy &&
        e.target instanceof Node &&
        !el.contains(e.target)
      )
        el.open = false;
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [busy]);
  async function save(format: Format) {
    setBusy(true);
    setError("");
    try {
      const bundle = await prepareStudy(study, (id) => pythonAPI.read(id));
      await downloadStudy(bundle, format);
      if (menu.current) menu.current.open = false;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="study-export"
      ref={menu}
      onBlur={(e) => {
        if (
          !busy &&
          e.relatedTarget &&
          !e.currentTarget.contains(e.relatedTarget)
        )
          e.currentTarget.open = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.currentTarget.open = false;
        }
      }}
    >
      <summary>{busy ? "Preparing…" : "Export ↓"}</summary>
      <div>
        <small>Entire study · all recorded series</small>
        {(Object.keys(formats) as Format[]).map((k) => (
          <button key={k} disabled={busy} onClick={() => void save(k)}>
            {formats[k]}
          </button>
        ))}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}

export async function downloadStudy(bundle: Report, format: Format) {
  const { name, type, data } = await exportFile(bundle, format);
  const a = document.createElement("a");
  const url = URL.createObjectURL(new Blob([data], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function ReportPanel({
  study,
  baseline,
}: {
  study: Study;
  baseline?: Study;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [preview, setPreview] = useState("");
  async function run(format: "html" | "md" | "pdf" | "preview") {
    if (format === "preview" && preview) {
      setPreview("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const b = await prepareReport(
        study,
        (id) => pythonAPI.read(id),
        baseline,
      );
      if (format === "preview") setPreview(reportDocument(b));
      else await downloadStudy(b, format);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rc-report">
      <div className="rc-actions">
        <strong>{baseline ? "Comparison report" : "Study report"}</strong>
        <button disabled={busy} onClick={() => void run("preview")}>
          {preview ? "Hide preview" : "Preview"}
        </button>
        {(["md", "html", "pdf"] as const).map((k) => (
          <button
            key={k}
            disabled={busy}
            aria-label={"Download " + formats[k]}
            onClick={() => void run(k)}
          >
            {k === "md" ? "Markdown" : k.toUpperCase()} ↓
          </button>
        ))}
      </div>
      {busy && <small role="status">Preparing report…</small>}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <iframe sandbox="" title="Research report preview" srcDoc={preview} />
      )}
    </div>
  );
}
