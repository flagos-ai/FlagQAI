import { useLocale } from "./Locale";
import { UIIcon } from "./UIIcon";
import { useEffect, useRef, useState } from "react";
export function AgentReplyActions({
  markdown,
  question = false,
  onFork,
  locked,
}: {
  markdown: string;
  question?: boolean;
  onFork?: () => void;
  locked?: boolean;
}) {
  const { t } = useLocale();
  const [result, setResult] = useState<{
    source: string;
    status: "copied" | "error";
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const status = result?.source === markdown ? result.status : "idle";
  const copy = async () => {
    // Use message source, never text extracted from rendered math/HTML.
    const source = markdown;
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(source);
      setResult({ source, status: "copied" });
    } catch {
      setResult({ source, status: "error" });
    }
    timer.current = setTimeout(() => setResult(null), 2000);
  };
  if (!markdown.trim()) return null;
  return (
    <>
      {onFork && (
        <button type="button" disabled={locked}
          className="fq-copy-icon fq-agent-question-copy-button fq-question-fork"
          aria-label={t("Fork from this message")} title={t("Fork from this message")}
          onClick={onFork}>
          <UIIcon name="fork" size={14} />
        </button>
      )}
      <button
        className={
          question
            ? "fq-copy-icon fq-agent-question-copy-button"
            : "fq-copy-icon fq-agent-reply-copy-button"
        }
        type="button"
        onClick={() => void copy()}
        aria-label={question ? "Copy question" : "Copy reply as Markdown"}
        title={
          status === "error"
            ? "Clipboard unavailable. Check your browser's clipboard permission."
            : status === "copied"
              ? "Markdown copied"
              : question
                ? "Copy question as Markdown"
                : "Copy reply as Markdown · includes LaTeX source"
        }
      >
        <UIIcon name={status === "copied" ? "check" : status === "error" ? "warning" : "copy"} size={14} />
      </button>
      <span role="status" className="fq-sr-only">
        {status === "copied"
          ? question
            ? "Question copied"
            : "Original Markdown copied, including LaTeX source"
          : status === "error"
            ? "Cannot copy Markdown. Clipboard access is unavailable."
            : ""}
      </span>
    </>
  );
}
