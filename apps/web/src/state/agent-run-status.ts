import type { AgentView } from "./agent-view";

type RunState = {
  view: Pick<
    AgentView,
    "projected" | "working" | "permissions" | "questions" | "stop" | "context"
  >;
  phase: string;
  stopping?: boolean;
  sending?: boolean;
  busy?: boolean;
  compacting?: boolean;
};
// Presentation only. Native projection and control events remain authoritative;
// a successful cancellation receipt alone never proves execution has ended.
export function agentRunStatus(agent: RunState) {
  const { view } = agent;
  if (agent.phase === "reconnecting") return "Reconnecting…";
  if (
    agent.phase === "connecting" ||
    (agent.phase === "connected" && !view.projected)
  )
    return "Synchronizing…";
  if (agent.phase !== "connected")
    return agent.busy ? "Connecting…" : "Not connected";
  if (agent.stopping || view.stop === "stopping") return "Stopping…";
  if (agent.compacting || view.context?.compaction) return "Compacting…";
  if (Object.keys(view.permissions).length) return "Waiting for permission";
  if (Object.keys(view.questions).length) return "Waiting for your answer";
  if (agent.sending) return "Sending…";
  if (view.working) return "Working";
  return "Connected";
}
export function interruptedTask(view: AgentView) {
  return view.projected && !view.working &&
    (view.task?.outcome === "aborted" || view.task?.outcome === "interrupted" || view.task?.outcome === "error");
}

// Keep the collapsed rail useful without a second session or background poll.
export function backgroundTask(
  agent: RunState & { view: AgentView },
  t: (key: string) => string,
  unseen = false,
) {
  const { view } = agent;
  const status = agentRunStatus(agent);
  if (agent.phase !== "connected" || !view.projected) return;
  if (Object.keys(view.permissions).length || Object.keys(view.questions).length)
    return { badge: "!", label: t(status) };
  if (!view.working) {
    if (!unseen || !view.task?.outcome) return;
    if (view.task.outcome === "completed") return { badge: "✓", label: t("Completed") };
    return { badge: "!", label: t(view.task.outcome !== "error" && interruptedTask(view) ? "Interrupted" : "Failed") };
  }
  if (status !== "Working") return { badge: "…", label: t(status) };
  const seq = view.task?.userSeq ?? view.lastUserSeq;
  const todos = seq === undefined ? undefined : view.progress?.[seq]?.todos;
  const count = todos?.length ? todos.filter(item => item.status === "completed").length + "/" + todos.length : "";
  const step = todos?.find(item => item.status === "in_progress")?.content;
  let tool;
  for (let i = view.order.length - 1; i >= 0; i--) {
    const row = view.rows[view.order[i]];
    if (row?.kind === "user") break;
    if (row?.tool && ["running", "pending"].includes(row.tool.status)) {
      tool = row.tool.name;
      break;
    }
  }
  return { badge: count || "…", label: [t(status), count, step, tool].filter(Boolean).join(" · ") };
}

export function stopFeedback(state?: string, queued = 0) {
  const text =
    state === "stopping"
      ? "Stop requested. Waiting for the native Agent to finish."
      : state === "stopped"
        ? "Agent stopped. Existing code and results are retained."
        : state === "unknown"
          ? "Stop is unconfirmed. The Agent may still be running. Reconnect to check, or retry Stop."
          : state === "failed"
            ? "Stop failed. The Agent may still be running. You can retry Stop."
            : "";
  return text && queued > 0
    ? `${text} ${queued} message${queued === 1 ? " remains" : "s remain"} queued in the native session.`
    : text;
}
