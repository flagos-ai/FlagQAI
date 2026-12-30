import { ownsActivity, type BackgroundTask } from "../hooks/useBackgroundTasks";
import { harnessClient } from "../api/harness";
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
  background = [],
  openProject,
}: {
  children: ChildActivity[];
  todos?: SessionTodoItem[];
  sessionId?: string;
  background?: BackgroundTask[];
  openProject?: (path: string, resume?: BackgroundTask) => void;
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
  const projects = background.length ? (chinese ? "后台项目 " : "Background projects ") + background.length : "";
  const label = [taskLabel, !count && attention ? attention : children.length || (!todos.length && !projects) ? childLabel : "", projects].filter(Boolean).join(" · ");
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
        disabled={!children.length && !todos.length && !background.length}
        onClick={event => setAnchor(anchor ? undefined : event.currentTarget)}
      >
        {taskLabel}
        {projects && <span>{projects}</span>}
        {!count && attention && <span>{attention}</span>}
        {children.length > 0 && <span className="fq-subagent-status-dot" aria-hidden="true" />}
        {count > 0 && <span aria-hidden="true">{count}</span>}
      </button>
      {anchor && (
        <AgentPopover anchor={anchor} label={t("Task progress")} onClose={() => setAnchor(undefined)}>
          <div className="fq-subagent-dock-details">
            {background.map(row => (
              <ProjectTask key={JSON.stringify([row.project.id, row.activity.session.id, row.activity.task?.turn])}
                row={row} open={openProject} />
            ))}
            <AgentProgress active expanded todos={todos} children={children} sessionId={sessionId} />
          </div>
        </AgentPopover>
      )}
    </div>
  );
}

function ProjectTask({ row, open }: { row: BackgroundTask; open?: (path: string, resume?: BackgroundTask) => void }) {
  const { chinese: cn, t } = useLocale();
  const [stop, setStop] = useState<"pending" | "failed">();
  const { project, offline, activity } = row;
  const { task, session, waiting, stopping, subagents, todos } = activity;
  const live = ["running", "requires-action"].includes(session.status);
  const retry = !live && ["error", "aborted", "interrupted"].includes(task?.outcome ?? "");
  const label = offline ? (cn ? "连接中断" : "Disconnected")
    : stopping || (live && stop === "pending") ? t("Stopping…")
    : waiting ? (cn ? "等待确认" : "Needs input")
    : live || subagents.some(c => c.status === "running") ? t("Running")
    : retry ? t("Continue task") : task?.outcome === "completed" ? t("Completed") : t("Tasks");
  async function cancel() {
    if (!task || !live || offline || stop === "pending") return;
    setStop("pending");
    try {
      if (!ownsActivity(project.id, activity)) throw Error();
      const receipt = await harnessClient.cancelSession(session.id,
        { cause: "user", expectedTurn: task.turn }, { signal: AbortSignal.timeout(10000) });
      if (receipt.outcome !== "confirmed") setStop("failed");
    } catch { setStop("failed"); }
  }
  return (
    <section className="fq-background-project" aria-label={project.name}>
      <header>
        <button disabled={!open} title={project.root} onClick={() => open?.(project.path)}>
          {project.name}
        </button>
        {retry && !offline
          ? <button disabled={!open} onClick={() => open?.(project.path, row)}>{label} →</button>
          : <span role="status">{label}</span>}
        {!offline && live && task && !task.outcome && (
          <button disabled={stopping || stop === "pending"} onClick={() => void cancel()}>
            {cn ? "停止" : "Stop"}
          </button>
        )}
      </header>
      {live && stop === "failed" && <div role="alert">{cn ? "未确认停止，请核对任务状态" : "Stop unconfirmed. Check task status."}</div>}
      {!offline && <AgentProgress active expanded todos={todos} children={subagents} sessionId={session.id} />}
    </section>
  );
}
