import { useState, type Ref } from "react";
import type { SessionTodoItem } from "../../../../packages/sdk/index.d.ts";
import { childRunning, type ChildActivity } from "../state/agent-progress";
import { AgentProgress } from "./AgentProgress";
import { AgentPopover } from "./AgentPopover";
import { useLocale } from "./Locale";

export function AgentSubagentDock({
  children,
  todos = [],
  sessionId,
  buttonRef,
}: {
  children: ChildActivity[];
  todos?: SessionTodoItem[];
  sessionId?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const { t, chinese } = useLocale();
  const count = children.filter(childRunning).length;
  const overlap = children.some(child => child.overlap?.length);
  const retryable = children.some(child => child.control?.action === "retry");
  const attention = overlap ? t("Overlapping edits") : retryable ? t("Retry subagent") : "";
  const completed = todos.filter(item => item.status === "completed").length;
  const taskLabel = todos.length ? t("Tasks") + " " + completed + "/" + todos.length : "";
  const childLabel = chinese ? count + " 个子智能体运行中" : count
    ? `${count} subagent${count === 1 ? "" : "s"} running`
    : "No subagents running";
  const label = [taskLabel, !count && attention ? attention : children.length || !todos.length ? childLabel : ""].filter(Boolean).join(" · ");
  const current = todos.find(item => item.status === "in_progress");
  return (
    <div className="fq-agent-subagent-dock">
      <button
        ref={buttonRef}
        type="button"
        className={"fq-subagent-indicator " + (count || current ? "active" : "idle")}
        aria-label={label}
        title={current ? label + " · " + current.content : label}
        aria-expanded={!!anchor}
        aria-haspopup="dialog"
        disabled={!children.length && !todos.length}
        onClick={event => setAnchor(anchor ? undefined : event.currentTarget)}
      >
        {taskLabel}
        {!count && attention && <span>{attention}</span>}
        {children.length > 0 && <span className="fq-subagent-status-dot" aria-hidden="true" />}
        {count > 0 && <span aria-hidden="true">{count}</span>}
      </button>
      {anchor && (
        <AgentPopover anchor={anchor} label={t("Task progress")} onClose={() => setAnchor(undefined)}>
          <div className="fq-subagent-dock-details">
            <AgentProgress active expanded todos={todos} children={children} sessionId={sessionId} />
          </div>
        </AgentPopover>
      )}
    </div>
  );
}
