import {
  pendingStudy as live,
  executing,
} from "../../../../packages/workspace-service/research-center.mts";
import {
  replayRequest,
  replayPrefix,
} from "../../../../packages/workspace-service/study-replay.mts";
import { useEffect, useRef, useState } from "react";
import {
  followupRequest,
  type Mode,
} from "../../../../packages/workspace-service/followup.mts";
import { harnessClient, workspaceAgentConfig } from "../api/harness";
import type { Study, Limits } from "../state/research";
import type { AgentConversation } from "./useAgentConversation";

type Entry = {
  native?: string;
  backend: string;
  capacity?: number;
  position?: number;
  elapsed?: number;
  rounds?: number;
  minutes?: number;
  tokens?: number;
  used?: number;
  completedRounds?: number;

  id: string;
  status: string;
  label: string;
  goal: string;
  group: string;
  title?: string;
};
export type Task = Pick<Entry, "id" | "status" | "label"> & {
  study: Study;
  prompt?: string;
  session: string;
  native: string;
  backend: string;
  elapsed: number;
  updated: number;
  runId?: string;
};
export async function request<T>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const r = await fetch("/api/studies" + path, {
    signal,
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!r.headers.get("content-type")?.includes("application/json"))
    throw Error("Research service unavailable. Reconnect to the workspace.");
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Study unavailable");
  if (
    data?.prompt?.startsWith(replayPrefix) &&
    data.label === "Connecting to Agent…"
  )
    data.label = "Preparing reproduction…";
  return data;
}
export function useStudies(session: AgentConversation["session"]) {
  const [list, setList] = useState<Entry[]>([]),
    [task, setTask] = useState<Task>(),
    [selected, select] = useState(""),
    [offline, setOffline] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [open, setOpen] = useState(false),
    [revision, refresh] = useState(0);
  const sending = useRef(false);
  const owned = list.filter(
    (t) =>
      live(t.status) &&
      !!session &&
      t.native === session.sessionId &&
      t.backend === session.backendId,
  );
  const sessionTask =
    owned.find((t) => executing(t.status)) ??
    owned.sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
  const active =
    sessionTask ??
    list.find((t) => executing(t.status)) ??
    list.find((t) => live(t.status));
  useEffect(() => {
    const abort = new AbortController();
    let timer: number;
    async function load() {
      let delay = 4500;
      try {
        const rows = await request<Entry[]>("", undefined, abort.signal);
        if (abort.signal.aborted) return;
        setOffline(false);
        setList(rows);
        const running =
          rows.find((t) => executing(t.status)) ??
          rows.find((t) => live(t.status));
        const key =
          rows.find((r) => r.id === selected)?.id || running?.id || rows[0]?.id;
        if (!key) setTask(undefined);
        if (running) delay = 1100;
        if (
          key &&
          (open ||
            running ||
            task?.id !== key ||
            live(task?.status || "") ||
            task.status === "paused")
        ) {
          const item = await request<Task>("/" + key, undefined, abort.signal);
          if (!abort.signal.aborted) setTask(item);
        }
      } catch {
        if (!abort.signal.aborted) setOffline(true);
      }
      if (!abort.signal.aborted) timer = window.setTimeout(load, delay);
    }
    void load();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [selected, open, revision, task?.id, task?.status]);
  async function change(path: string, body: object | (() => Promise<object>)) {
    if (sending.current) return false;
    sending.current = true;
    setBusy(true);
    setError("");
    setOpen(true);
    try {
      const item = await request<Task>(
        path,
        typeof body === "function" ? await body() : body,
      );
      setTask(item);
      select(item.id);
      setList((prev) => [
        {
          id: item.id,
          status: item.status,
          label: item.label,
          native:
            item.study.replay || item.prompt?.startsWith(replayPrefix)
              ? undefined
              : item.native,
          backend: item.backend,
          goal: item.study.goal,
          group: item.study.group,
        },
        ...prev.filter((t) => t.id !== item.id),
      ]);
      return true;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Check task history before retrying.",
      );
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  return {
    task,
    list,
    error: offline ? "Cannot refresh studies. Check the local service." : error,
    busy,
    open,
    setOpen,
    active,
    select,
    locked: !!sessionTask,
    sessionTask,
    independent: (backendId: string, goal: string, limits: Limits) =>
      change("", async () => {
        const { cwd } = await workspaceAgentConfig();
        const next = await harnessClient.openSession({ backendId, cwd });
        return {
          session: next.id,
          native: next.sessionId,
          backend: next.backendId,
          goal,
          prompt: goal,
          limits,
        };
      }),
    start: (prompt: string, goal: string, limits: Limits) =>
      change("", {
        prompt,
        goal,
        limits,
        session: session?.id,
        native: session?.sessionId,
        backend: session?.backendId,
      }),
    reproduce: () =>
      change("", async () => {
        if (!task) throw Error("Select a study first.");
        return replayRequest(task);
      }),
    reload: () => refresh((n) => n + 1),
    follow: (mode: Mode, question: string, focus: string, origin = task) =>
      change("", async () => {
        if (!origin) throw Error("Select a study first.");
        const { cwd } = await workspaceAgentConfig();
        return followupRequest(
          harnessClient,
          cwd,
          origin,
          mode,
          question,
          focus,
        );
      }),
    control: (action: string, id = task?.id) =>
      change("/" + id + "/" + action, {}),
  };
}
