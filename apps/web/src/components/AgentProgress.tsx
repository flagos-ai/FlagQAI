import { useLocale } from "./Locale";
import { useEffect, useRef, useState } from "react";
import type {
  SessionTodoItem,
  SubagentTranscriptPage,
} from "../../../../packages/sdk/index.d.ts";
import { harnessClient } from "../api/harness";
import { childTranscript, type ChildActivity } from "../state/agent-progress";
import { workDuration } from "../state/agent-turns";
import { AgentMarkdown } from "./AgentMarkdown";

const labels: Record<string, string> = {
  starting: "Starting",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  unknown: "Status unavailable",
};
function Child({
  child,
  sessionId,
}: {
  child: ChildActivity;
  sessionId?: string;
}) {
  const { t: tr } = useLocale();
  const [page, setPage] = useState<SubagentTranscriptPage | null>(null);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState<string>();
  const [controlError, setControlError] = useState(false);
  const control = child.control;
  const actionKey = control && JSON.stringify([control.runId, control.action]);
  const pending = child.pending ?? (submitted === actionKey ? control?.action : undefined);
  async function act() {
    if (!control || !sessionId || pending) return;
    setSubmitted(actionKey);
    setControlError(false);
    try {
      await harnessClient.controlSubagent(sessionId, child.id, control, { signal: AbortSignal.timeout(15000) });
      window.dispatchEvent(new CustomEvent("fq-task-control", { detail: sessionId }));
    } catch {
      setControlError(true);
      setSubmitted(undefined);
    }
  }
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const request = useRef<AbortController | null>(null);
  const running = ["running", "starting"].includes(child.status);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!running || child.startedAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, child.startedAt]);
  const duration = workDuration(
    running && child.startedAt !== undefined
      ? Math.max(0, now - child.startedAt)
      : child.durationMs,
  );
  const load = async (older = false) => {
    if (!sessionId || busy) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await harnessClient.subagentHistory(
        sessionId,
        child.id,
        older ? page?.skippedFromStart : undefined,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted)
        setPage(
          older && page
            ? {
                ...result,
                events: [...result.events, ...page.events],
                truncated: result.truncated || page.truncated,
              }
            : result,
        );
    } catch (problem) {
      if (!controller.signal.aborted)
        setError(
          problem instanceof Error
            ? problem.message
            : "Child transcript is unavailable.",
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <details
      className="fq-agent-child"
      onToggle={(event) => {
        if (event.currentTarget.open && !page && !busy && !error) void load();
      }}
    >
      <summary>
        <span
          className={"fq-progress-dot " + child.status}
          aria-hidden="true"
        />
        <span className="fq-progress-title">{child.description}</span>
        <span className="fq-progress-meta">
          {child.overlap?.length ? tr("Overlapping edits") + " · " : ""}
          {tr(pending === "interrupt" ? "Stopping…" : pending === "retry" ? "Retry queued" :
            labels[child.status] || child.status)}
          {duration ? " · " + duration : ""}
        </span>
        <span className="fq-progress-chevron" aria-hidden="true">
          ›
        </span>
      </summary>
      <div className="fq-agent-child-detail">
        {child.model && <div className="fq-child-identity" title={child.id}>{child.model}</div>}
        {!!child.overlap?.length && (
          <div className="fq-progress-error" role="status">
            {tr("Overlapping edits")} · {child.overlap.join(", ")}
          </div>
        )}
        {child.lastTool && (
          <p>
            {tr("Latest tool")} · <code>{child.lastTool}</code>
          </p>
        )}
        {child.summary && <AgentMarkdown text={child.summary} />}
        {child.error && <p className="fq-progress-error">{child.error}</p>}
        {child.output?.length ? <pre>{child.output.join("\n")}</pre> : null}
        {controlError && <div role="alert" className="fq-progress-error">{tr("Check subagent status before trying again.")}</div>}
        <div className="fq-child-history-actions">
          {control && <button type="button" onClick={() => void act()} disabled={!sessionId || !!pending}>
            {tr(control.action === "interrupt" ? "Stop subagent" : "Retry subagent")}
          </button>}
          <button disabled={busy || !sessionId} onClick={() => void load()}>
            {busy
              ? tr("Loading…")
              : page
                ? tr("Refresh transcript")
                : tr("Load transcript")}
          </button>
          {page?.hasOlder && (
            <button disabled={busy} onClick={() => void load(true)}>
              {tr("Earlier activity")}
            </button>
          )}
        </div>
        {error && (
          <p className="fq-progress-error" role="status">
            {error}
          </p>
        )}
        {page && (
          <div className="fq-child-history" aria-label="Subagent transcript">
            {childTranscript(page.events).map((item, index) => (
              <div key={index}>
                <small>{item.label}</small>
                {item.code ? (
                  <pre>{item.text}</pre>
                ) : (
                  <AgentMarkdown text={item.text} />
                )}
              </div>
            ))}
            {!childTranscript(page.events).length && (
              <small>No readable transcript entries were returned.</small>
            )}
            {page.truncated && (
              <small>Some entries were truncated by the native service.</small>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
export function AgentProgress({
  todos = [],
  active = false,
  expanded = false,
  children,
  sessionId,
  onInspect,
}: {
  todos?: SessionTodoItem[];
  active?: boolean;
  expanded?: boolean;
  children: ChildActivity[];
  sessionId?: string;
  onInspect?: () => void;
}) {
  const { t: tr, chinese } = useLocale();
  const currentTask = active
    ? todos.find((item) => item.status === "in_progress")
    : undefined;
  const completed = todos.filter((item) => item.status === "completed").length;
  const running = children.filter((child) =>
    ["starting", "running"].includes(child.status),
  ).length;
  if (!todos.length && !children.length) return null;
  return (
    <section
      className="fq-agent-progress"
      aria-label="Task progress"
      onClick={onInspect}
    >
      {todos.length > 0 && (
        <details className="fq-agent-todos" open={expanded || undefined}>
          <summary>
            <span aria-hidden="true">☷</span>
            <span className="fq-todo-count">
              Tasks {completed}/{todos.length}
            </span>
            {currentTask && (
              <span className="fq-progress-title" title={currentTask.content}>
                {currentTask.content}
              </span>
            )}
            <progress
              value={completed}
              max={todos.length}
              aria-label={`${completed} of ${todos.length} tasks completed`}
            />
            <span className="fq-progress-chevron" aria-hidden="true">
              ›
            </span>
          </summary>
          <ol>
            {todos.map((item, index) => (
              <li key={index} className={item.status}>
                <span aria-hidden="true">
                  {item.status === "completed"
                    ? "✓"
                    : item.status === "in_progress"
                      ? "◌"
                      : "○"}
                </span>
                <span>{item.content}</span>
                <span className="fq-sr-only">
                  {item.status.replaceAll("_", " ")}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
      {children.length > 0 && (
        <div className="fq-agent-children">
          <div className="fq-children-heading">
            {tr("Subagents")}{" "}
            <span>
              {chinese ? `${running} 个运行中 · 共 ${children.length} 个` :
                (running ? `${running} running · ` : "") + children.length + " total"}
            </span>
          </div>
          {children.map((child) => (
            <Child
              key={JSON.stringify([sessionId, child.id, child.startedAt])}
              child={child}
              sessionId={sessionId}
            />
          ))}
        </div>
      )}
    </section>
  );
}
