import { useEffect, useState } from "react";
import type { SessionActivity } from "../../../../packages/sdk/index.d.ts";
import { FlagQaiApiError } from "../../../../packages/sdk/index.mjs";
import { harnessClient, workspaceAgentConfig } from "../api/harness";
import { conversationKey, recoverNativeSession, remember, stored } from "../state/agent-recovery";
import type { ProjectInfo } from "../state/project-workspace";

export type BackgroundTask = {
  project: ProjectInfo;
  activity: SessionActivity;
  offline: boolean;
};

export function ownsActivity(id: string, activity: SessionActivity) {
  const ref = stored(id);
  return ref?.id === activity.session.id &&
    conversationKey(ref) === conversationKey(activity.session) &&
    localStorage.getItem(conversationKey(ref)) === id;
}

// Resume a lost HTTP binding only for a task already observed in this workspace.
export function useBackgroundTasks(projects: ProjectInfo[], current?: string, disabled = false) {
  const [rows, setRows] = useState<BackgroundTask[]>([]);
  useEffect(() => {
    if (disabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const tracked = new Map<string, BackgroundTask>();
    let timer: ReturnType<typeof setTimeout>;
    let polling = false;
    let scanAt = 0;
    async function refresh() {
      if (signal.aborted || polling) return;
      clearTimeout(timer);
      if (document.hidden) return;
      polling = true;
      const scan = Date.now() >= scanAt;
      if (scan) scanAt = Date.now() + 20000;
      const others = projects.filter(p => p.id !== current && (scan || tracked.has(p.id)));
      for (let i = 0; i < others.length && !signal.aborted; i += 3) {
        await Promise.all(others.slice(i, i + 3).map(async project => {
          const id = project.id;
          const ref = stored(id);
          const previous = tracked.get(id);
          if (!ref) {
            tracked.delete(id);
            return;
          }
          try {
            if (localStorage.getItem(conversationKey(ref)) !== id) {
              tracked.delete(id);
              return;
            }
            const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) };
            let activity: SessionActivity;
            try {
              activity = await harnessClient.sessionActivity(ref.id, options);
            } catch (error) {
              if (!(error instanceof FlagQaiApiError) || error.code !== "session_not_found" ||
                  !previous || !ownsActivity(id, previous.activity)) throw error;
              const config = await workspaceAgentConfig(options.signal);
              const session = await recoverNativeSession(harnessClient, ref, config.cwd, options.signal);
              if (signal.aborted || !ownsActivity(id, previous.activity)) return;
              remember(session, id);
              activity = await harnessClient.sessionActivity(session.id, options);
            }
            if (signal.aborted) return;
            const relevant = activity.waiting || activity.subagents.length ||
              ["running", "requires-action"].includes(activity.session.status) ||
              ["error", "interrupted", "aborted"].includes(activity.task?.outcome ?? "") ||
              (previous?.activity.session.id === ref.id && activity.task?.outcome);
            if (relevant && ownsActivity(id, activity))
              tracked.set(id, { project, activity, offline: false });
            else tracked.delete(id);
          } catch {
            if (previous && previous.activity.session.id === ref.id)
              tracked.set(id, { ...previous, offline: true });
            else tracked.delete(id);
          }
        }));
      }
      polling = false;
      if (signal.aborted) return;
      setRows(previous => tracked.size || previous.length ? [...tracked.values()] : previous);
      timer = setTimeout(refresh, tracked.size ? 3500 : 20000);
    }
    void refresh();
    window.addEventListener("online", refresh);
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith("fq-agent-session-v1")) {
        scanAt = 0;
        void refresh();
      }
    };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [projects, current, disabled]);
  return disabled ? [] : rows.filter(row => row.project.id !== current && projects.some(p => p.id === row.project.id));
}
