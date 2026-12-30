import { useEffect, useState } from "react";
import type { SessionCatalogResource, TaskRecord } from "../../../../packages/sdk/index.d.ts";
import { conversationKey } from "../state/agent-recovery";
import type { ProjectInfo } from "../state/project-workspace";
import { sourceControlRequest } from "../api/source-control";
import { CheckResults } from "./AgentTaskUsage";
import { useLocale } from "./Locale";

export type HistoryTarget = {
  session: SessionCatalogResource;
  task: TaskRecord;
  project?: ProjectInfo;
  action: "continue" | "fork";
};

function Files({ project, session, task }: Omit<HistoryTarget,"action">) {
  const {chinese: cn} = useLocale();
  const [paths, setPaths] = useState<string[]>();
  useEffect(() => {
    if (!project) return;
    const controller = new AbortController();
    sourceControlRequest<{paths:string[]}>(project.id, "turn-show", {
      session: JSON.stringify([session.backendId, session.sessionId]), message: task.messageId, pathsOnly: true,
    }, controller.signal).then(data => setPaths(data.paths)).catch(() => {});
    return () => controller.abort();
  }, [project?.id, session.backendId, session.sessionId, task.messageId]);
  if (!paths?.length) return null;
  return <details className="fq-task-scope">
    <summary>{cn ? "更改的文件" : "Changed files"} · {paths.length}</summary>
    <ul>{paths.map(path => <li key={path}>{path}</li>)}</ul>
  </details>;
}

export function TaskHistory({sessions, projects, query, current, disabled, open}: {
  sessions: SessionCatalogResource[];
  projects: ProjectInfo[];
  query: string;
  current?: string;
  disabled: boolean;
  open: (target: HistoryTarget) => void;
}) {
  const {chinese: cn, language} = useLocale();
  const [status, filter] = useState("");
  const [selected, select] = useState("");
  const [limit, more] = useState(30);
  const names: Record<string,string> = cn ? {
    running:"运行中", waiting:"等待审批", completed:"已完成", failed:"失败", interrupted:"已中断",
    unverified:"待核实", "allow-once":"允许一次", "allow-always":"始终允许", rejected:"已拒绝", cancelled:"已取消",
  } : {
    running:"Running", waiting:"Awaiting approval", completed:"Completed", failed:"Failed", interrupted:"Interrupted",
    unverified:"Unverified", "allow-once":"Allowed once", "allow-always":"Always allowed", rejected:"Rejected", cancelled:"Cancelled",
  };
  const rows = sessions.flatMap(session => {
    let owner;
    try { owner = localStorage.getItem(conversationKey(session)); } catch { return []; }
    const project = projects.find(p => p.id === owner);
    if (!project && !(owner === "" && !current)) return [];
    const title = project?.name ?? (cn ? "草稿" : "Scratch");
    return (session.tasks ?? []).flatMap(task => {
      const state = task.state === "error" ? "failed" : task.state === "aborted" ? "interrupted" : task.state;
      if (status && state !== status) return [];
      const text = [title, project?.path, session.title, session.backendId, session.sessionId,
        task.turn, ...task.steps.map(s => s.name), ...task.checks?.recent.map(c => c.name) ?? []].join(" ").toLocaleLowerCase();
      if (!query.trim().toLocaleLowerCase().split(/\s+/).every(word => text.includes(word))) return [];
      return [{project, session, task, title, state, key:JSON.stringify([conversationKey(session),task.messageId,task.turn])}];
    });
  }).sort((a,b) => b.task.startedAt - a.task.startedAt);
  return <>
    <div className="fq-history-groups">
      <select aria-label={cn ? "任务状态" : "Task status"} value={status} onChange={e => filter(e.target.value)}>
        <option value="">{cn ? "全部状态" : "All statuses"}</option>
        {["running","waiting","completed","failed","interrupted","unverified"].map(name =>
          <option key={name} value={name}>{names[name]}</option>)}
      </select>
    </div>
    <div className="fq-history-list fq-task-history" role="region" aria-label={cn ? "任务历史" : "Task history"}>
      {!disabled && !rows.length && <p role="status">{cn ? "没有匹配的任务" : "No matching tasks"}</p>}
      {rows.slice(0, limit).map(({project, session, task, title, state, key}) => {
        const locked = disabled || session.availability === "occupied";
        const live = state === "running" || state === "waiting";
        return <section key={key}>
          <button type="button" className="fq-turn-toggle" aria-expanded={selected === key}
            onClick={() => select(selected === key ? "" : key)}>
            <span><strong>{session.title}</strong><small>{title} · {cn ? "轮次 " : "Turn "}{task.turn} · {new Date(task.startedAt).toLocaleString(language)}</small></span>
            <span>{names[state] ?? state}</span>
          </button>
          {selected === key && <div className="fq-turn-events">
            {task.truncated && <span>{cn ? "最近 64 项" : "Latest 64 events"}</span>}
            <ol>
              <li>{cn ? "开始" : "Started"}</li>
              {task.steps.map((s,i) => <li key={i}>
                {s.kind === "approval" && (cn ? "审批 · " : "Approval · ")}{s.name}
                <span>{names[s.state] ?? s.state}</span>
                {s.time !== undefined && <time>{new Date(s.time).toLocaleTimeString(language)}</time>}
              </li>)}
              {task.endedAt !== undefined && <li>{names[state] ?? state}<time>{new Date(task.endedAt).toLocaleTimeString(language)}</time></li>}
            </ol>
            {task.checks && <CheckResults checks={task.checks}/>}
            <Files project={project} session={session} task={task}/>
            <div className="fq-turn-actions">
              <button disabled={locked} onClick={() => open({project, session, task, action:"continue"})}>
                {live ? (cn ? "打开会话" : "Open chat") : (cn ? "继续任务" : "Continue task")}
              </button>
              {!!task.anchor && !live && session.actions?.fork !== false && session.cwd && <button disabled={locked}
                onClick={() => open({project, session, task, action:"fork"})}>{cn ? "从此消息派生" : "Fork from message"}</button>}
            </div>
          </div>}
        </section>;
      })}
      {limit < rows.length && <button onClick={() => more(limit + 30)}>{cn ? "更多" : "Show more"}</button>}
    </div>
  </>;
}
