import { useEffect, useRef } from "react";
import { enabledNotifications, taskNotice } from "../state/agent-notifications";
import type { SessionActivity } from "../../../../packages/sdk/index.d.ts";
import type { AgentConversation } from "./useAgentConversation";
import type { BackgroundTask } from "./useBackgroundTasks";
import { conversationKey } from "../state/agent-recovery";

type Snapshot = Pick<SessionActivity, "task" | "waiting" | "budget">;
export function useAgentNotifications(
  agent: AgentConversation,
  background: BackgroundTask[],
  projectId: string | undefined,
  visible: boolean,
  chinese: boolean,
  open: (project: string | undefined, session: SessionActivity["session"]) => void,
) {
  const since = useRef(Date.now());
  const seen = useRef(new Map<string, Snapshot>());
  const navigate = useRef(open);
  navigate.current = open;
  const { session, phase, view } = agent;
  const waiting = !!(Object.keys(view.permissions).length || Object.keys(view.questions).length);
  useEffect(() => {
    function observe(resource: SessionActivity["session"], snapshot: Snapshot, project?: string, detached = false) {
      const id = conversationKey(resource);
      const previous = seen.current.get(id);
      if (!snapshot.task || (previous?.task && (
        previous.task.startedAt > snapshot.task.startedAt ||
        (previous.task.startedAt === snapshot.task.startedAt &&
          previous.task.turn === snapshot.task.turn && previous.task.outcome)
      ))) return;
      const notice = taskNotice(previous, snapshot, since.current);
      seen.current.set(id, snapshot);
      if (seen.current.size > 100) seen.current.delete(seen.current.keys().next().value!);
      if (!notice || !enabledNotifications() ||
          (!detached && visible && !document.hidden && document.hasFocus())) return;
      const body = notice === "input" ? (chinese ? "任务等待确认" : "Task needs your input")
        : notice === "budget-warning" ? (chinese ? "任务预算即将用尽" : "Task nearing its budget")
        : notice === "budget-limit" ? (chinese ? "任务已达到预算上限" : "Task budget reached")
        : notice === "budget-unconfirmed" ? (chinese ? "预算已达上限，停止未确认" : "Task budget reached. Stop unconfirmed.")
        : notice === "completed" ? (chinese ? "任务已完成" : "Task completed")
        : (chinese ? "任务失败或中断" : "Task failed or was interrupted");
      try {
        // No prompts, project names, paths or model output on the lock screen.
        const alert = new Notification("FlagQAI", { body, tag: "fq-" + resource.id + "-" + snapshot.task?.turn });
        alert.onclick = () => {
          alert.close();
          window.focus();
          navigate.current(project ?? projectId, resource);
        };
      } catch { /* In-app status remains available on hosts without desktop alerts. */ }
    }
    if (session && phase === "connected" && view.projected)
      observe(session, { task: view.task, budget: view.budget, waiting });
    for (const row of background)
      if (!row.offline) observe(row.activity.session, { task: row.activity.task, budget: row.activity.budget, waiting: row.activity.waiting }, row.project.id, true);
  }, [session, phase, view.projected, view.task, view.budget, waiting, background, projectId, visible, chinese]);
}
