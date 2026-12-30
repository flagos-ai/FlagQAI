import type { SessionViewEvent } from "../../../../packages/sdk/index.d.ts";

const key = "fq-agent-notifications-v1";
export function enabledNotifications() {
  try {
    return typeof Notification !== "undefined" && Notification.permission === "granted" &&
      localStorage.getItem(key) === "on";
  } catch { return false; }
}

export async function setNotifications(enabled: boolean) {
  if (enabled && Notification.permission !== "granted" &&
      await Notification.requestPermission() !== "granted") return false;
  localStorage.setItem(key, enabled ? "on" : "off");
  return true;
}

type State = { task?: SessionViewEvent["task"]; waiting: boolean; budget?: SessionViewEvent["budget"] };
export function taskNotice(previous: State | undefined, next: State, since: number) {
  const { task, waiting } = next;
  if (!task) return;
  const same = previous?.task?.turn === task.turn && previous.task.startedAt === task.startedAt;
  // A history snapshot is not a new event. A short turn can finish between paints.
  if ((!same && task.startedAt < since) || (task.endedAt !== undefined && task.endedAt < since)) return;
  if (waiting && (!same || !previous?.waiting)) return "input";
  if (same && previous?.task?.outcome) return;
  const budget = next.budget?.state;
  if (budget && (!same || previous?.budget?.state !== budget)) {
    if (budget === "warning" && !task.outcome) return "budget-warning";
    if (budget === "unconfirmed") return "budget-unconfirmed";
    if (budget === "stopped" || budget === "reached") return "budget-limit";
  }
  if (!task.outcome) return;
  if (task.outcome === "completed") return "completed";
  if (task.outcome !== "aborted" && task.outcome !== "cancelled") return "failed";
}
