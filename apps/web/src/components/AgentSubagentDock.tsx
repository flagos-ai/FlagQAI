import { BudgetNotice } from "./TaskBudget";
import { CheckResults, AgentTaskUsage, ElapsedLabel, UsageRow } from "./AgentTaskUsage";
import { TaskChanges, useTaskChanges, type CurrentChat } from "./TaskChanges";
import { ownsParkedChat, ownsActivity, type BackgroundTask } from "../hooks/useBackgroundTasks";
import { harnessClient } from "../api/harness";
import { useState, type Ref } from "react";
import type { SessionActivity, SessionTodoItem, TeamProgress } from "../../../../packages/sdk/index.d.ts";
import type { AgentView } from "../state/agent-view";
import { teamReview, childRunning, type ChildActivity } from "../state/agent-progress";
import { AgentProgress } from "./AgentProgress";
import { createPortal } from "react-dom";
import { useLocale } from "./Locale";

function focusPanel(panel: HTMLElement | null) {
  panel?.focus({ preventScroll: true });
}

function LastKnown({ activity }: { activity: SessionActivity }) {
  const { chinese, t } = useLocale();
  const outcome = activity.task?.outcome;
  const state = activity.waiting ? t("Needs input") :
    activity.session.status === "running" || activity.subagents.some(childRunning) ? t("Running") :
    outcome === "completed" ? t("Completed") : outcome === "error" ? t("Failed") :
    outcome ? t("Interrupted") : activity.task ? (chinese ? "未结束" : "Unfinished") : undefined;
  return <span role="status">{state ? (chinese ? "上次状态 · " : "Last known · ") + state :
    (chinese ? "连接中断" : "Disconnected")}</span>;
}

export function AgentSubagentDock({
  projectUsage, checkpoint, retryTeam, view, host, anchor, setAnchor, empty, lastActivity, waiting: currentWaiting, stopCurrent, continueCurrent,
  children,
  todos = [],
  sessionId,
  buttonRef,
  background = [],
  editOverlaps,
  currentChat,
  currentUsage,
  openProject, reviewCurrent, restoreCurrent,
}: {
  projectUsage?: React.ReactNode;
  checkpoint?: TeamProgress;
  retryTeam?: (id: string) => void;
  view?: AgentView;
  host: React.RefObject<HTMLDivElement | null>;
  anchor?: HTMLButtonElement;
  setAnchor: (anchor?: HTMLButtonElement) => void;
  empty: boolean;
  lastActivity?: SessionActivity;
  waiting?: boolean;
  stopCurrent?: () => void;
  continueCurrent?: () => void;
  children: ChildActivity[];
  todos?: SessionTodoItem[];
  sessionId?: string;
  background?: BackgroundTask[];
  editOverlaps?: import("../hooks/useEditOverlaps").EditOverlaps;
  currentChat?: CurrentChat;
  currentUsage?: React.ComponentProps<typeof AgentTaskUsage>;
  reviewCurrent?: (message: string, path: string) => void;
  restoreCurrent?: (message: string) => void;
  openProject?: (path: string, resume?: BackgroundTask) => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const { t, chinese } = useLocale();
  const reports = teamRows(checkpoint, view);
  const incomplete = reports?.some(row => row.status !== "completed");
  const count = children.filter(childRunning).length;
  const overlap = children.some(child => child.overlap?.length);
  const retryable = children.some(child => child.control?.action === "retry");
  const attention = overlap ? t("Overlapping edits") : retryable ? t("Retry subagent") : "";
  const completed = todos.filter(item => item.status === "completed").length;
  const taskLabel = todos.length ? t("Tasks") + " " + completed + "/" + todos.length : "";
  const childLabel = chinese ? count + " 个子智能体运行中" : count
    ? `${count} subagent${count === 1 ? "" : "s"} running`
    : "No subagents running";
  const chats = background.filter(row => row.chat);
  const verified = chats.filter(row => !row.offline);
  const changes = useTaskChanges(!!anchor, background, currentChat);
  const waiting = (row: BackgroundTask) => !row.offline && row.activity.waiting;
  const incompleteTeam = (row: BackgroundTask) => row.activity.team?.tasks.some(task => task.status !== "completed");
  const rank = (row: BackgroundTask) => row.offline ? 4 : waiting(row) ? 0 :
    !row.activity.task?.outcome || row.activity.subagents.some(childRunning) ? 1 :
    row.activity.task.outcome === "completed" && !incompleteTeam(row) ? 3 : 2;
  const ordered = [...background].sort((a, b) => rank(a) - rank(b) ||
    (b.activity.task?.startedAt ?? 0) - (a.activity.task?.startedAt ?? 0));
  const attentionCount = background.filter(waiting).length;
  const failed = verified.filter(row => row.activity.task?.outcome === "error").length;
  const interrupted = verified.filter(row => ["interrupted", "aborted"].includes(row.activity.task?.outcome ?? "")).length;
  const completedChats = verified.filter(row => row.activity.task?.outcome === "completed" && !incompleteTeam(row) &&
    !row.activity.subagents.some(childRunning)).length;
  const shared = editOverlaps?.files.length ?? 0;
  const sharedLabel = shared ? (chinese ? "重叠文件 " : "Shared files ") + shared : "";
  const projects = [
    background.length > chats.length && (chinese ? "后台项目 " : "Background projects ") + (background.length - chats.length),
    chats.length > 0 && (chinese ? "后台会话 " : "Background chats ") + chats.length,
    sharedLabel,
    background.some(row => !row.offline && row.activity.budget && row.activity.budget.state !== "tracking")
      && (chinese ? "预算提醒" : "Budget alert"),
    attentionCount ? (chinese ? "待确认 " : "Needs input ") + attentionCount
      : failed ? t("Failed") + " " + failed : interrupted ? t("Interrupted") + " " + interrupted : completedChats ? t("Completed") + " " + completedChats : "",
  ].filter(Boolean).join(" · ");
  const solo = (currentUsage || lastActivity) && !children.length && !todos.length && !projects;
  const outcome = currentUsage?.task?.outcome;
  const paused = !currentUsage?.running && outcome && outcome !== "completed" &&
    currentUsage?.task?.userSeq !== undefined ? view?.progress?.[currentUsage.task.userSeq]?.todos : undefined;
  const currentState = lastActivity ? (chinese ? "待核实" : "Unverified") : currentWaiting ? t("Needs input") : currentUsage?.running || count > 0 ? t("Running") :
    outcome === "completed" && incomplete ? (chinese ? "部分任务未完成" : "Incomplete") :
    outcome === "completed" ? t("Completed") : outcome === "error" ? t("Failed") :
    outcome ? t("Interrupted") : t("Tasks");
  const label = solo ? t("Tasks") + " · " + currentState : [taskLabel, !count && attention ? attention : children.length || (!todos.length && !projects) ? childLabel : "", projects].filter(Boolean).join(" · ");
  const current = todos.find(item => item.status === "in_progress");
  return (
    <>
      {!empty && <div className="fq-agent-subagent-dock">
        <button
          ref={buttonRef}
          type="button"
          className={"fq-subagent-indicator " + (count || current ? "active" : "idle")}
          data-overlap={shared > 0 || undefined}
          aria-label={label}
          title={current ? label + " · " + current.content : label}
          aria-expanded={!!anchor}
          aria-controls={anchor ? "fq-task-center" : undefined}
          disabled={!checkpoint && !lastActivity && !currentUsage && !children.length && !todos.length && !background.length}
          onClick={event => setAnchor(anchor ? undefined : event.currentTarget)}
        >
          {solo ? label : taskLabel}
          {projects && <span>{projects}</span>}
          {!count && attention && <span>{attention}</span>}
          {children.length > 0 && <span className="fq-subagent-status-dot" aria-hidden="true" />}
          {count > 0 && <span aria-hidden="true">{count}</span>}
        </button>
      </div>}
      {anchor && host.current && createPortal(
          <section id="fq-task-center" className="fq-subagent-dock-details" role="region"
            aria-label={chinese ? "任务中心" : "Task center"} tabIndex={-1}
            ref={focusPanel}
            onKeyDown={event => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              setAnchor(undefined);
              anchor.focus({ preventScroll: true });
            }}>
            <header>
              <strong>{chinese ? "任务中心" : "Task center"}</strong>
              <button type="button" aria-label={chinese ? "收起任务中心" : "Collapse task center"}
                onClick={() => { setAnchor(undefined); anchor.focus({ preventScroll: true }); }}>×</button>
            </header>
            {projectUsage}
            {empty && <div className="fq-task-empty">{chinese ? "暂无任务" : "No tasks yet"}</div>}
            {editOverlaps && shared > 0 && (
              <section className="fq-edit-overlap" aria-label={sharedLabel}>
                <strong>{sharedLabel}</strong>
                <ul>{editOverlaps.files.map(({ path, sessions }) => (
                  <li key={path}>
                    <code>{path}</code>
                    <div>{sessions.map(session => editOverlaps.names.get(session)).join(" · ")}</div>
                  </li>
                ))}</ul>
              </section>
            )}
            {editOverlaps?.incomplete && <div className="fq-task-scope" role="status">
              {chinese ? "部分文件未能检查" : "Overlap check incomplete"}
            </div>}
            {ordered.map(row => (
              <ProjectTask key={JSON.stringify([row.project.id, row.activity.session.id, row.activity.task?.turn])}
                row={row} open={openProject && ((path, resume) => {
                  setAnchor(undefined);
                  openProject(path, resume);
                })} changes={changes} />
            ))}
            {lastActivity && <section className="fq-background-project">
              <header><strong>{chinese ? "当前会话" : "Current chat"}</strong>
                <LastKnown activity={lastActivity} />
              </header>
            </section>}
            {(checkpoint || currentUsage || (currentChat && changes(currentChat.project, currentChat.session) !== undefined)) &&
              <section className="fq-background-project">
                <header><strong>{chinese ? "当前会话" : "Current chat"}</strong>
                  <span>{currentState}</span>
                  {stopCurrent && <button onClick={stopCurrent}>{chinese ? "停止" : "Stop"}</button>}
                  {continueCurrent && <button onClick={() => { setAnchor(undefined); continueCurrent(); }}>
                    {t("Continue task")} →
                  </button>}
                </header>
                {currentUsage && <AgentTaskUsage key={currentUsage.task?.turn} {...currentUsage} />}
                <TeamResults reports={reports} checkpoint={checkpoint} usage={currentUsage?.usage}
                  retryTeam={retryTeam && (id => { setAnchor(undefined); retryTeam(id); })} />
                {currentChat && <TaskChanges summary={changes(currentChat.project, currentChat.session)} message={currentChat.message}
                  onRestore={restoreCurrent && outcome && !currentChat.live && !currentUsage?.running && !lastActivity
                    ? message => { setAnchor(undefined); restoreCurrent(message); } : undefined}
                  onReview={reviewCurrent && ((message, path) => {
                    setAnchor(undefined);
                    reviewCurrent(message, path);
                  })} />}
              </section>}
            {!lastActivity && <AgentProgress active={!paused} expanded todos={paused ?? todos} children={children} sessionId={sessionId} />}
          </section>, host.current
      )}
    </>
  );
}

function ProjectTask({ row, open, changes }: { changes: ReturnType<typeof useTaskChanges>; row: BackgroundTask; open?: (path: string, resume?: BackgroundTask) => void }) {
  const { chinese: cn, t } = useLocale();
  const [stop, setStop] = useState<"pending" | "failed">();
  const { project, offline, activity } = row;
  const { task, session, waiting, stopping, subagents, todos } = activity;
  const live = ["running", "requires-action"].includes(session.status);
  const retry = session.status === "idle" && !waiting && !stopping &&
    !subagents.some(child => child.pending || child.status === "running") && ["error", "aborted", "interrupted"].includes(task?.outcome ?? "");
  const team = activity.team;
  const incomplete = team?.tasks.some(item => item.status !== "completed");
  const canRetry = open && team && !team.active && !live && !stopping && !waiting && !!task?.outcome &&
    !subagents.some(child => child.pending || childRunning(child));
  const label = offline ? (cn ? "连接中断" : "Disconnected")
    : stopping || (live && stop === "pending") ? t("Stopping…")
    : waiting ? (cn ? "等待确认" : "Needs input")
    : live || subagents.some(childRunning) ? t("Running")
    : retry ? t("Continue task") : incomplete ? (cn ? "部分任务未完成" : "Incomplete") : task?.outcome === "completed" ? t("Completed") : t("Tasks");
  async function cancel() {
    if (!task || !live || offline || stop === "pending") return;
    setStop("pending");
    try {
      if (!(row.chat ? ownsParkedChat(row) : ownsActivity(project.id, activity))) throw Error();
      const receipt = await harnessClient.cancelSession(session.id,
        { cause: "user", expectedTurn: task.turn }, { signal: AbortSignal.timeout(10000) });
      if (receipt.outcome !== "confirmed") setStop("failed");
      window.dispatchEvent(new CustomEvent("fq-task-control", { detail: session.id }));
    } catch { setStop("failed"); }
  }
  return (
    <section className="fq-background-project" aria-label={row.chat || project.name}>
      <header>
        <button disabled={!open} title={project.root} onClick={() => open?.(project.path, row.chat ? row : undefined)}>
          {row.chat && project.name ? project.name + " / " + row.chat : project.name}
        </button>
        {offline ? <LastKnown activity={activity} /> : retry
          ? <><span>{task?.outcome === "error" ? t("Failed") : t("Interrupted")}</span>
              <button disabled={!open} onClick={() => open?.(project.path, { ...row, continueTurn: true })}>{label} →</button></>
          : waiting
            ? <button className="fq-task-waiting" disabled={!open}
                onClick={() => open?.(project.path, row.chat ? row : undefined)}>{label} →</button>
            : <span role="status">{label}</span>}
        {!offline && live && task && !task.outcome && (
          <button disabled={stopping || stop === "pending"} onClick={() => void cancel()}>
            {cn ? "停止" : "Stop"}
          </button>
        )}
      </header>
      {live && stop === "failed" && <div role="alert">{cn ? "未确认停止，请核对任务状态" : "Stop unconfirmed. Check task status."}</div>}
      {!offline && <BudgetNotice reading={activity.budget} />}
      {!offline && <AgentTaskUsage task={task} running={live} budget={activity.budget} usage={activity.usage} sessionUsage={activity.sessionUsage} />}
      {!offline && team && <TeamResults reports={teamRows(team)} checkpoint={team} usage={activity.usage}
        retryTeam={canRetry ? id => open(project.path, { ...row, retryWorker: id }) : undefined} />}
      {!offline && <TaskChanges summary={changes(project.id, session)} message={task?.messageId}
        onReview={open && ((message, path) => open(project.path, { ...row, review: { message, path } }))} />}
      {!offline && <AgentProgress active={live} todos={todos} children={subagents} sessionId={session.id} />}
    </section>
  );
}


function teamRows(checkpoint?: TeamProgress, view?: AgentView) {
  return checkpoint?.tasks.map(task => ({
    ...task,
    role: ({inspect:"Analyst", implement:"Developer", test:"Test author", verify:"Verifier", review:"Reviewer"} as Record<string, string>)[task.kind] ?? task.kind,
  })) ?? (view && teamReview(view));
}

function TeamResults({reports, checkpoint, usage, retryTeam}: {
  reports: ReturnType<typeof teamRows>;
  checkpoint?: TeamProgress;
  usage?: SessionActivity["usage"];
  retryTeam?: (id: string) => void;
}) {
  const {t, chinese} = useLocale();
  if (!reports?.length) return null;
  return (
    <div className="fq-task-scope" role="group" aria-label={chinese ? "协作结果" : "Team results"}>
      {reports.map(report => {
        const task = checkpoint?.tasks.find(row => row.id === report.id);
        const sample = task?.childId ? usage?.children?.find(item => item.id === task.childId)?.usage : undefined;
        const retry = retryTeam && task && !checkpoint?.active &&
          ["failed", "interrupted", "pending"].includes(task.status) &&
          task.after.every(id => checkpoint?.tasks.some(row => row.id === id && row.status === "completed"));
        const status = {
          running: t("Running"), pending: chinese ? "待执行" : "Pending",
          completed: t("Completed"), failed: t("Failed"), interrupted: t("Interrupted"),
          blocked: chinese ? "已阻塞" : "Blocked",
        }[report.status];
        return (
          <details key={report.id}>
            <summary>{report.role} · {report.id} · {status}</summary>
            {task?.durationMs !== undefined && <ElapsedLabel ms={task.durationMs} />}
            {task?.checks && <CheckResults checks={task.checks} />}
            {sample && <UsageRow name={chinese ? "子任务" : "Worker"} usage={sample} />}
            {!!task?.files && <ul>{task.paths?.map(path => <li key={path}>{path}</li>)}
              {task.files > (task.paths?.length ?? 0) && <li>+{task.files - (task.paths?.length ?? 0)}</li>}
            </ul>}
            {!!task?.after.length && <div>{chinese ? "依赖 " : "After "}{task.after.join(", ")}</div>}
            <div style={{whiteSpace: "pre-wrap", overflowWrap: "anywhere"}}>{report.summary}</div>
            {task?.checkout && report.status !== "running" &&
              <code style={{overflowWrap:"anywhere"}}>{task.checkout}</code>}
            {retry && <button type="button" onClick={() => {
              retryTeam(report.id);
            }}>{task.status === "pending" ? (chinese ? "继续执行" : "Continue task")
              : (chinese ? "重试任务" : "Retry task")}</button>}
          </details>
        );
      })}
    </div>
  );
}
