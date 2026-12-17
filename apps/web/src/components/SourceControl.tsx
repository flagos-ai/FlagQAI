import { GitHubIdentity } from "./GitHubIdentity";
import { useLocale } from "./Locale";
import { sourceControlRequest } from "../api/source-control";
import { useEffect, useState, useRef } from "react";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import {
  checkpointProject,
  projectDirty,
  projectNeedsReview,
} from "../state/project-workspace";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { CodeDiff } from "./CodeDiff";

type Area = "Staged" | "Changes" | "Restore" | "Drafts";
type Row = {
  area: Area;
  path: string;
  status: string;
  before: string | null;
  after: string | null;
  revision?: string;
};
type Status = {
  hash: string;
  incomplete: boolean;
  git: {
    branch?: string;
    head?: string;
    reason?: string;
    changes: Row[];
    skipped?: number;
    token?: string;
  };
  points: { id: number; label: string; stamp: number; files: number }[];
};
type Preview = {
  hash: string;
  incomplete: boolean;
  preserved: string[];
  changes: Row[];
};
type Applied = {
  files: Extract<WorkspaceAction, { type: "disk-reviewed" }>["files"];
};
type Action = "stage" | "unstage" | "restore" | "save-drafts";
const titles = {
  stage: "Stage",
  unstage: "Unstage",
  restore: "Restore",
  "save-drafts": "Save drafts",
};
export function SourceControl({
  state,
  dispatch,
  close,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const project = state.project!;
  const [status, setStatus] = useState<Status>();
  const [github, showGithub] = useState(false);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [view, setView] = useState<Area>("Changes");
  const [point, setPoint] = useState(0);
  const [preview, setPreview] = useState<Preview>();
  const [label, setLabel] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const lock = useRef(false);
  const tabs =
    checkpointProject(state).projectTabs?.filter(
      (t) => t.project.id === project.id,
    ) ?? [];
  const dirty = tabs.filter(projectDirty);
  const drafts: Row[] = dirty.map((t) => ({
    area: "Drafts",
    path: t.path,
    status: "M",
    before: t.editorLink.base,
    after: t.source,
    revision: t.editorLink.revision,
  }));
  const git = status?.git;
  const rows = (area: Area) =>
    area === "Restore"
      ? (preview?.changes ?? [])
      : area === "Drafts"
        ? drafts
        : (git?.changes.filter((r) => r.area === area) ?? []);
  const list = rows(view);
  const chosen = list.filter((r) => selected.includes(r.path));
  const action: Action =
    view === "Changes"
      ? "stage"
      : view === "Staged"
        ? "unstage"
        : view === "Restore"
          ? "restore"
          : "save-drafts";
  const incomplete = status?.incomplete || preview?.incomplete;
  const blocked = chosen.some((row) =>
    tabs.some(
      (t) =>
        t.path === row.path &&
        (view === "Restore"
          ? projectDirty(t) || !!t.editorLink.incoming
          : view === "Drafts"
            ? projectNeedsReview(t)
            : false),
    ),
  );
  const message = blocked
    ? "Resolve unsaved edits or incoming changes in selected files first."
    : incomplete && (view === "Drafts" || view === "Restore")
      ? "Project scan incomplete. Check file limits."
      : "";
  function reset() {
    setConfirm(false);
    setSelected([]);
    setError("");
    setNotice("");
  }
  function switchTab(tab: Area) {
    reset();
    setView(tab);
  }
  function request<T>(action: string, data?: object) {
    return sourceControlRequest<T>(project.id, action, data);
  }
  async function perform(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Refresh and try again.");
    } finally {
      lock.current = false;
      setBusy(false);
      setConfirm(false);
    }
  }
  async function load(id: number, first = false) {
    const result = await request<Status>("status");
    const next = result.points.find((p) => p.id === id) ?? result.points[0];
    setStatus(result);
    setSelected([]);
    setPoint(next?.id ?? 0);
    setPreview(undefined);
    if (first)
      setView(
        result.git.changes.length
          ? result.git.changes[0].area
          : drafts.length
            ? "Drafts"
            : result.git.reason
              ? "Restore"
              : "Changes",
      );
    if (next) setPreview(await request<Preview>("preview", { point: next.id }));
  }
  useEffect(() => {
    void perform(() => load(0, true));
  }, []);
  async function apply() {
    if (!chosen.length || message) return;
    if (view === "Restore" && !confirm) {
      setConfirm(true);
      return;
    }
    const paths = chosen.map((r) => r.path);
    await perform(async () => {
      const data = await request<Applied>(
        action,
        view === "Drafts"
          ? {
              files: chosen.map((r) => ({
                path: r.path,
                source: r.after,
                revision: r.revision,
              })),
              hash: status?.hash,
            }
          : view === "Restore"
            ? { paths, point, hash: preview?.hash }
            : { paths, token: git?.token },
      );
      if (data.files)
        dispatch({
          type: "disk-reviewed",
          time: Date.now(),
          files: data.files.map((f) => ({
            ...f,
            expected:
              f.expected ||
              tabs.find((t) => t.id === f.id)?.editorLink.revision ||
              "",
          })),
        });
      await load(point);
      setNotice(
        {
          stage: "Staged",
          unstage: "Unstaged",
          restore: "Restored",
          "save-drafts": "Saved",
        }[action] +
          " " +
          paths.length +
          " file" +
          (paths.length === 1 ? "" : "s") +
          ".",
      );
    });
  }
  return (
    <Modal
      className="fq-source-control"
      label="Source control"
      onClose={() => {
        if (!lock.current && !remoteBusy) close();
      }}
    >
      <header>
        <strong>Source control</strong>
        <span>{project.name}</span>
        {git?.branch && (
          <code title={git.head}>
            {git.branch} · {git.head?.slice(0, 8) || "No commits"}
          </code>
        )}
        <button
          disabled={busy || remoteBusy}
          onClick={() => {
            showGithub(false);
            void perform(() => load(point));
          }}
        >
          {tr("Refresh")}
        </button>
        <CloseButton
          label="Close source control"
          onClick={() => {
            if (!busy && !remoteBusy) close();
          }}
        />
      </header>
      <nav>
        {(["Changes", "Staged", "Drafts", "Restore"] as Area[]).map((a) => (
          <button
            key={a}
            disabled={busy || remoteBusy}
            aria-pressed={!github && view === a}
            onClick={() => {
              showGithub(false);
              switchTab(a);
            }}
          >
            {a === "Restore" ? "Checkpoints" : a} ·{" "}
            {a === "Restore" ? (status?.points.length ?? 0) : rows(a).length}
          </button>
        ))}
        <button
          disabled={busy || remoteBusy}
          aria-pressed={github}
          onClick={() => showGithub(true)}
        >
          GitHub
        </button>
      </nav>
      {github ? (
        <GitHubIdentity source project={project.id} onBusy={setRemoteBusy} />
      ) : (
        <>
          {view === "Restore" && (
            <section className="fq-sc-points">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!label.trim() || busy || incomplete) return;
                  void perform(async () => {
                    await request("save", {
                      label: label.trim(),
                      hash: status?.hash,
                    });
                    setLabel("");
                    await load(0);
                    setNotice("Checkpoint created from disk.");
                  });
                }}
              >
                <input
                  aria-label="Checkpoint name"
                  placeholder="Checkpoint name"
                  maxLength={80}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />
                <button
                  disabled={!label.trim() || busy || incomplete || !status}
                >
                  Create checkpoint
                </button>
              </form>
              {!!point && (
                <select
                  aria-label="Project checkpoint"
                  value={point}
                  disabled={busy}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    reset();
                    void perform(() => load(id));
                  }}
                >
                  {status?.points.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} · {p.files} files ·{" "}
                      {new Date(p.stamp).toLocaleString()}
                    </option>
                  ))}
                </select>
              )}
            </section>
          )}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {message && <p role="alert">{message}</p>}
          <small>
            {view === "Drafts"
              ? "Unsaved editor changes. Saving creates a recovery checkpoint first."
              : view === "Restore"
                ? "Last 20 disk snapshots · Python and OpenQASM only. New files are preserved. Unsaved drafts are excluded."
                : (git?.reason ??
                  "Python and OpenQASM on disk · Unsaved drafts are separate.")}
            {view === "Restore" &&
              !!preview?.preserved.length &&
              " Preserved: " + preview.preserved.length + " added files."}
            {view !== "Restore" &&
              view !== "Drafts" &&
              !!git?.skipped &&
              " " + git.skipped + " unsupported or conflicted paths omitted."}
          </small>
          <div className="fq-sc-body">
            <aside>
              {list.map((row) => (
                <label key={row.path} title={row.path}>
                  <input
                    type="checkbox"
                    checked={selected.includes(row.path)}
                    disabled={busy}
                    aria-label={"Select " + row.path}
                    onChange={() => {
                      setConfirm(false);
                      setSelected(
                        selected.includes(row.path)
                          ? selected.filter((p) => p !== row.path)
                          : [...selected, row.path],
                      );
                    }}
                  />
                  <button
                    onClick={() =>
                      document
                        .getElementById("sc-" + row.path)
                        ?.scrollIntoView({ block: "nearest" })
                    }
                  >
                    <b>{row.status}</b> {row.path}
                  </button>
                </label>
              ))}
            </aside>
            <section key={view + point} className="fq-sc-diffs">
              {!list.length && (
                <p>
                  {busy
                    ? tr("Loading…")
                    : view === "Restore"
                      ? point
                        ? "No files to restore."
                        : "Create a checkpoint before editing."
                      : view === "Drafts"
                        ? "No unsaved project drafts."
                        : git?.reason
                          ? "Git unavailable. Drafts and checkpoints still work."
                          : "No changes in this group."}
                </p>
              )}
              {list.map((r) => (
                <article key={r.path} id={"sc-" + r.path}>
                  <strong>{r.path}</strong>
                  <CodeDiff
                    before={r.before ?? ""}
                    after={r.after ?? ""}
                    language={
                      r.path.toLowerCase().endsWith(".py") ? "python" : "qasm"
                    }
                    beforeLabel={
                      view === "Staged"
                        ? "HEAD"
                        : view === "Changes"
                          ? "Index"
                          : "Disk"
                    }
                    afterLabel={
                      view === "Restore"
                        ? "Checkpoint"
                        : view === "Drafts"
                          ? "Draft"
                          : view === "Changes"
                            ? "Disk"
                            : "Index"
                    }
                  />
                </article>
              ))}
            </section>
          </div>
          <footer>
            <button
              disabled={busy || !list.length}
              onClick={() => {
                setConfirm(false);
                setSelected(
                  chosen.length === list.length ? [] : list.map((r) => r.path),
                );
              }}
            >
              {chosen.length && chosen.length === list.length
                ? tr("Clear selection")
                : tr("Select all")}
            </button>
            <span>
              {confirm
                ? "Overwrite selected disk files? A recovery checkpoint will be created."
                : chosen.length + " selected"}
            </span>
            {confirm && (
              <button disabled={busy} onClick={() => setConfirm(false)}>
                {tr("Cancel")}
              </button>
            )}
            <button
              disabled={busy || !!message || !chosen.length}
              className="primary"
              onClick={() => void apply()}
            >
              {confirm ? "Confirm restore" : titles[action]}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
