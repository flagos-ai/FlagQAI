import { useEffect, useState } from "react";
import type { SessionResource } from "../../../../packages/sdk/index.d.ts";
import { sourceControlRequest } from "../api/source-control";
import type { BackgroundTask } from "./useBackgroundTasks";
import { turnScope } from "./useTurnChanges";

type FileOverlap = { path: string; sessions: string[] };
type Report = { files: FileOverlap[]; pending: boolean; incomplete: boolean };
export type EditOverlaps = { files: FileOverlap[]; incomplete: boolean; names: Map<string, string> };

export function useEditOverlaps(project: string | undefined, current: SessionResource | null,
  chats: BackgroundTask[], revision: string, currentName: string): EditOverlaps {
  const participants = chats.filter(row => !row.offline && row.project.id === project);
  const names = new Map(participants.map(row => [turnScope(row.activity.session), row.chat || row.project.name]));
  const directories = new Set(participants.map(row => row.activity.session.cwd));
  if (current) {
    names.set(turnScope(current), currentName);
    directories.add(current.cwd);
  }
  const enabled = !!project && directories.size > 1;
  const query = enabled ? JSON.stringify([...names.keys()].sort()) : "";
  const activity = enabled ? JSON.stringify(participants.map(({ activity: a }) =>
    [a.task?.messageId, a.task?.outcome, a.session.status])) : "";
  const [result, setResult] = useState<{ key: string; report: Report }>();
  const key = JSON.stringify([project, query, revision, activity]);
  useEffect(() => {
    if (!query || !project) return;
    const controller = new AbortController();
    const sessions = JSON.parse(query) as string[];
    let timer: ReturnType<typeof setTimeout>;
    let busy = false;
    const scan = async () => {
      clearTimeout(timer);
      if (busy || document.hidden || controller.signal.aborted) return;
      busy = true;
      try {
        const report = await sourceControlRequest<Report>(project, "turn-overlaps",
          { sessions: sessions.slice(0, 64) },
          AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
        if (controller.signal.aborted) return;
        if (sessions.length > 64) report.incomplete = true;
        setResult({ key, report });
        if (report.pending) timer = setTimeout(scan, 3000);
      } catch {
        if (controller.signal.aborted) return;
        setResult({ key, report: { files: [], pending: false, incomplete: true } });
        timer = setTimeout(scan, 15000);
      } finally { busy = false; }
    };
    void scan();
    document.addEventListener("visibilitychange", scan);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", scan);
    };
  }, [key, query, project]);
  const report = result?.key === key ? result.report : undefined;
  return { files: report?.files ?? [], incomplete: !!report?.incomplete, names };
}
