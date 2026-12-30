import { onWorkspaceWake } from "../state/workspace-lifecycle";
import { unfinishedChats, forgetCheckpoint, savedActivity, saveTaskCheckpoint } from "../state/task-checkpoint";
import { enabledNotifications } from "../state/agent-notifications";
import { useEffect, useMemo, useState } from "react";
import type { SessionActivity } from "../../../../packages/sdk/index.d.ts";
import { FlagQaiApiError } from "../../../../packages/sdk/index.mjs";
import { harnessClient, workspaceAgentConfig } from "../api/harness";
import { conversationKey, readPendingDelivery, recoverNativeSession, remember, stored } from "../state/agent-recovery";
import type { ProjectInfo } from "../state/project-workspace";

export type BackgroundTask = {
  chat?: string;
  continueTurn?: boolean;
  retryWorker?: string;
  review?: { message: string; path: string };
  project: ProjectInfo;
  activity: SessionActivity;
  offline: boolean;
};

export function hasParallelChat(rows: BackgroundTask[], project?: string) {
  return !!project && rows.some(({activity,project:owner}) => owner.id === project &&
    (activity.waiting || activity.stopping || activity.session.status === "running" ||
      activity.subagents.some(child => child.pending || child.status === "running")));
}

export function ownsActivity(id: string, activity: SessionActivity) {
  const ref = stored(id);
  return ref?.id === activity.session.id &&
    conversationKey(ref) === conversationKey(activity.session) &&
    localStorage.getItem(conversationKey(ref)) === id;
}

function saveActivity(project: string | undefined, activity: SessionActivity) {
  saveTaskCheckpoint(project, activity.session, activity.task,
    activity.session.status === "running" || activity.subagents.some(c =>
      c.pending || c.status === "running"), activity.waiting);
}

// React can replace a watcher while a native mount is already in flight.
// Give the mount its own deadline and recheck ownership for every subscriber.
const mounts = new Map<string, ReturnType<typeof recoverNativeSession>>();

// Never create a new conversation to stand in for a missing background task.
async function reconnectTask(ref: Chat, project: string | undefined, signal: AbortSignal, owns: () => boolean) {
  const config = await workspaceAgentConfig(signal);
  if (ref.cwd !== config.cwd && (!project || config.worktrees?.[ref.cwd] !== project)) return;
  const native = (await harnessClient.listSessions({signal})).find(item =>
    conversationKey(item) === conversationKey(ref));
  if (!native || native.availability === "occupied" || signal.aborted || !owns()) return;
  const key = conversationKey(ref);
  let mount = mounts.get(key);
  if (!mount) {
    const target = native.resourceId ? {...ref, id:native.resourceId} : ref;
    mount = recoverNativeSession(harnessClient, target, ref.cwd, AbortSignal.timeout(10000))
      .finally(() => mounts.delete(key));
    mounts.set(key, mount);
  }
  const session = await mount;
  if (!signal.aborted && owns()) return session;
}

// Keep a bounded number of requests in flight, but give each conversation
// its own deadline. A slow host must not delay the other rows or their alerts.
function watchTasks<T>(items: T[], cached: (item:T) => BackgroundTask | undefined,
  read: (item:T, previous:BackgroundTask | undefined, signal:AbortSignal) => Promise<BackgroundTask | undefined>,
  publish: (rows:BackgroundTask[]) => void, parked: boolean) {
  const controller = new AbortController();
  const {signal} = controller;
  const slots = items.map(item => ({item, row:cached(item), due:0, busy:false, failures:0}));
  const render = () => publish(slots.flatMap(slot => slot.row ? [slot.row] : []));
  if (!slots.length) {
    render();
    return;
  }
  let timer: ReturnType<typeof setTimeout>;
  let running = 0;
  function pump() {
    clearTimeout(timer);
    if (signal.aborted || (document.hidden && !enabledNotifications())) return;
    while (running < 3) {
      const slot = slots.reduce<(typeof slots)[number] | undefined>((first, candidate) =>
        !candidate.busy && candidate.due < (first?.due ?? Infinity) ? candidate : first, undefined);
      if (!slot) return;
      const delay = slot.due - Date.now();
      if (delay > 0) {
        timer = setTimeout(pump, delay);
        return;
      }
      running++;
      slot.busy = true;
      slot.due = Infinity;
      const request = AbortSignal.any([signal, AbortSignal.timeout(parked ? 10000 : 8000)]);
      const previous = slot.row;
      void read(slot.item, previous, request).then(row => {
        slot.row = row;
        slot.failures = 0;
        const a = row?.activity;
        const live = a && (a.waiting || a.session.status !== "idle" ||
          a.subagents.some(child => child.pending || child.status === "running"));
        const interval = live ? (parked ? (document.hidden ? 6000 : 1800) :
          (document.hidden ? 10000 : 3500)) : parked ? Infinity : 20000;
        slot.due = Math.min(slot.due, Date.now() + interval);
      }, () => {
        const saved = cached(slot.item);
        slot.row = slot.row && saved && slot.row.activity.session.id === saved.activity.session.id &&
          conversationKey(slot.row.activity.session) === conversationKey(saved.activity.session)
          ? {...slot.row, offline:true} : saved;
        const backoff = Math.min(20000, 1500 * 2 ** Math.min(4, slot.failures++));
        slot.due = Math.min(slot.due, Date.now() + backoff);
      }).finally(() => {
        running--;
        slot.busy = false;
        if (!signal.aborted) {
          if (slot.row !== previous) render();
          pump();
        }
      });
    }
  }
  function wake() {
    for (const slot of slots) {
      slot.due = 0;
      slot.failures = 0;
    }
    pump();
  }
  function controlled(event:Event) {
    for (const slot of slots)
      if (slot.row?.activity.session.id === (event as CustomEvent).detail) slot.due = 0;
    pump();
  }
  const show = () => { if (!document.hidden) pump(); };
  const stopWake = onWorkspaceWake(wake);
  window.addEventListener("fq-task-control", controlled);
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", show);
  render();
  pump();
  return () => {
    controller.abort();
    clearTimeout(timer);
    stopWake();
    window.removeEventListener("fq-task-control", controlled);
    window.removeEventListener("online", wake);
    document.removeEventListener("visibilitychange", show);
  };
}

export function useBackgroundTasks(projects: ProjectInfo[], current?: string, disabled = false) {
  const [rows, setRows] = useState<BackgroundTask[]>([]);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const storage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith("fq-agent-session-v1")) refresh(n => n + 1);
    };
    window.addEventListener("storage", storage);
    return () => window.removeEventListener("storage", storage);
  }, []);
  useEffect(() => {
    if (disabled) return;
    return watchTasks(projects.filter(p => p.id !== current && stored(p.id)), project => {
      const ref = stored(project.id);
      const activity = ref && savedActivity(project.id, ref);
      if (activity) return {project, activity, offline:true};
    }, async (project, previous, signal) => {
      const id = project.id;
      const ref = stored(id);
      if (!ref || localStorage.getItem(conversationKey(ref)) !== id) return;
      let activity: SessionActivity;
      try {
        activity = await harnessClient.sessionActivity(ref.id, {signal});
      } catch (error) {
        if (!(error instanceof FlagQaiApiError) || error.code !== "session_not_found" ||
            !previous || !ownsActivity(id, previous.activity)) throw error;
        const prior = previous.activity;
        if (prior.session.status === "idle" && prior.task?.outcome === "completed" && !ref.cwd.includes("/.git/flagqai-worktrees/") && !prior.task.team && !prior.waiting &&
            !prior.subagents.some(child => child.pending || child.status === "running")) throw error;
        // The foreground owner must rebind any unconfirmed delivery first.
        if (readPendingDelivery(sessionStorage, id)?.session === ref.id) throw error;
        const session = await reconnectTask(ref, id, signal, () => ownsActivity(id, prior));
        if (!session) throw error;
        remember(session, id);
        activity = await harnessClient.sessionActivity(session.id, {signal});
      }
      signal.throwIfAborted();
      if (!ownsActivity(id, activity)) return;
      if (activity.waiting || activity.subagents.length ||
          ["running", "requires-action"].includes(activity.session.status) || activity.task) {
        saveActivity(id, activity);
        return {project, activity, offline:false};
      }
    }, setRows, false);
  }, [projects, current, disabled, revision]);
  return disabled ? [] : rows.filter(row => row.project.id !== current && projects.some(p => p.id === row.project.id));
}

// Persist native references across restarts. Never replay prompts or approval decisions.
type Chat = import("../state/agent-recovery").SessionReference & { title?: string; recentOnly?: boolean };
const unsaved = new Map<string, Chat[]>();
const chatKey = (project?: string) => "fq-background-chats-v1:" + (project ?? "");
function writeChats(project: string | undefined, items: Chat[]) {
  const key = chatKey(project);
  try {
    if (items.length) localStorage.setItem(key, JSON.stringify(items));
    else localStorage.removeItem(key);
    sessionStorage.removeItem(key);
    unsaved.delete(key);
  } catch {
    // A full tab store must not strand the new native resource after opening.
    unsaved.set(key, items);
  }
}
function readChats(project?: string): Chat[] {
  try {
    const items = unsaved.get(chatKey(project)) ?? JSON.parse(localStorage.getItem(chatKey(project)) ?? sessionStorage.getItem(chatKey(project)) ?? "[]");
    return items.filter((item: Chat) =>
      item?.id && item.sessionId && item.backendId && item.cwd &&
      localStorage.getItem(conversationKey(item)) === (project ?? ""));
  } catch { return []; }
}

export function forgetTask(project: string | undefined, ref: Pick<Chat, "cwd" | "backendId" | "sessionId">) {
  forgetCheckpoint(ref);
  writeChats(project, readChats(project).filter(item => conversationKey(item) !== conversationKey(ref)));
  window.dispatchEvent(new Event("fq-task-list"));
}

export function parkChat(project: string | undefined, ref: Chat, title?: string, recentOnly = false) {
  const { id, backendId, sessionId, cwd } = ref;
  // Keep the latest already-finished chat without turning history into a polling queue.
  const others = readChats(project).filter(c => {
    if (conversationKey(c) === conversationKey(ref)) return false;
    if (!recentOnly || !c.recentOnly) return true;
    forgetCheckpoint(c);
    return false;
  });
  writeChats(project, [...others, { id, backendId, sessionId, cwd, title: title?.slice(0, 120), recentOnly }]);
}

export function ownsParkedChat(row: BackgroundTask) {
  const project = row.project.id || undefined;
  const { session } = row.activity;
  return readChats(project).some(chat => chat.id === session.id && conversationKey(chat) === conversationKey(session));
}

export function useBackgroundChats(workspace: ProjectInfo | undefined, current: Chat | null,
  projects: ProjectInfo[], disabled: boolean) {
  const project = workspace?.id;
  const active = current && conversationKey(current);
  const owners = JSON.stringify(projects.map(p => p.id).sort());
  useEffect(() => {
    if (disabled) return;
    try {
      for (const {project:id, ref} of unfinishedChats(new Set(JSON.parse(owners)))) {
        const selected = stored(id);
        if (selected && conversationKey(selected) === conversationKey(ref)) continue;
        if (readPendingDelivery(sessionStorage,id)?.session === ref.id) continue;
        const list = readChats(id);
        if (!list.some(chat => conversationKey(chat) === conversationKey(ref))) writeChats(id,[...list,ref]);
      }
    } catch { /* Fall back to native history if storage is unavailable. */ }
  }, [owners,disabled]);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(n => n + 1);
    const storage = (event: StorageEvent) => { if (!event.key || event.key.startsWith("fq-background-chats-v1:")) update(); };
    window.addEventListener("fq-task-list", update);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("fq-task-list", update);
      window.removeEventListener("storage", storage);
    };
  }, [project]);
  const [rows, setRows] = useState<BackgroundTask[]>([]);
  useEffect(() => {
    if (disabled) return;
    const selectedLocal = !active && stored(project);
    const local = readChats(project).filter(c => conversationKey(c) !== active &&
      (!selectedLocal || conversationKey(c) !== conversationKey(selectedLocal)));
    if (active) writeChats(project, local);
    const chats = local.map(chat => ({ chat, owner: workspace }));
    for (const owner of projects) {
      if (owner.id === project) continue;
      const selected = stored(owner.id);
      for (const chat of readChats(owner.id)) {
        if (selected && conversationKey(selected) === conversationKey(chat)) continue;
        chats.push({ chat, owner });
      }
    }
    const entries = chats.map(({chat,owner}) => ({
      chat, id:owner?.id,
      label:(chat.title || chat.backendId) + " · " + chat.sessionId.slice(0, 6),
      project:owner ?? { id: "", root: chat.cwd, path: "", name: "Scratch" },
    }));
    return watchTasks(entries, ({chat,id,label,project}) => {
      const activity = savedActivity(id,chat);
      if (!activity) return;
      const row = {chat:label, project, activity, offline:true};
      if (ownsParkedChat(row)) return row;
    }, async ({chat,id,label,project}, previous, signal) => {
      const owns = () => readChats(id).some(item => item.id === chat.id &&
        conversationKey(item) === conversationKey(chat));
      let activity: SessionActivity;
      try {
        activity = await harnessClient.sessionActivity(chat.id, {signal});
      } catch (error) {
        if (!(error instanceof FlagQaiApiError) || error.code !== "session_not_found" ||
            (chat.recentOnly && !previous?.activity.waiting && !previous?.activity.task?.team)) throw error;
        const resumed = await reconnectTask(chat, id, signal, owns);
        if (!resumed) throw error;
        const oldId = chat.id;
        chat.id = resumed.id;
        writeChats(id, readChats(id).map(item => item.id === oldId &&
          conversationKey(item) === conversationKey(chat) ? chat : item));
        activity = await harnessClient.sessionActivity(chat.id, {signal});
      }
      signal.throwIfAborted();
      if (!owns()) return;
      if (activity.session.id !== chat.id || conversationKey(chat) !== conversationKey(activity.session))
        throw Error("Session changed");
      saveActivity(id, activity);
      return {chat:label, project, activity, offline:false};
    }, setRows, true);
  }, [project, active, revision, projects, disabled]);
  return useMemo(() => {
    if (disabled) return [];
    const ids = new Set(projects.map(p => p.id));
    return rows.filter(row => (row.project.id === (project ?? "") || ids.has(row.project.id)) &&
      conversationKey(row.activity.session) !== active);
  }, [rows, active, project, projects, disabled]);
}
