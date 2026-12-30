import { TaskHistory, type HistoryTarget } from "./TaskHistory";
import type { ProjectInfo } from "../state/project-workspace";
import { sourceControlRequest } from "../api/source-control";
import { harnessClient } from "../api/harness";
import { forgetTask } from "../hooks/useBackgroundTasks";
import { availableInProject, conversationKey } from "../state/agent-recovery";
import { useLocale } from "./Locale";
import { useRef, useState } from "react";
import type { SessionCatalogResource } from "../../../../packages/sdk/index.d.ts";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { useAgentHistory } from "../hooks/useAgentHistory";
import {
  conversationTree,
  filterSessionHistory,
  sessionResumeBlock,
  historyActionBlock,
} from "../state/agent-history";
import type { AgentConversation } from "../hooks/useAgentConversation";
export function AgentHistory({
  agent, projects, onTask,
  onClose,
}: {
  agent: AgentConversation;
  projects: ProjectInfo[];
  onTask: (target: HistoryTarget) => void;
  onClose: () => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const [archived, setArchived] = useState(false);
  const [mergedRelease, setMergedRelease] = useState<{id:string; paths:string[]; token:string}>();
  const [confirmRelease, setConfirmRelease] = useState("");
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const [tasks, setTasks] = useState(false);
  const history = useAgentHistory(tasks),
    [query, setQuery] = useState(""),
    [selected, setSelected] = useState(""),
    [showTrash, setShowTrash] = useState(false),
    [editing, setEditing] = useState<{
      item: SessionCatalogResource;
      title: string;
    } | null>(null),
    [deleting, setDeleting] = useState<SessionCatalogResource | null>(null);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const search = useRef<HTMLInputElement>(null);
  const switching = !!(saving || agent.busy || agent.sending || agent.stopping || agent.answering || agent.compacting || agent.pendingDelivery);
  const locked =
    switching ||
    agent.view.working ||
    !!Object.keys(agent.view.permissions).length ||
    !!Object.keys(agent.view.questions).length;
  const key = (s: { backendId: string; sessionId: string }) =>
    JSON.stringify([s.backendId, s.sessionId]);
  type Mark = { archived?: boolean; released?: boolean; pinned?: boolean; group?: string };
  const storageKey = "fq-agent-organize-v1:" + agent.cwd;
  const [marks, setMarks] = useState<Record<string, Mark>>(() => {
    try {
      const data = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
      return Object.fromEntries(
        Object.entries<Mark>(data).filter(
          ([, v]) =>
            v &&
            typeof v === "object" &&
            (!v.group || typeof v.group === "string"),
        ),
      );
    } catch {
      return {};
    }
  });
  const [saveError, setSaveError] = useState(false);
  const [group, setGroup] = useState("");
  const [grouping, setGrouping] = useState<{
    id: string;
    value: string;
  } | null>(null);
  function updateMark(id: string, patch: Mark) {
    const next = { ...marks, [id]: { ...marks[id], ...patch } };
    if (!next[id].archived && !next[id].released && !next[id].group && !next[id].pinned) delete next[id];
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaveError(false);
    } catch {
      setSaveError(true);
      return false;
    }
    setMarks(next);
    setGrouping(null);
    if (patch.group !== undefined) setGroup("");
    return true;
  }
  const hidden = new Set(history.trash.map(key)),
    all = filterSessionHistory(history.sessions, "", agent.cwd, agent.worktrees).filter(
      item => availableInProject(item, agent.project),
    );
  const groups = Array.from(
    new Set(
      all
        .map((item) => marks[key(item)]?.group)
        .filter((g): g is string => !!g),
    ),
  ).sort();
  const sessions = filterSessionHistory(all, query, agent.cwd, agent.worktrees)
      .filter(
        (item) =>
          hidden.has(key(item)) === showTrash &&
          (showTrash || !!marks[key(item)]?.archived === archived) &&
          (showTrash || !group || marks[key(item)]?.group === group),
      )
      .sort((a, b) =>
        showTrash
          ? 0
          : Number(!!marks[key(b)]?.pinned) - Number(!!marks[key(a)]?.pinned),
      ),
    tree = conversationTree(sessions, collapsed),
    chosen = tree.find(({item}) => key(item) === selected)?.item;
  async function organize(item: SessionCatalogResource, release = false) {
    if (saving || switching) return;
    setSaving(true);
    setMergedRelease(undefined);
    setProblem("");
    setNotice("");
    try {
      const id = key(item);
      const signal = AbortSignal.timeout(15000);
      const latest = (await harnessClient.listSessions({ signal })).find(entry =>
        conversationKey(entry) === conversationKey(item));
      if (!latest || latest.availability === "occupied" || latest.resourceId !== item.resourceId ||
          (latest.availability === "active" && !latest.resourceId))
        throw Error(cn ? "会话状态已更改，请刷新" : "Session changed. Refresh history.");
      if (latest.resourceId) {
        const activity = await harnessClient.sessionActivity(latest.resourceId, { signal });
        if (conversationKey(activity.session) !== conversationKey(item) ||
            activity.session.status !== "idle" || activity.waiting || activity.stopping ||
            activity.subagents.some(child => child.pending || child.status === "running"))
          throw Error(cn ? "请先完成任务和待确认操作" : "Finish the task and pending decisions first.");
      }
      const automatic = !release && !archived && agent.worktrees.includes(item.cwd);
      if (!release) {
        if (!updateMark(id, { archived: !archived })) return;
        if (!archived) forgetTask(agent.project, item);
        setSelected("");
      }
      if ((!release && !automatic) || !agent.project) return;
      const data = { cwd: item.cwd, backendId: item.backendId, sessionId: item.sessionId, automatic };
      if (localStorage.getItem("fq-receipt-v1:" + conversationKey(item))) {
        if (automatic) return;
        throw Error(cn ? "请先核实待发送的消息" : "Resolve pending message delivery before releasing.");
      }
      const check = await sourceControlRequest<{eligible?:boolean; merged?:string[]; token?:string}>(agent.project, "worktree-check", data, signal)
        .catch(error => {
          // Archiving is independent of reclaiming a clean checkout.
          if (automatic) return {eligible:false, merged:undefined, token:undefined};
          throw error;
        });
      if (automatic && !check.eligible) return;
      if (check.merged?.length && check.token && (mergedRelease?.id !== id || mergedRelease.token !== check.token)) {
        setMergedRelease({id, paths:check.merged, token:check.token});
        return;
      }
      if (latest.resourceId) await harnessClient.disposeSession(latest.resourceId, { signal });
      await sourceControlRequest(agent.project, "worktree-release", {...data, confirmedMerge:check.token}, signal);
      updateMark(id, { archived:true, released:true });
      setNotice(cn ? "已释放工作区，重新打开时将恢复" : "Worktree released. Resuming restores the checkout.");
      await history.refresh();
    } catch (error) {
      setProblem((error as Error).message);
      if (release) await history.refresh();
    } finally {
      setSaving(false);
      setConfirmRelease("");
    }
  }
  const rename = async () => {
    if (
      editing &&
      !historyActionBlock(editing.item, agent.session, locked, "rename") &&
      editing.title.trim() &&
      (await history.rename(editing.item, editing.title))
    )
      setEditing(null);
  };
  return (
    <Modal
      className="fq-agent-history-dialog"
      label="Resume Agent session"
      onClose={onClose}
      initialFocus={search}
    >
      <header>
        <h2>{tr("Conversations")}</h2>
        <CloseButton label="Close session history" onClick={onClose} />
      </header>
      <div className="fq-history-toolbar">
        <nav aria-label="History views">
          <button
            aria-pressed={!tasks && !showTrash && !archived}
            className={!tasks && !showTrash && !archived ? "selected" : ""}
            onClick={() => {
              setTasks(false);
              setArchived(false);
              setShowTrash(false);
              setProblem("");
              setNotice("");
              setSelected("");
              setEditing(null);
            }}
          >
            {tr("History")}
          </button>
          <button aria-pressed={tasks} className={tasks ? "selected" : ""}
            onClick={() => {
              setTasks(true);
              setShowTrash(false);
              setArchived(false);
              setProblem("");
              setNotice("");
              setSelected("");
              setEditing(null);
              setGrouping(null);
              search.current?.focus();
            }}>{cn ? "任务" : "Tasks"}</button>
          <button
            aria-pressed={archived && !showTrash}
            className={archived && !showTrash ? "selected" : ""}
            onClick={() => {
              setTasks(false);
              setArchived(true);
              setShowTrash(false);
              setSelected("");
              setGroup("");
              setEditing(null);
              setGrouping(null);
              setProblem("");
              setNotice("");
            }}
          >
            {cn ? "已归档" : "Archived"}
          </button>
          <button
            aria-pressed={showTrash}
            className={showTrash ? "selected" : ""}
            onClick={() => {
              setTasks(false);
              setShowTrash(true);
              setGrouping(null);
              setGroup("");
              setSelected("");
              setEditing(null);
            }}
          >
            Trash ({all.filter((item) => hidden.has(key(item))).length})
          </button>
        </nav>
        <div className="fq-history-search">
          <label>
            <span className="fq-sr-only">{tasks ? (cn ? "搜索任务" : "Search tasks") : tr("Search conversations")}</span>
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(e) => { setCollapsed(new Set()); setQuery(e.target.value); }}
              placeholder={tasks ? (cn ? "搜索任务" : "Search tasks") : tr("Search conversations")}
            />
          </label>
          <button
            disabled={history.loading || history.mutating}
            onClick={() => void history.refresh()}
          >
            {tr("Refresh history")}
          </button>
        </div>
      </div>
      {archived && chosen && mergedRelease?.id === key(chosen) && <div role="alert" className="fq-task-scope">
        {cn ? "移除已合并的副本，重新打开时恢复初始提交" : "Remove merged copies and reopen at the original commit"}
        <ul>{mergedRelease.paths.map(path => <li key={path}>{path}</li>)}</ul>
      </div>}
      {notice && <div role="status">{notice}</div>}
      {problem && <div role="alert">{problem}</div>}
      {saveError && (
        <p role="alert">
          Cannot save conversation preferences in this browser.
        </p>
      )}
      {!tasks && !showTrash && (
        <div className="fq-history-groups">
          <select
            aria-label="Filter by group"
            value={group}
            onChange={(e) => {
              setGroup(e.target.value);
              setSelected("");
              setGrouping(null);
            }}
          >
            <option value="">All groups</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <datalist id="fq-history-groups">
            {groups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </div>
      )}
      {(history.error || agent.error) && (
        <p role="alert" className="fq-settings-error">
          {history.error || agent.error}
        </p>
      )}
      {history.notice && <p role="status">{history.notice}</p>}
      {history.loading && <p role="status">Loading native session history…</p>}
      {switching && (
        <p role="status">
          Finish the current turn and pending decisions before changing
          conversations.
        </p>
      )}
      {tasks ? <TaskHistory sessions={history.sessions.filter(item => !hidden.has(key(item)) && !marks[key(item)]?.archived)}
        projects={projects} current={agent.project} query={query}
        disabled={switching || history.loading || history.mutating || !!history.error}
        open={target => {onClose(); onTask(target);}} /> : <>
      <div
        className="fq-history-list"
        role={showTrash ? "region" : "radiogroup"}
        aria-label={
          showTrash ? "Trashed conversations" : "Previous Agent conversations"
        }
      >
        {tree.map(({item, depth, key: node, hasBranches}) => {
          const reason = showTrash
              ? "Restore this conversation before resuming."
              : sessionResumeBlock(item, agent.session, switching),
            renameReason = historyActionBlock(
              item,
              agent.session,
              locked,
              "rename",
            ),
            trashReason = historyActionBlock(
              item,
              agent.session,
              locked,
              showTrash ? "restore" : "trash",
            ),
            isEditing = editing && key(editing.item) === key(item);
          return (
            <div
              key={key(item)}
              className="fq-history-row"
              data-selected={selected === key(item)}
              data-depth={depth}
              style={{marginInlineStart: Math.min(depth, 5) * 16}}
            >
              {hasBranches && <button type="button" className="fq-icon-close"
                aria-label={tr("Branches") + " · " + item.title}
                aria-expanded={!collapsed.has(node)}
                onClick={() => {
                  const next = new Set(collapsed);
                  if (next.has(node)) next.delete(node);
                  else next.add(node);
                  setCollapsed(next);
                }}>{collapsed.has(node) ? "▸" : "▾"}</button>}
              <label className={reason ? "unavailable" : ""} title={reason}>
                <input
                  type="radio"
                  name="resume-agent-session"
                  aria-label={
                    item.title + " · " + item.backendId + " · " + item.sessionId
                  }
                  disabled={!!reason || history.loading || history.mutating}
                  checked={selected === key(item)}
                  onChange={() => { setSelected(key(item)); setConfirmRelease(""); setMergedRelease(undefined); setProblem(""); setNotice(""); }}
                />
                <span>
                  <strong>{depth > 0 && <span aria-hidden="true">↳ </span>}{item.title || "Untitled conversation"}</strong>
                  <small>
                    {marks[key(item)]?.group && marks[key(item)].group + " · "}
                    {item.backendId}
                    {item.cwd !== agent.cwd && " · Worktree " + item.cwd.split("/").pop()?.slice(0, 8)}
                    {item.model ? " · " + item.model : ""}
                    {item.branch ? " · " + item.branch : ""}
                  </small>
                  <small>
                    {item.updatedAt
                      ? new Date(item.updatedAt).toLocaleString()
                      : "Update time unavailable"}
                  </small>
                  {reason && <small>{reason}</small>}
                </span>
              </label>
              {grouping?.id === key(item) ? (
                <form
                  className="fq-history-rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    updateMark(grouping.id, { group: grouping.value.trim() });
                  }}
                >
                  <input
                    autoFocus
                    list="fq-history-groups"
                    maxLength={40}
                    aria-label="Group name"
                    placeholder="Leave blank to ungroup"
                    value={grouping.value}
                    onChange={(e) =>
                      setGrouping({ ...grouping, value: e.target.value })
                    }
                  />
                  <button type="button" onClick={() => setGrouping(null)}>
                    {tr("Cancel")}
                  </button>
                  <button type="submit">Save group</button>
                </form>
              ) : isEditing ? (
                <div className="fq-history-rename">
                  <input
                    autoFocus
                    aria-label="Conversation name"
                    maxLength={256}
                    value={editing.title}
                    disabled={history.mutating}
                    onChange={(e) =>
                      setEditing({ ...editing, title: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void rename();
                      }
                    }}
                  />
                  <button
                    disabled={history.mutating}
                    onClick={() => setEditing(null)}
                  >
                    Cancel rename
                  </button>
                  <button
                    disabled={
                      !!renameReason ||
                      history.mutating ||
                      !editing.title.trim()
                    }
                    onClick={() => void rename()}
                  >
                    Save name
                  </button>
                </div>
              ) : (
                <div className="fq-history-actions">
                  {!showTrash && (
                    <>
                      <button
                        aria-pressed={!!marks[key(item)]?.pinned}
                        onClick={() =>
                          updateMark(key(item), {
                            pinned: !marks[key(item)]?.pinned,
                          })
                        }
                      >
                        {marks[key(item)]?.pinned ? "Unpin" : "Pin"}
                      </button>
                      <button
                        onClick={() => {
                          setEditing(null);
                          setGrouping({
                            id: key(item),
                            value: marks[key(item)]?.group ?? "",
                          });
                        }}
                      >
                        Group
                      </button>
                    </>
                  )}
                  <button
                    disabled={
                      !!renameReason || history.mutating || history.loading
                    }
                    title={renameReason}
                    aria-label={"Rename " + item.title}
                    onClick={() => {
                      agent.clearError();
                      setGrouping(null);
                      setEditing({ item, title: item.title });
                    }}
                  >
                    {tr("Rename")}
                  </button>
                  {showTrash ? (
                    <button
                      disabled={!!trashReason || history.mutating}
                      title={trashReason}
                      aria-label={"Restore " + item.title}
                      onClick={() => void history.setTrashed(item, false)}
                    >
                      {tr("Restore")}
                    </button>
                  ) : (
                    <button
                      className="danger-text"
                      disabled={
                        !!trashReason || history.mutating || history.loading
                      }
                      title={trashReason}
                      aria-label={"Delete " + item.title}
                      onClick={() => {
                        agent.clearError();
                        setDeleting(item);
                      }}
                    >
                      {tr("Delete")}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!history.loading && !history.error && !sessions.length && (
          <p>
            {query
              ? "No matching conversations."
              : showTrash
                ? "Trash is empty."
                : archived ? (cn ? "暂无归档会话" : "No archived conversations.")
                : "No saved conversations in this workspace yet."}
          </p>
        )}
      </div>
      <footer>
        <button onClick={onClose}>{tr("Close")}</button>
        {!showTrash && chosen && (
          <button disabled={switching || history.loading || history.mutating} onClick={() => void organize(chosen)}>
            {archived ? (cn ? "取消归档" : "Unarchive") : (cn ? "归档" : "Archive")}
          </button>
        )}
        {!showTrash && archived && chosen && agent.project && agent.worktrees.includes(chosen.cwd) &&
          !marks[key(chosen)]?.released && (
          <button disabled={switching || history.loading || history.mutating}
            onClick={() => mergedRelease?.id === key(chosen) || confirmRelease === key(chosen) ? void organize(chosen, true) : setConfirmRelease(key(chosen))}>
            {mergedRelease?.id === key(chosen) ? (cn ? "确认移除已合并副本" : "Confirm removal of merged copies") : confirmRelease === key(chosen) ? (cn ? "确认释放干净工作区" : "Confirm release of clean worktree")
              : (cn ? "释放工作区" : "Release worktree")}
          </button>
        )}
        {!showTrash && (
          <button
            className="primary"
            disabled={
              !chosen ||
              !!sessionResumeBlock(chosen, agent.session, switching) ||
              history.loading ||
              history.mutating
            }
            onClick={async () => {
              if (chosen && (await agent.choose(chosen))) {
                if (archived || marks[key(chosen)]?.released)
                  updateMark(key(chosen), { archived: false, released: false });
                onClose();
              }
            }}
          >
            {tr("Resume selected session")}
          </button>
        )}
      </footer>
      </>}
      {deleting && (
        <Modal
          className="fq-history-confirm"
          label="Confirm conversation deletion"
          onClose={() => {
            if (!history.mutating) setDeleting(null);
          }}
        >
          <header>
            <h2>Move conversation to Trash?</h2>
            <CloseButton
              label="Cancel deletion"
              onClick={() => setDeleting(null)}
            />
          </header>
          <p>
            <strong>{deleting.title}</strong>
          </p>
          <p>
            This removes the entry from Web History. Its original FlagQAI record
            is preserved, and you can restore it from Trash.
          </p>
          <small>{deleting.sessionId}</small>
          {history.error && (
            <p role="alert" className="fq-settings-error">
              {history.error}
            </p>
          )}
          <footer>
            <button
              disabled={history.mutating}
              onClick={() => setDeleting(null)}
            >
              {tr("Cancel")}
            </button>
            <button
              className="danger-text"
              disabled={
                history.mutating ||
                !!historyActionBlock(deleting, agent.session, locked, "trash")
              }
              onClick={async () => {
                if (await history.setTrashed(deleting, true)) {
                  setDeleting(null);
                  setSelected("");
                }
              }}
            >
              Move to Trash
            </button>
          </footer>
        </Modal>
      )}
    </Modal>
  );
}
