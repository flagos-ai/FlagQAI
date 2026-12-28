import { useState } from "react";
import { createPortal } from "react-dom";
import { CodeDiff } from "./CodeDiff";
import { useLocale } from "./Locale";

export function RefactorReview({ files, label, apply, cancel, error, busy, onApply, onClose }: {
  files: { path: string; before: string; after: string }[];
  label: string;
  apply: string;
  cancel: string;
  error?: string;
  busy?: boolean;
  onApply: () => void;
  onClose: () => void;
}) {
  const [selected, select] = useState(0);
  const file = files[selected] ?? files[0];
  const { chinese, t } = useLocale();
  return createPortal(
    <section className="fq-task-editor turn-review" aria-label={label}
      onKeyDown={e => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.stopPropagation();
          if (!busy) onClose();
        }
      }}>
      <header>
        <strong>{t("Changes")}</strong>
        <bdi className="te-goal" title={label}>{label}</bdi>
      </header>
      <nav aria-label={chinese ? "更改的文件" : "Changed files"}>
        {files.map((entry, i) => (
          <div key={entry.path} className="te-tab" data-active={entry === file}>
            <button title={entry.path} aria-pressed={entry === file} onClick={() => select(i)}>
              {entry.path}
            </button>
          </div>
        ))}
      </nav>
      <div className="te-source" key={file?.path}>
        {file && <CodeDiff before={file.before} after={file.after} language="python" />}
      </div>
      {error && <div role="alert">{error}</div>}
      <footer>
        <span />
        <button autoFocus disabled={busy} onClick={onClose}>{cancel}</button>
        <button className="primary" disabled={busy || !!error || !file} onClick={onApply}>{apply}</button>
      </footer>
    </section>,
    document.querySelector("main.fq-main")!,
  );
}
