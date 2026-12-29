import { useEffect, useRef, useState } from "react";
import type {
  AgentEventRecord,
  SessionResource,
} from "../../../../packages/sdk/index.d.ts";
import {
  experimentReply,
  type ExperimentReply,
} from "../state/circuit-experiment";
import { sourceControlRequest as request } from "../api/source-control";

type Summary = { paths?: string[]; message: string; stamp: number; status: string };
type Tracking = {
  project: string;
  session: string;
  message: string;
  reply?: ExperimentReply;
};
const scope = (s: SessionResource) =>
  JSON.stringify([s.backendId, s.sessionId || s.id]);
export function useTurnChanges(
  project: string | undefined,
  current: SessionResource | null,
  finishedMessage?: string,
) {
  const session = current && scope(current);
  const key = JSON.stringify([project, session]);
  const [history, setHistory] = useState<{ key: string; turns: Summary[]; pending?: string }>();
  const [refresh, setRefresh] = useState(0);
  const [warning, warn] = useState<{ title: string; detail?: string }>();
  const [open, setOpen] = useState("");
  // Keep only indices and decisions while navigating this conversation.
  const drafts = useRef(new Map<string, {
    index: number;
    choices: Record<number, boolean>[];
  }>());
  const tracking = useRef(new Map<string, Tracking>());
  const reload = () => setRefresh((v) => v + 1);
  useEffect(() => {
    if (!project || !session) return;
    const controller = new AbortController();
    const { signal } = controller;
    request<{ turns: Summary[]; pending?: string }>(project, "turn-list", { session }, signal)
      .then(({ turns, pending }) => {
        if (!signal.aborted) setHistory({ key, turns, pending });
      })
      .catch(() => {
        if (!signal.aborted) warn({ title: "Chat changes unavailable for this project." });
      });
    return () => controller.abort();
  }, [key, refresh]);
  const pending = history?.key === key ? history.pending : undefined;
  useEffect(() => {
    if (!project || !session || !pending || pending !== finishedMessage) return;
    const controller = new AbortController();
    const { signal } = controller;
    request(project, "turn-finish", { session, message: pending, recover: true }, signal)
      .then(() => { if (!signal.aborted) reload(); })
      .catch(error => {
        if (!signal.aborted) warn({ title: "Could not capture changes", detail: error.message });
      });
    return () => controller.abort();
  }, [key, pending, finishedMessage]);
  useEffect(() => {
    setOpen("");
    drafts.current.clear();
    warn(undefined);
  }, [key]);
  async function begin(resource: SessionResource, message: string) {
    if (!project || !["dsh", "codex"].includes(resource.backendId)) return;
    const session = scope(resource);
    try {
      await request(project, "turn-begin", { session, message });
      tracking.current.set(resource.id, { project, session, message });
      warn(undefined);
    } catch (e) {
      warn({ title: "No checkpoint for this turn", detail: (e as Error).message });
    }
  }
  function observe(resource: string, event: AgentEventRecord["event"]) {
    const t = tracking.current.get(resource);
    if (!t) return;
    t.reply = experimentReply(t.reply, event);
    if (t.reply?.id !== t.message || !t.reply.outcome) return;
    tracking.current.delete(resource);
    request(t.project, "turn-finish", {
      session: t.session,
      message: t.message,
    })
      .then(reload)
      .catch((e) => warn({ title: "Could not capture changes", detail: e.message }));
  }
  return {
    session,
    drafts,
    turns: history?.key === key ? history.turns : [],
    open,
    setOpen,
    warning,
    begin,
    observe,
    reload,
  };
}
