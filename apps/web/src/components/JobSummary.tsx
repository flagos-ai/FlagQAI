import { useEffect, useState, type ReactNode } from "react";
import { leadingState } from "../state/job-presentation";
import { useLocale } from "./Locale";
import { UIIcon } from "./UIIcon";

function JobId({ id }: { id: string }) {
  const { chinese } = useLocale();
  const [feedback, setFeedback] = useState<"copied" | "failed" | "">("");
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 3500);
    return () => clearTimeout(timer);
  }, [feedback]);
  const label = chinese ? "复制任务编号" : "Copy job ID";
  return (
    <span className="fq-result-id" data-failed={feedback === "failed"}>
      ID
      <code title={id}>{id}</code>
      <button
        aria-label={label}
        title={label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(id);
            setFeedback("copied");
          } catch {
            setFeedback("failed");
          }
        }}
      >
        <UIIcon name="copy" size={13} />
      </button>
      <span role="status">
        {feedback === "copied" && (chinese ? "已复制" : "Copied")}
        {feedback === "failed" && (chinese ? "请手动复制编号" : "Select the ID to copy manually")}
      </span>
    </span>
  );
}

export function JobSummary({
  name,
  id,
  status,
  label,
  source,
  time,
  children,
}: {
  name: string;
  id: string;
  status: string;
  label?: string;
  source: string;
  time?: string;
  children?: ReactNode;
}) {
  const { t } = useLocale();
  const raw = status.toLowerCase();
  const tone = ["completed", "finished"].includes(raw)
    ? "completed"
    : ["failed", "timed_out", "error"].includes(raw)
      ? "failed"
      : ["queued", "running"].includes(raw)
        ? raw
        : "neutral";
  const text = status.replaceAll("_", " ");
  return (
    <header className="fq-job-heading">
      <div className="fq-job-identity">
        <h1>{name}</h1>
        <span className="fq-job-status" role="status" data-tone={tone}>
          <i className={"fq-job-dot " + tone} />
          {t(label ?? text.charAt(0).toUpperCase() + text.slice(1))}
        </span>
        <div className="fq-job-subtitle">
          <span>{source}</span>
          {time && <time>{time}</time>}
          <JobId key={id} id={id} />
        </div>
      </div>
      {children}
    </header>
  );
}

export function LeadingState({
  counts,
  total,
}: {
  counts: Record<string, number>;
  total: number;
}) {
  const leader = leadingState(counts);
  const { chinese, t } = useLocale();
  if (!leader || total <= 0) return null;
  const tied = leader.ties > 1;
  return (
    <div className="fq-leading-state">
      <dt>
        {tied ? (chinese ? "并列第一" : "Tied for first") : t("Top state")}
      </dt>
      <dd
        title={
          tied
            ? `${leader.ties} states with ${leader.peak} counts each`
            : leader.state
        }
      >
        {tied ? leader.ties + (chinese ? " 个状态" : " states") : leader.state}
      </dd>
      <small>
        {((100 * leader.peak) / total).toLocaleString(undefined, {
          maximumSignificantDigits: 4,
        })}
        %{tied ? (chinese ? " 各" : " each") : ""}
      </small>
    </div>
  );
}
