import { useLocale } from "./Locale";
import { turnImpact } from "../state/project-links";
import type { SourceIndex } from "../hooks/useProjectIndex";
import { useEffect, useState, useMemo } from "react";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import type { useTurnChanges } from "../hooks/useTurnChanges";
import { sourceControlRequest as request } from "../api/source-control";
import { projectsAPI } from "../api/projects";
import { checkpointProject, projectDirty } from "../state/project-workspace";
import { reviewBlocks } from "../state/code-diff";
import { CodeDiff } from "./CodeDiff";
import { ChangeBlocks } from "./ChangeBlocks";
type FileChange = {
  path: string;
  before: string | null;
  after: string | null;
  added: number;
  removed: number;
  ranges: [number, number, number, number][];
};
type Review = { status: string; changes: FileChange[]; picks?: boolean[][] };
type Operation = "turn-apply" | "turn-restore" | "turn-undo";
type Comparison = {
  revisions: Record<string, string | null>;
  conflicts: {
    path: string;
    expected: string | null;
    disk: string | null;
    merged?: string | null;
    blocked?: boolean;
  }[];
};
type Result = Review & {
  files: (
    | (Extract<WorkspaceAction, { type: "disk-reviewed" }>["files"][number] & {
        path: string;
      })
    | { path: string; revision: null }
  )[];
};
function Counts({ files }: { files: FileChange[] }) {
  return (
    <span className="turn-count">
      <span>+{files.reduce((a, f) => a + f.added, 0)}</span> −
      {files.reduce((a, f) => a + f.removed, 0)}
    </span>
  );
}
export function TurnChanges({
  state,
  dispatch,
  changes,
  blocked,
  sourceIndex,
  focusPath,
}: {
  focusPath?: string;
  sourceIndex: SourceIndex;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  changes: ReturnType<typeof useTurnChanges>;
  blocked: boolean;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const [confirming, confirm] = useState(false);
  const project = state.project!;
  const params = { session: changes.session, message: changes.open };
  const [review, setReview] = useState<Review>();
  const [index, select] = useState(0);
  const [choices, set] = useState<Record<number, boolean>[]>([]);
  const [comparison, compare] = useState<Comparison & { action: Operation }>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const drafts = changes.drafts.current;
  function show(data: Review) {
    const saved = data.status === "review" && drafts.get(params.message);
    if (data.status !== "review") drafts.delete(params.message);
    setReview(data);
    const focused = data.changes.findIndex(f => f.path === focusPath);
    if (focused >= 0 && !review) select(focused);
    else if (saved) select(saved.index);
    set(saved ? saved.choices : data.changes.map((_, i) => ({ ...data.picks?.[i] })));
  }
  function remember(next: Record<number, boolean>[], active = index) {
    if (review?.status === "review") {
      drafts.set(params.message, { index: active, choices: next });
      for (const key of drafts.keys())
        if (!changes.turns.some((turn) => turn.message === key)) drafts.delete(key);
    }
    select(active);
    set(next);
  }
  function chooseFile(keep: boolean) {
    const all = file.ranges.every((_, j) => choices[index][j] === keep);
    const next = all ? {} : Object.fromEntries(file.ranges.map((_, j) => [j, keep]));
    remember(choices.map((c, i) => i === index ? next : c));
  }
  useEffect(() => {
    let stale = false;
    request<Review>(project.id, "turn-show", params)
      .then((r) => {
        if (!stale) show(r);
      })
      .catch((e) => {
        if (!stale) fail(e.message);
      });
    return () => {
      stale = true;
    };
  }, []);
  const files = review?.changes ?? [];
  const file = files[index];
  const diff = useMemo(() => file
    ? reviewBlocks(file.before ?? "", file.after ?? "", file.ranges)
    : undefined, [file]);
  const impact = useMemo(
    () =>
      review
        ? turnImpact(
            sourceIndex.index.docs.filter((d) => d.projectId === project.id),
            review.changes,
          )
        : [],
    [review, sourceIndex.index, project.id],
  );
  const tabs =
    checkpointProject(state).projectTabs?.filter(
      (t) =>
        t.project.id === project.id && files.some((f) => f.path === t.path),
    ) ?? [];
  const dirty = tabs.some(projectDirty);
  const locked = blocked || dirty || busy;
  const editable = review?.status === "review";
  const pending = files.reduce(
    (n, f, i) => n + f.ranges.length - Object.keys(choices[i] ?? {}).length,
    0,
  );
  async function apply(action: Operation) {
    if (!review || locked) return;
    confirm(false);
    wait(true);
    fail("");
    try {
      const result = await request<Result | Comparison>(
        project.id,
        action,
        {
          ...params,
          status: review.status,
          compare: true,
          revisions: comparison?.revisions,
          picks: files.map((f, i) =>
            f.ranges.map((_, j) => choices[i][j] ?? true),
          ),
        },
      );
      if ("conflicts" in result) {
        compare({ ...result, action });
        return;
      }
      compare(undefined);
      show(result);
      changes.reload();
      dispatch({
        type: "disk-reviewed",
        files: result.files.filter((f) => f.revision !== null),
        time: Date.now(),
      });
      for (const t of tabs)
        if (result.files.some((f) => f.path === t.path && f.revision === null))
          dispatch({ type: "project-close-tab", id: t.id });
      const tree = await projectsAPI.tree(project.id);
      dispatch({ type: "project-select", project: tree, refresh: true });
    } catch (e) {
      compare(undefined);
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="fq-task-editor turn-review" aria-label="Chat changes">
      <header>
        <strong title={project.name}>{tr("Changes")}</strong>
        <select
          aria-label="Chat turn"
          disabled={busy || confirming}
          value={changes.open}
          onChange={(e) => changes.setOpen(e.target.value)}
        >
          {changes.turns.map((t) => (
            <option key={t.message} value={t.message}>
              {new Date(t.stamp).toLocaleString()} · {cn
                ? t.status === "review" ? "待审阅" : t.status === "restored" ? "已还原" : "已审阅"
                : t.status}
            </option>
          ))}
        </select>
        <Counts files={files} />
        <button disabled={busy} onClick={() => changes.setOpen("")}>
          {tr("Close")}
        </button>
      </header>
      {!review && !error && <div role="status">{cn ? "加载中…" : "Loading…"}</div>}
      {comparison ? (
        <>
          <div className="te-source" onKeyDown={e => {
            if (e.key === "Escape" && !busy) { e.stopPropagation(); compare(undefined); }
          }}>
            {comparison.conflicts.map(c => (
              <section key={c.path}>
                <strong>{c.path}</strong>
                <CodeDiff before={c.expected ?? ""} after={c.disk ?? ""} language="plain"
                  beforeLabel={cn ? "审查版本" : "Expected"} afterLabel={cn ? "磁盘版本" : "On disk"} />
                {c.blocked ? (
                  <p>{cn ? "冲突无法自动合并" : "Cannot merge safely"}</p>
                ) : c.merged !== c.disk && (
                  <CodeDiff before={c.disk ?? ""} after={c.merged ?? ""} language="plain"
                    beforeLabel={cn ? "磁盘版本" : "On disk"} afterLabel={cn ? "合并后" : "Merged"} />
                )}
              </section>
            ))}
          </div>
          <footer onKeyDown={e => {
            if (e.key === "Escape" && !busy) { e.stopPropagation(); compare(undefined); }
          }}>
            <span role="alert">{cn ? "检测到后续修改，尚未写入" : "Later edits detected. No files changed."}</span>
            <button autoFocus disabled={busy} onClick={() => compare(undefined)}>{tr("Cancel")}</button>
            {!comparison.conflicts.some(c => c.blocked) && (
              <button className="primary" disabled={locked} onClick={() => void apply(comparison.action)}>
                {cn ? "合并并应用" : "Merge and apply"}
              </button>
            )}
          </footer>
        </>
      ) : file && (
        <>
          <div className="turn-files">
            <nav aria-label={cn ? "更改的文件" : "Changed files"}>
              {files.map((f, i) => (
                <div key={f.path} className="te-tab" data-active={i === index}>
                  <button
                    title={f.path}
                    aria-pressed={index === i}
                    onClick={() => remember(choices, i)}
                  >
                    {f.before === null
                      ? cn ? "新增 · " : "New · "
                      : f.after === null
                        ? cn ? "删除 · " : "Deleted · "
                        : ""}
                    {f.path}
                  </button>
                  <Counts files={[f]} />
                  {editable && Object.keys(choices[i]).length > 0 && (
                    <span className="turn-progress" aria-label={cn ? "已审阅" : "Reviewed"}>
                      {Object.keys(choices[i]).length}/{f.ranges.length}
                    </span>
                  )}
                </div>
              ))}
            </nav>
            {editable && (
              <div className="turn-file-actions" role="group" aria-label={file.path}>
                {[false, true].map((keep) => (
                  <button
                    key={String(keep)}
                    disabled={busy || confirming}
                    aria-pressed={file.ranges.every((_, j) => choices[index][j] === keep)}
                    title={file.path}
                    onClick={() => chooseFile(keep)}
                  >
                    {keep ? (cn ? "接受文件" : "Accept file") : (cn ? "拒绝文件" : "Reject file")}
                  </button>
                ))}
              </div>
            )}
          </div>
          {impact.length > 0 && (
            <details
              className="turn-impact"
              open={impact.some(
                (i) =>
                  i.status === "Signature changed" ||
                  i.status === "Definition removed",
              )}
            >
              <summary title={cn ? "静态分析，未运行测试" : "Static analysis, tests not run"}>
                {cn ? "相关调用" : "Related calls"} · {impact.length}
                {sourceIndex.loading ||
                sourceIndex.missing ||
                project.truncated ||
                project.errors?.length
                  ? " · Partial index"
                  : ""}
              </summary>
              {impact.map((r, i) => (
                <div key={i}>
                  <b>{r.test ? "Test" : "Caller"}</b> {r.path}:{r.line} ·{" "}
                  {r.symbol} · {r.status}
                </div>
              ))}
            </details>
          )}
          <div className="te-source" key={file.path}>
            <fieldset disabled={busy || confirming}>
              <ChangeBlocks
                inline
                readOnly={!editable}
                diff={diff!}
                choices={choices[index] ?? {}}
                setChoices={(next) =>
                  remember(choices.map((c, i) => (i === index ? next : c)))
                }
              />
            </fieldset>
          </div>
          <footer onKeyDown={(e) => {
            if (confirming && e.key === "Escape") {
              e.stopPropagation();
              confirm(false);
            }
          }}>
            {confirming ? (
              <>
                <span role="alert">
                  {cn
                    ? `还原本轮的 ${files.length} 个文件？本轮新增的文件将被删除。`
                    : `Restore all ${files.length} files? Files created during this turn will be removed.`}
                </span>
                <button autoFocus onClick={() => confirm(false)}>{tr("Cancel")}</button>
                <button disabled={locked} onClick={() => void apply("turn-restore")}>
                  {cn ? "还原文件" : "Restore files"}
                </button>
              </>
            ) : (
              <>
                <span role="status">
                  {dirty
                    ? (cn ? "请先处理草稿" : "Resolve draft") + " · " + tabs.find(projectDirty)?.path
                    : blocked
                      ? cn ? "等待本轮结束" : "Waiting for turn to finish"
                      : editable
                        ? pending
                          ? cn ? `将保留 ${pending} 处未决定的更改` : `${pending} undecided · Kept by default`
                          : cn ? "已审阅全部更改" : "All changes reviewed"
                        : review?.status === "restored"
                          ? cn ? "已还原 · 原始差异" : "Restored · Original diff"
                          : cn ? "已审阅 · 原始差异" : "Reviewed · Original diff"}
                </span>
                {review?.status === "reviewed" && (
                  <button disabled={locked} onClick={() => void apply("turn-undo")}>
                    {cn ? "撤销审查" : "Undo review"}
                  </button>
                )}
                {review?.status !== "restored" && (
                  <button disabled={locked} onClick={() => confirm(true)}>
                    {cn ? "还原本轮" : "Restore turn"}
                  </button>
                )}
                {editable && (
                  <button className="primary" disabled={locked} onClick={() => void apply("turn-apply")}>
                    {choices.some((c) => Object.values(c).includes(false))
                      ? cn ? "应用决定" : "Apply decisions"
                      : cn ? "保留全部" : "Keep all"}
                  </button>
                )}
              </>
            )}
          </footer>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
