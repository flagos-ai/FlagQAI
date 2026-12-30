import type { ReviewDraft } from "../state/review-draft";
import { useEffect, useRef, useState } from "react";
import type {
  AgentEventRecord,
  SessionResource,
  SessionViewEvent,
} from "../../../../packages/sdk/index.d.ts";
import {
  experimentReply,
  type ExperimentReply,
} from "../state/circuit-experiment";
import { sourceControlRequest as request } from "../api/source-control";

type Summary = { syntax?: {passed?:number; path?:string; error?:string}; pendingPaths?: string[]; paths?: string[]; message: string; stamp: number; status: string };
type Tracking = {
  project: string;
  session: string;
  message: string;
  reply?: ExperimentReply;
};
export const turnScope = (s: SessionResource) =>
  JSON.stringify([s.backendId, s.sessionId || s.id]);
// Retrying only the idempotent finish is safe. A new turn supersedes the
// pending checkpoint, so the server must recheck its identity on each try.
async function finish(project: string, session: string, message: string, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    const deadline = AbortSignal.timeout(30000);
    try {
      await request(project, "turn-finish", {session, message, recover: true},
        signal ? AbortSignal.any([signal, deadline]) : deadline);
      return;
    } catch (error) {
      const transient = deadline.aborted || error instanceof TypeError ||
        error instanceof SyntaxError || [502, 503, 504].includes((error as {status: number}).status);
      if (signal?.aborted || attempt >= 3 || !transient) throw error;
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
      signal?.throwIfAborted();
    }
  }
}

export function useTurnChanges(
  project: string | undefined,
  current: SessionResource | null,
  finishedMessage?: string,
) {
  const session = current && turnScope(current);
  const key = JSON.stringify([project, session]);
  const [history, setHistory] = useState<{ key: string; turns: Summary[]; pending?: string }>();
  const [refresh, setRefresh] = useState(0);
  const [warning, warn] = useState<{ title: string; detail?: string }>();
  const [selection, select] = useState<{ key: string; message: string; path?: string; restore: boolean; request: number }>();
  // Selecting the same file again should return to it even after manual tab changes.
  const setOpen = (message: string, path?: string, restore = false) => select(previous => message
    ? { key, message, path, restore, request: path || restore ? (previous?.request ?? 0) + 1 : 0 }
    : undefined);
  // Keep unsaved decisions in memory if browser storage is unavailable.
  const drafts = useRef(new Map<string, ReviewDraft>());
  const [shared, setShared] = useState<{key:string; token:string; text:string}>();
  const tracking = useRef(new Map<string, Tracking>());
  const [live, setLive] = useState<Omit<Tracking, "reply">>();
  const reload = () => setRefresh((v) => v + 1);
  useEffect(() => {
    if (!project || !session) return;
    const controller = new AbortController();
    const { signal } = controller;
    request<{ turns: Summary[]; pending?: string }>(project, "turn-list", { session }, signal)
      .then(({ turns, pending }) => {
        if (signal.aborted) return;
        setHistory({ key, turns, pending });
        setLive(active => active && active.project === project && active.session === session &&
          turns.some(turn => turn.message === active.message) ? undefined : active);
      })
      .catch(() => {
        if (!signal.aborted) warn({ title: "Chat changes unavailable for this project." });
      });
    return () => controller.abort();
  }, [key, refresh]);
  const activeTurn = live && live.project === project && live.session === session ? live : undefined;
  const pending = history?.key === key ? history.pending : undefined;
  useEffect(() => {
    if (!project || !session || !pending || pending !== finishedMessage || activeTurn) return;
    const controller = new AbortController();
    const { signal } = controller;
    finish(project, session, pending, signal)
      .then(() => {
        if (signal.aborted) return;
        warn(current => current?.title === "Could not capture changes" ? undefined : current);
        reload();
      })
      .catch(error => {
        if (!signal.aborted) warn({ title: "Could not capture changes", detail: error.message });
      });
    return () => controller.abort();
  }, [key, pending, finishedMessage, activeTurn]);
  useEffect(() => {
    setOpen("");
    drafts.current.clear();
    setShared(undefined);
    warn(undefined);
  }, [key]);
  async function begin(resource: SessionResource, message: string, text: string, confirmShared = false) {
    if (!project) return true;
    const session = turnScope(resource);
    try {
      const result = await request<{shared?:string}>(project, "turn-begin", {
        session, message, guardShared:true,
        confirmedWriters: confirmShared && shared?.key === key && shared.text === text ? shared.token : undefined,
      }, AbortSignal.timeout(30000));
      if (result.shared) {
        setShared({key, token:result.shared, text});
        return false;
      }
      setShared(undefined);
      const turn = { project, session, message };
      tracking.current.set(JSON.stringify([project, session]), turn);
      setLive({ project, session, message });
      warn(undefined);
      return true;
    } catch (e) {
      warn({ title: "Message not sent. Checkpoint failed", detail: (e as Error).message });
      return false;
    }
  }
  function observe(resource: SessionResource, event: AgentEventRecord["event"]) {
    const id = JSON.stringify([project, turnScope(resource)]);
    const t = tracking.current.get(id);
    if (!t) return;
    t.reply = experimentReply(t.reply, event);
    // A replay gap can drop turn.end or change the transient resource ID.
    // Only a completed snapshot of this exact message may close its review.
    const task = event.type === "session.view" && event.working === false
      ? event.task as SessionViewEvent["task"] : undefined;
    settle(resource, task);
  }
  function settle(resource: SessionResource, task?: SessionViewEvent["task"]) {
    const id = JSON.stringify([project, turnScope(resource)]);
    const t = tracking.current.get(id);
    if (!t) return;
    const recover = task?.messageId === t.message && !!task.outcome;
    if (!recover && (t.reply?.id !== t.message || !t.reply.outcome)) return;
    tracking.current.delete(id);
    finish(t.project, t.session, t.message)
      .catch((e) => warn({ title: "Could not capture changes", detail: e.message }))
      .finally(() => {
        setLive(active => active?.message === t.message && active.session === t.session &&
          active.project === t.project ? undefined : active);
        reload();
      });
  }
  return {
    session,
    loading: !!project && !!session && history?.key !== key && !warning,
    live: warning ? undefined : activeTurn?.message ?? pending,
    drafts,
    turns: history?.key === key ? history.turns : [],
    open: selection?.key === key ? selection.message : "",
    focus: selection?.key === key && (selection.path || selection.restore) ? selection : undefined,
    setOpen,
    shared: shared?.key === key,
    dismissShared: () => setShared(undefined),
    warning,
    begin,
    observe,
    settle,
    reload,
  };
}
