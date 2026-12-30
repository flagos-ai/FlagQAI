import { useEffect, useState } from "react";
import type { SessionResource } from "../../../../packages/sdk/index.d.ts";
import { sourceControlRequest } from "../api/source-control";
import { turnScope } from "../hooks/useTurnChanges";
import type { BackgroundTask } from "../hooks/useBackgroundTasks";
import { useLocale } from "./Locale";

export type CurrentChat = {
  project: string;
  session: SessionResource;
  message?: string;
  status?: string;
  live?: string;
};
type Summary = {
  session: string;
  message: string;
  worktree?: string;
  paths?: string[];
  status: "pending" | "review" | "reviewed" | "merged" | "restored" | "unchanged";
};
const key = (project: string, session: string) => JSON.stringify([project, session]);

export function useTaskChanges(open: boolean, background: BackgroundTask[], current?: CurrentChat) {
  const targets = background.filter(r => !r.offline && r.project.id).map(r => ({
    project: r.project.id, session: turnScope(r.activity.session),
    message: r.activity.task?.messageId, status: r.activity.task?.outcome,
  }));
  if (current) targets.push({ project: current.project, session: turnScope(current.session),
    message: current.live || current.message, status: current.live ? "pending" : current.status });
  // Activity polling creates fresh objects even when no turn has changed.
  const query = open ? JSON.stringify(targets) : "";
  const [results, setResults] = useState(new Map<string, Summary | null>());
  useEffect(() => {
    if (!query) {
      setResults(previous => previous.size ? new Map() : previous);
      return;
    }
    const controller = new AbortController();
    const groups = new Map<string, string[]>();
    const requested = JSON.parse(query) as typeof targets;
    for (const { project, session } of requested) {
      const sessions = groups.get(project) ?? [];
      sessions.push(session);
      groups.set(project, sessions);
    }
    const batches = [...groups].flatMap(([project, sessions]) => {
      const chunks = [];
      for (let i = 0; i < sessions.length; i += 32)
        chunks.push({ project, sessions: sessions.slice(i, i + 32) });
      return chunks;
    });
    let timer: ReturnType<typeof setTimeout>;
    async function load(attempt: number) {
      const next = new Map<string, Summary | null>();
      let settling = false;
      for (let i = 0; i < batches.length && !controller.signal.aborted; i += 3) {
        await Promise.all(batches.slice(i, i + 3).map(async ({ project, sessions }) => {
          try {
            const { summaries } = await sourceControlRequest<{ summaries: Summary[] }>(
              project, "turn-overview", { sessions },
              AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]));
            for (const item of summaries) {
              next.set(key(project, item.session), item);
              if (item.status === "pending" && requested.some(target =>
                target.project === project && target.session === item.session &&
                target.status && target.status !== "pending")) settling = true;
            }
          } catch {
            for (const session of sessions) next.set(key(project, session), null);
          }
        }));
      }
      if (controller.signal.aborted) return;
      setResults(next);
      // Turn completion and checkpoint capture can race.
      if (settling && attempt < 3) timer = setTimeout(() => void load(attempt + 1), 1200);
    }
    void load(0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query]);
  return (project: string, session: SessionResource) => results.get(key(project, turnScope(session)));
}

export function TaskChanges({ summary, message, onReview, onRestore }: {
  summary?: Summary | null;
  message?: string;
  onRestore?: (message: string) => void;
  onReview?: (message: string, path: string) => void;
}) {
  const { chinese: cn } = useLocale();
  if (summary === undefined) return null;
  if (!summary) return <div className="fq-task-scope">{cn ? "无法读取更改" : "Changes unavailable"}</div>;
  const { status, worktree, paths = [] } = summary;
  const label = {
    pending: cn ? "等待生成差异" : "Diff pending",
    review: worktree ? (cn ? "待合并" : "Awaiting merge") : (cn ? "待审查" : "Needs review"),
    merged: cn ? "已合并" : "Merged",
    unchanged: cn ? "未写入修改" : "No edits applied",
    reviewed: cn ? "已审查" : "Reviewed",
    restored: cn ? "已还原" : "Restored",
  }[status];
  const previous = message && message !== summary.message;
  return (
    <div className="fq-task-scope">
      {previous && (cn ? "上次更改 · " : "Last changes · ")}
      {worktree && <span>Worktree {worktree} · </span>}
      {label}
      {paths.length > 0 && (
        <details>
          <summary>{cn ? paths.length + " 个文件" : paths.length + (paths.length === 1 ? " file" : " files")}</summary>
          <ul>{paths.map(path => (
            <li key={path}>
              <button type="button" disabled={!onReview}
                title={path} aria-label={(cn ? "审查 " : "Review ") + path}
                onClick={() => onReview?.(summary.message, path)}>
                {path}
              </button>
            </li>
          ))}</ul>
          {onRestore && message === summary.message && !worktree &&
            (status === "review" || status === "reviewed") && (
              <button type="button" onClick={() => onRestore(summary.message)}>
                {cn ? "还原本轮…" : "Restore turn…"}
              </button>
            )}
        </details>
      )}
    </div>
  );
}
