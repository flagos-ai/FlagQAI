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
import { CloseButton } from "./CloseButton";
import { CodeDiff } from "./CodeDiff";

type Area = "Staged" | "Changes" | "Restore" | "Drafts";
type Row = {
  area: Area;
  path: string;
  status: string;
  before: string | null;
  after: string | null;
  ranges?: [number, number, number, number][];
  revision?: string;
  deferred?: string;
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
  openFile,
  openError,
  close,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  openFile: (path: string) => Promise<boolean | undefined>;
  openError: string;
  close: () => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const [opening, setOpening] = useState(false);
  const [failedOpen, setFailedOpen] = useState(false);
  const [active, focusFile] = useState("");
  const [lines, selectLines] = useState<number[]>([]);
  const panel = useRef<HTMLElement>(null);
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
  const current = list.find((r) => r.path === active) ?? list[0];
  const [detail, setDetail] = useState<{
    row: Row;
    data?: Row;
    error?: string;
  }>();
  const deferred = current?.deferred ? current : undefined;
  useEffect(() => {
    if (!deferred || github) {
      setDetail(undefined);
      return;
    }
    const c = new AbortController();
    sourceControlRequest<Row>(
      project.id,
      "diff",
      { path: deferred.path, area: deferred.area, revision: deferred.deferred },
      c.signal,
    )
      .then((data) => {
        if (!c.signal.aborted) setDetail({ row: deferred, data });
      })
      .catch((e) => {
        if (!c.signal.aborted) setDetail({ row: deferred, error: e.message });
      });
    return () => c.abort();
  }, [project.id, deferred, github]);
  const loaded = detail?.row === current ? detail : undefined;
  const diff = deferred ? loaded?.data : current;
  const working =
    git?.changes.find(
      (row) => row.area === "Changes" && row.path === current?.path,
    ) ?? current;
  const chosen =
    lines.length && current
      ? [current]
      : list.filter((r) => selected.includes(r.path));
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
    selectLines([]);
    setSelected([]);
    setError("");
    setNotice("");
  }
  function switchTab(tab: Area) {
    reset();
    setFailedOpen(false);
    focusFile("");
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
    selectLines([]);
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
    panel.current?.focus();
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
            : { paths, token: git?.token, ...(lines.length ? { lines } : {}) },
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
        lines.length
          ? cn
            ? (action === "stage" ? "已暂存 " : "已取消暂存 ") +
              lines.length +
              " 行"
            : (action === "stage" ? "Staged " : "Unstaged ") +
              lines.length +
              (lines.length === 1 ? " line." : " lines.")
          : {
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
    <section
      ref={panel}
      tabIndex={-1}
      className="fq-source-control"
      aria-label={cn ? "源代码管理" : "Source control"}
    >
      <header>
        <strong>{cn ? "源代码管理" : "Source control"}</strong>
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
          label={cn ? "关闭源代码管理" : "Close source control"}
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
            {cn
              ? {
                  Changes: "更改",
                  Staged: "已暂存",
                  Drafts: "草稿",
                  Restore: "检查点",
                }[a]
              : a === "Restore"
                ? "Checkpoints"
                : a}{" "}
            · {a === "Restore" ? (status?.points.length ?? 0) : rows(a).length}
          </button>
        ))}
        <button
          disabled={busy || remoteBusy}
          aria-pressed={github}
          onClick={() => showGithub(true)}
        >
          GitHub
        </button>
        {!github && (
          <footer>
            <button
              disabled={busy || !list.length}
              onClick={() => {
                setConfirm(false);
                selectLines([]);
                setSelected(
                  lines.length || selected.length === list.length
                    ? []
                    : list.map((r) => r.path),
                );
              }}
            >
              {lines.length ||
              (selected.length && selected.length === list.length)
                ? tr("Clear selection")
                : tr("Select all")}
            </button>
            <span>
              {confirm
                ? "Overwrite selected disk files? A recovery checkpoint will be created."
                : lines.length
                  ? cn
                    ? "已选 " + lines.length + " 行"
                    : lines.length +
                      (lines.length === 1
                        ? " line selected"
                        : " lines selected")
                  : cn
                    ? "已选 " + chosen.length + " 个文件"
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
              {lines.length
                ? action === "stage"
                  ? cn
                    ? "暂存选中行"
                    : "Stage selected lines"
                  : cn
                    ? "取消暂存选中行"
                    : "Unstage selected lines"
                : confirm
                  ? cn
                    ? "确认恢复"
                    : "Confirm restore"
                  : cn
                    ? {
                        stage: "暂存",
                        unstage: "取消暂存",
                        restore: "恢复",
                        "save-drafts": "保存草稿",
                      }[action]
                    : titles[action]}
            </button>
          </footer>
        )}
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
          {(view === "Staged" || view === "Changes") && !!git?.skipped && (
            <small
              title={
                cn
                  ? "不支持、超限或不可读取的文件"
                  : "Unsupported, oversized or unreadable entries"
              }
            >
              {cn ? "已跳过 " : "Skipped "}
              {git.skipped}
            </small>
          )}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {message && <p role="alert">{message}</p>}
          <div className="fq-sc-body">
            <aside>
              {list.map((row) => (
                <div className="fq-sc-file" key={row.path} title={row.path}>
                  <input
                    type="checkbox"
                    checked={selected.includes(row.path)}
                    disabled={busy}
                    aria-label={(cn ? "选择 " : "Select ") + row.path}
                    onChange={() => {
                      setConfirm(false);
                      selectLines([]);
                      setSelected(
                        selected.includes(row.path)
                          ? selected.filter((p) => p !== row.path)
                          : [...selected, row.path],
                      );
                    }}
                  />
                  <button
                    aria-current={current === row ? "true" : undefined}
                    onClick={() => {
                      if (current !== row) {
                        selectLines([]);
                        setNotice("");
                        setFailedOpen(false);
                        focusFile(row.path);
                      }
                    }}
                  >
                    <b>{row.status}</b> {row.path}
                  </button>
                </div>
              ))}
            </aside>
            <section key={view + point + current?.path} className="fq-sc-diffs">
              {!list.length && (
                <p>
                  {busy
                    ? tr("Loading…")
                    : view === "Restore"
                      ? point
                        ? "No files to restore."
                        : "Create a checkpoint before editing."
                      : view === "Drafts"
                        ? cn
                          ? "没有未保存的项目草稿"
                          : "No unsaved project drafts."
                        : git?.reason
                          ? git.reason
                          : cn
                            ? "此组没有更改"
                            : "No changes in this group."}
                </p>
              )}
              {current && (
                <article key={current.path}>
                  <strong>
                    {current.path}
                    {(view === "Changes" || view === "Staged") &&
                      working?.after !== null && (
                        <button
                          disabled={opening || busy}
                          className="fq-sc-edit"
                          onClick={async () => {
                            setOpening(true);
                            setFailedOpen(!(await openFile(current.path)));
                            setOpening(false);
                          }}
                        >
                          {cn ? "在编辑器中打开" : "Open in editor"}
                        </button>
                      )}
                  </strong>
                  {failedOpen && openError && <p role="alert">{openError}</p>}
                  {!diff ? (
                    loaded?.error ? (
                      <p role="alert">{loaded.error}</p>
                    ) : (
                      <p role="status">{tr("Loading…")}</p>
                    )
                  ) : (
                    <CodeDiff
                      key={current.deferred}
                      paged={!!deferred}
                      selection={
                        diff.ranges?.length
                          ? {
                              ranges: diff.ranges,
                              lines,
                              disabled: busy,
                              label: (line) =>
                                (cn
                                  ? line < 0
                                    ? "删除行 "
                                    : "新增行 "
                                  : line < 0
                                    ? "Removed line "
                                    : "Added line ") + Math.abs(line),
                              toggle: (line) => {
                                setSelected([]);
                                setNotice("");
                                selectLines((old) =>
                                  old.includes(line)
                                    ? old.filter((n) => n !== line)
                                    : [...old, line],
                                );
                              },
                            }
                          : undefined
                      }
                      before={diff.before ?? ""}
                      after={diff.after ?? ""}
                      language={
                        /\.py$/i.test(current.path)
                          ? "python"
                          : /\.qasm$/i.test(current.path)
                            ? "qasm"
                            : "plain"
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
                  )}
                </article>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
