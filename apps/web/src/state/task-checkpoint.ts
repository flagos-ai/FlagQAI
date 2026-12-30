import type { SessionActivity, SessionResource } from "../../../../packages/sdk/index.d.ts";
import { conversationKey, type SessionReference } from "./agent-recovery.ts";

type Identity = Pick<SessionReference, "cwd" | "backendId" | "sessionId">;
const key = (ref: Identity) => "fq-task-checkpoint-v1:" + conversationKey(ref);

// Only retain a last-known indicator. Native history owns text, checklists,
// approvals and results. A cached indicator must never authorize an action.
export function saveTaskCheckpoint(project: string | undefined, ref: SessionReference,
  task: SessionActivity["task"], running: boolean, waiting: boolean) {
  if (!task && !waiting && !running) {
    const previous = savedActivity(project, ref);
    if (previous && !previous.task) forgetCheckpoint(ref);
    return;
  }
  const {turn, startedAt, outcome} = task ?? {};
  try {
    if (localStorage.getItem(conversationKey(ref)) !== (project ?? "")) return;
    const value = JSON.stringify({resource:ref.id, turn, startedAt, outcome, running, waiting, ...(task?.team && {team:true})});
    const name = key(ref);
    const previous = localStorage.getItem(name);
    if (previous === value) return;
    if (previous) {
      const prior = savedActivity(project, ref)?.task;
      if (prior && task && startedAt !== undefined && turn !== undefined && (prior.startedAt > startedAt || (prior.startedAt === startedAt &&
          (prior.turn > turn || (prior.turn === turn && prior.outcome && !outcome))))) return;
    }
    localStorage.setItem(name, value);
  } catch { /* A storage failure must not interrupt live updates. */ }
}

export function forgetCheckpoint(ref: Identity) {
  try { localStorage.removeItem(key(ref)); } catch { /* Storage unavailable. */ }
}

export function savedActivity(project: string | undefined, ref: SessionReference): SessionActivity | undefined {
  try {
    if (localStorage.getItem(conversationKey(ref)) !== (project ?? "")) return;
    const data = JSON.parse(localStorage.getItem(key(ref)) ?? "null");
    if (data && data.turn === undefined && data.startedAt === undefined &&
        typeof data.running === "boolean" && typeof data.waiting === "boolean" && (data.running || data.waiting)) {
      return {session:{...ref, capabilities:[], status:data.waiting ? "requires-action" : "running"},
        waiting:data.waiting, stopping:false, subagents:[]};
    }
    if (!data || !Number.isSafeInteger(data.turn) || data.turn < 0 ||
        !Number.isFinite(data.startedAt) || data.startedAt < 0 ||
        typeof data.running !== "boolean" || typeof data.waiting !== "boolean" ||
        (data.outcome !== undefined && !["completed","aborted","interrupted","error"].includes(data.outcome))) return;
    const {turn, startedAt, outcome, running, waiting} = data;
    const session: SessionResource = { ...ref, capabilities: [],
      status: waiting ? "requires-action" : running ? "running" : "idle" };
    return { session, task: {turn, startedAt, outcome, ...(data.team === true && {team:true})}, waiting, stopping: false, subagents: [] };
  } catch { return; }
}

// Rebuild only missing background references. A cached request has no authority
// to approve, retry or dispatch work. Native activity must match before use.
export function unfinishedChats(projects: Set<string>): Array<{project:string; ref:SessionReference}> {
  const prefix = "fq-task-checkpoint-v1:fq-agent-project-v1:";
  const result: Array<{project:string; ref:SessionReference}> = [];
  for (let i=0; i<localStorage.length; i++) {
    const name = localStorage.key(i);
    if (!name?.startsWith(prefix)) continue;
    try {
      const [cwd,backendId,sessionId] = JSON.parse(name.slice(prefix.length));
      const {resource:id} = JSON.parse(localStorage.getItem(name) ?? "null");
      if (![cwd,backendId,sessionId,id].every(v => typeof v === "string" && v) ||
          !/^[a-zA-Z0-9-]+$/.test(id)) continue;
      const ref = {cwd,backendId,sessionId,id};
      const project = localStorage.getItem(conversationKey(ref));
      if (!project || !projects.has(project)) continue;
      const prior = savedActivity(project,ref);
      if (prior && (prior.waiting || prior.session.status === "running" ||
          (prior.task && prior.task.outcome !== "completed") || cwd.includes("/.git/flagqai-worktrees/")))
        result.push({project,ref});
    } catch { /* Skip damaged entries independently. */ }
  }
  return result;
}
