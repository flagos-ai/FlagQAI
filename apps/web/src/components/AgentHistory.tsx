import { availableInProject } from "../state/agent-recovery";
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
  agent,
  onClose,
}: {
  agent: AgentConversation;
  onClose: () => void;
}) {
  const { t: tr } = useLocale();
  const history = useAgentHistory(),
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
  const locked =
    agent.busy ||
    agent.sending ||
    agent.view.working ||
    !!Object.keys(agent.view.permissions).length ||
    !!Object.keys(agent.view.questions).length;
  const key = (s: { backendId: string; sessionId: string }) =>
    JSON.stringify([s.backendId, s.sessionId]);
  type Mark = { pinned?: boolean; group?: string };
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
    if (!next[id].group && !next[id].pinned) delete next[id];
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaveError(false);
    } catch {
      setSaveError(true);
      return;
    }
    setMarks(next);
    setGrouping(null);
    if (patch.group !== undefined) setGroup("");
  }
  const hidden = new Set(history.trash.map(key)),
    all = filterSessionHistory(history.sessions, "", agent.cwd).filter(
      item => availableInProject(item, agent.project),
    );
  const groups = Array.from(
    new Set(
      all
        .map((item) => marks[key(item)]?.group)
        .filter((g): g is string => !!g),
    ),
  ).sort();
  const sessions = filterSessionHistory(all, query, agent.cwd)
      .filter(
        (item) =>
          hidden.has(key(item)) === showTrash &&
          (showTrash || !group || marks[key(item)]?.group === group),
      )
      .sort((a, b) =>
        showTrash
          ? 0
          : Number(!!marks[key(b)]?.pinned) - Number(!!marks[key(a)]?.pinned),
      ),
    tree = conversationTree(sessions, collapsed),
    chosen = tree.find(({item}) => key(item) === selected)?.item;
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
            aria-pressed={!showTrash}
            className={!showTrash ? "selected" : ""}
            onClick={() => {
              setShowTrash(false);
              setSelected("");
              setEditing(null);
            }}
          >
            {tr("History")}
          </button>
          <button
            aria-pressed={showTrash}
            className={showTrash ? "selected" : ""}
            onClick={() => {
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
            <span className="fq-sr-only">{tr("Search conversations")}</span>
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(e) => { setCollapsed(new Set()); setQuery(e.target.value); }}
              placeholder={tr("Search conversations")}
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
      {saveError && (
        <p role="alert">
          Cannot save conversation preferences in this browser.
        </p>
      )}
      {!showTrash && (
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
      {locked && (
        <p role="status">
          Finish the current turn and pending decisions before changing
          conversations.
        </p>
      )}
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
              : sessionResumeBlock(item, agent.session, locked),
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
                  onChange={() => setSelected(key(item))}
                />
                <span>
                  <strong>{depth > 0 && <span aria-hidden="true">↳ </span>}{item.title || "Untitled conversation"}</strong>
                  <small>
                    {marks[key(item)]?.group && marks[key(item)].group + " · "}
                    {item.backendId}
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
                : "No saved conversations in this workspace yet."}
          </p>
        )}
      </div>
      <footer>
        <button onClick={onClose}>{tr("Close")}</button>
        {!showTrash && (
          <button
            className="primary"
            disabled={
              !chosen ||
              !!sessionResumeBlock(chosen, agent.session, locked) ||
              history.loading ||
              history.mutating
            }
            onClick={async () => {
              if (chosen && (await agent.choose(chosen))) onClose();
            }}
          >
            {tr("Resume selected session")}
          </button>
        )}
      </footer>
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
