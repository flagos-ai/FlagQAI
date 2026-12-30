import { reviewDrafts, reviewRevision } from "../state/review-draft";
import { UIIcon } from "./UIIcon";
import { documentDirty } from "../hooks/useDocuments";
import { useLocale } from "./Locale";
import { turnImpact } from "../state/project-links";
import type { SourceIndex } from "../hooks/useProjectIndex";
import { useEffect, useState, useMemo, useRef, useLayoutEffect } from "react";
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
type Review = { blocks?: Record<number,boolean>[]; blockVersion?: string; origin?: { name: string; head: string }; status: string; changes: FileChange[]; picks?: boolean[][] };
type RangePreview = {token: string; paths: string[]; removed: string[]; count: number};
type Operation = "turn-restore-range" | "turn-apply" | "turn-restore" | "turn-undo";
type Comparison = {
  revisions: Record<string, string | null>;
  conflicts: {
    path: string;
    expected: string | null;
    disk: string | null;
    merged?: string | null;
    blocked?: boolean;
    selected?: string | null;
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
  editOverlaps,
  state,
  dispatch,
  changes,
  blocked,
  sourceIndex,
  focusPath,
  documents,
}: {
  editOverlaps?: import("../hooks/useEditOverlaps").EditOverlaps;
  focusPath?: string;
  documents: import("../hooks/useDocuments").Documents;
  sourceIndex: SourceIndex;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  changes: ReturnType<typeof useTurnChanges>;
  blocked: boolean;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const [confirming, confirm] = useState(false);
  const [range, setRange] = useState<RangePreview>();
  function cancelRestore() {
    setRange(undefined);
    confirm(false);
  }
  async function previewRange() {
    wait(true);
    fail("");
    try {
      setRange(await request<RangePreview>(project.id, "turn-preview-range", params));
      confirm(true);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const project = state.project!;
  const params = { session: changes.session, message: changes.open };
  const [review, setReview] = useState<Review>();
  const [index, select] = useState(0);
  const [choices, set] = useState<Record<number, boolean>[]>([]);
  const [beforeBatch, setBeforeBatch] = useState<typeof choices>();
  const [comparison, compare] = useState<Comparison & { action: Operation }>();
  const [resolutions, resolve] = useState<Record<string, "disk" | "selected">>({});
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const drafts = changes.drafts.current;
  const storage = reviewDrafts(project.id, params.session, params.message);
  const revision = useRef("");
  const [unsaved, setUnsaved] = useState(false);
  function show(data: Review, initial = false) {
    const resume = initial && data.status === "review" && !data.picks;
    const saved = resume && storage.read(revision.current, data, drafts.get(params.message));
    if (!resume) {
      drafts.delete(params.message);
      setUnsaved(!storage.write());
    }
    setBeforeBatch(undefined);
    setReview(data);
    const focused = data.changes.findIndex(f => f.path === focusPath);
    const next = saved ? saved.choices : data.changes.map((_, i) => ({
      ...data.blocks?.[i], ...data.picks?.[i],
    }));
    if (initial && focused >= 0) {
      select(focused);
      if (resume && (!saved || saved.index !== focused)) saveDraft(next, focused);
    } else if (saved) select(saved.index);
    set(next);
  }
  function saveDraft(next: Record<number, boolean>[], active: number) {
    const draft = { revision: revision.current, index: active, choices: next };
    const stored = storage.write(draft);
    setUnsaved(!stored);
    if (stored) drafts.delete(params.message);
    else drafts.set(params.message, draft);
    for (const key of drafts.keys())
      if (!changes.turns.some((turn) => turn.message === key)) drafts.delete(key);
  }
  function remember(next: Record<number, boolean>[], active = index) {
    if (next !== choices) setBeforeBatch(undefined);
    if (review?.status === "review") saveDraft(next, active);
    select(active);
    set(next);
  }
  function batch(action: string) {
    if (action === "undo" && beforeBatch) return remember(beforeBatch);
    if (action !== "accept" && action !== "reject") return;
    remember(files.map(f => Object.fromEntries(f.ranges.map((_, j) => [j, action === "accept"]))));
    setBeforeBatch(choices);
  }
  function chooseFile(keep: boolean) {
    const all = file.ranges.every((_, j) => choices[index][j] === keep);
    const next = all ? {} : Object.fromEntries(file.ranges.map((_, j) => [j, keep]));
    remember(choices.map((c, i) => i === index ? next : c));
  }
  useEffect(() => {
    let stale = false;
    request<Review>(project.id, "turn-show", params)
      .then(async (r) => {
        if (stale) return;
        if (focusPath && !r.changes.some(file => file.path === focusPath)) {
          fail((cn ? "本轮更改中没有该文件" : "File unavailable in this turn") + " · " + focusPath);
          return;
        }
        const snapshot = await reviewRevision(r).catch(() => "");
        if (stale) return;
        revision.current = snapshot;
        show(r, true);
        if (changes.focus?.restore && !r.origin && r.changes.length &&
            (r.status === "review" || r.status === "reviewed")) confirm(true);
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
  const currentTab = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLDivElement>(null);
  const activeBlock = useRef<number | undefined>(undefined);
  const landing = useRef<number | undefined>(undefined);
  function revealBlock(position: number) {
    const block = source.current?.querySelectorAll<HTMLElement>(".dr-block")[position];
    if (!block) return;
    activeBlock.current = position;
    block.focus({ preventScroll: true });
    block.scrollIntoView({ block: "center", inline: "nearest" });
  }
  useLayoutEffect(() => {
    currentTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    activeBlock.current = undefined;
    if (landing.current !== undefined) {
      revealBlock(landing.current);
      landing.current = undefined;
    } else {
      source.current?.querySelector(".dr-block")?.scrollIntoView({ block: "nearest" });
    }
  }, [file, comparison]);
  function moveBlock(step: number) {
    if (!file || busy || confirming || comparison) return;
    const start = activeBlock.current ?? (step > 0 ? -1 : file.ranges.length);
    const next = start + step;
    if (next >= 0 && next < file.ranges.length) return revealBlock(next);
    for (let distance = 1; distance <= files.length; distance++) {
      const target = (index + step * distance + files.length) % files.length;
      const count = files[target].ranges.length;
      if (!count) continue;
      const position = step > 0 ? 0 : count - 1;
      if (target === index) return revealBlock(position);
      landing.current = position;
      remember(choices, target);
      return;
    }
  }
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
  const affected = new Set(range?.paths ?? files.map(f => f.path));
  const tabs =
    checkpointProject(state).projectTabs?.filter(
      (t) =>
        t.project.id === project.id && affected.has(t.path),
    ) ?? [];
  const dirty = tabs.find(tab => projectDirty(tab) || tab.editorLink.incoming)?.path ??
    documents.all?.find(tab => affected.has(tab.file.path) &&
      (documentDirty(tab) || tab.incoming || tab.saving))?.file.path;
  const locked = blocked || !!dirty || busy;
  const editable = review?.status === "review";
  const shared = new Map<string, string>();
  if (editable && changes.session && editOverlaps) {
    for (const entry of editOverlaps.files) {
      if (!entry.sessions.includes(changes.session)) continue;
      const peers = entry.sessions.filter(id => id !== changes.session)
        .map(id => editOverlaps.names.get(id));
      shared.set(entry.path, (cn ? "其他修改会话 · " : "Also edited in · ") + peers.join(" · "));
    }
  }
  const firstShared = files.findIndex(f => shared.has(f.path));
  const pending = files.reduce(
    (n, f, i) => n + f.ranges.length - Object.keys(choices[i] ?? {}).length,
    0,
  );
  async function apply(action: Operation) {
    if (!review || locked) return;
    cancelRestore();
    wait(true);
    fail("");
    try {
      const result = await request<Result | Comparison>(
        project.id,
        action,
        {
          ...params,
          token: range?.token,
          status: review.status,
          blockVersion: review.blockVersion,
          compare: true,
          revisions: comparison?.revisions,
          resolutions: comparison ? resolutions : undefined,
          picks: files.map((f, i) =>
            f.ranges.map((_, j) => choices[i][j] ?? true),
          ),
        },
      );
      if ("conflicts" in result) {
        resolve({});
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
    <section className="fq-task-editor turn-review" aria-label="Chat changes"
      onKeyDown={e => {
        if (e.defaultPrevented || busy || confirming || comparison || e.altKey || e.metaKey || e.ctrlKey) return;
        if (e.key === "F7") {
          e.preventDefault();
          e.stopPropagation();
          moveBlock(e.shiftKey ? -1 : 1);
        } else if (e.key === "Escape" && !(e.target instanceof HTMLSelectElement)) {
          e.stopPropagation();
          changes.setOpen("");
        }
      }}>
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
        {review?.origin && <span title={review.origin.head}>
          {cn ? "独立工作区" : "Worktree"} {review.origin.name} · {review.origin.head.slice(0, 8)}
        </span>}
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
                {c.blocked && c.selected !== undefined ? (
                  <>
                    <CodeDiff before={c.expected ?? ""} after={c.selected ?? ""} language="plain"
                      beforeLabel={cn ? "基准" : "Base"}
                      afterLabel={comparison.action === "turn-undo" ? (cn ? "合并前" : "Before merge") : "Agent"} />
                    <div className="turn-file-actions" role="group" aria-label={c.path}>
                      <button disabled={busy} aria-pressed={resolutions[c.path] === "disk"}
                        onClick={() => resolve({...resolutions, [c.path]: "disk"})}>
                        {cn ? "保留本地版本" : "Keep local file"}
                      </button>
                      <button disabled={busy} aria-pressed={resolutions[c.path] === "selected"}
                        onClick={() => resolve({...resolutions, [c.path]: "selected"})}>
                        {c.selected === null ? (cn ? "删除文件" : "Delete file") :
                          comparison.action === "turn-undo" ? (cn ? "恢复合并前版本" : "Use pre-merge file") :
                          (cn ? "采用已选修改版本" : "Use selected file")}
                      </button>
                    </div>
                  </>
                ) : c.blocked ? (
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
            {!comparison.conflicts.some(c => c.blocked && !resolutions[c.path]) && (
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
                <div key={f.path} className="te-tab" ref={i === index ? currentTab : undefined} data-active={i === index}>
                  <button
                    title={shared.has(f.path) ? f.path + " · " + shared.get(f.path) : f.path}
                    autoFocus={focusPath === f.path || (!focusPath && index === i)}
                    aria-pressed={index === i}
                    onClick={() => remember(choices, i)}
                  >
                    {shared.has(f.path) && <UIIcon name="warning" size={13} className="fq-shared-file" />}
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
              <div className="turn-file-actions" role="group" aria-label={cn ? "审查操作" : "Review actions"}>
                {[-1, 1].map(step => {
                  const label = step < 0 ? (cn ? "上一处更改" : "Previous change") : (cn ? "下一处更改" : "Next change");
                  const shortcut = step < 0 ? "Shift+F7" : "F7";
                  return <button key={step} disabled={busy || confirming} aria-label={label}
                    aria-keyshortcuts={shortcut} title={label + " · " + shortcut} onClick={() => moveBlock(step)}>
                    <UIIcon name="moveUp" size={14} className={step > 0 ? "turn-next" : undefined}/>
                  </button>;
                })}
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
                {files.length > 1 && <select disabled={busy || confirming} value=""
                  aria-label={cn ? "批量审查" : "Review all files"} onChange={e => batch(e.target.value)}>
                  <option value="" disabled>{cn ? "全部文件" : "All files"}</option>
                  <option value="accept">{cn ? "全部接受" : "Accept all"}</option>
                  <option value="reject">{cn ? "全部拒绝" : "Reject all"}</option>
                  {beforeBatch && <option value="undo">{cn ? "撤销批量操作" : "Undo bulk decision"}</option>}
                </select>}
              </div>
            )}
          </div>
          {firstShared >= 0 && <div className="fq-edit-overlap" role="status">
            {shared.get(file.path) ?? (
              <button type="button" onClick={() => remember(choices, firstShared)}>
                {cn ? "查看重叠文件" : "Show shared file"} · {files[firstShared].path}
              </button>
            )}
          </div>}
          {editable && editOverlaps?.incomplete && <div className="fq-task-scope" role="status">
            {cn ? "部分文件未能检查" : "Overlap check incomplete"}
          </div>}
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
          <div className="te-source" key={file.path} ref={source}
            onFocusCapture={e => {
              const block = e.target.closest<HTMLElement>(".dr-block");
              if (block) activeBlock.current = Number(block.dataset.block);
            }}>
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
              cancelRestore();
            }
          }}>
            {confirming ? (
              <>
                <span role="alert">
                  {range ? <span className="turn-range">
                    <strong>{cn ? `回退至所选轮次之前 · ${range.count} 轮` : `Roll back ${range.count} turns including this one`}</strong>
                    {range.paths.map(path => <span key={path}>{range.removed.includes(path) && (cn ? "删除 · " : "Delete · ")}{path}</span>)}
                    {dirty && <strong>{cn ? "请先处理草稿" : "Resolve draft"} · {dirty}</strong>}
                  </span> : cn
                    ? `还原本轮的 ${files.length} 个文件？本轮新增的文件将被删除。`
                    : `Restore all ${files.length} files? Files created during this turn will be removed.`}
                </span>
                <button autoFocus onClick={cancelRestore}>{tr("Cancel")}</button>
                <button disabled={locked} onClick={() => void apply(range ? "turn-restore-range" : "turn-restore")}>
                  {cn ? "还原文件" : "Restore files"}
                </button>
              </>
            ) : (
              <>
                <span role="status">
                  {dirty
                    ? (cn ? "请先处理草稿" : "Resolve draft") + " · " + dirty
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
                    {review.origin ? (cn ? "撤销合并" : "Undo merge") : (cn ? "撤销审查" : "Undo review")}
                  </button>
                )}
                {!review?.origin && review?.status !== "restored" &&
                  changes.turns.findIndex(t => t.message === changes.open) > 0 && (
                  <button disabled={locked} onClick={() => void previewRange()}>
                    {cn ? "回退到本轮之前…" : "Roll back to before this turn…"}
                  </button>
                )}
                {!review?.origin && review?.status !== "restored" && (
                  <button disabled={locked} onClick={() => confirm(true)}>
                    {cn ? "还原本轮" : "Restore turn"}
                  </button>
                )}
                {editable && (
                  <button className="primary" disabled={locked} onClick={() => void apply("turn-apply")}>
                    {review?.origin ? (cn ? "合并到项目" : "Merge into project") : choices.some((c) => Object.values(c).includes(false))
                      ? cn ? "应用决定" : "Apply decisions"
                      : cn ? "保留全部" : "Keep all"}
                  </button>
                )}
              </>
            )}
          </footer>
        </>
      )}
      {unsaved && !error && <p role="alert">{cn ? "无法保存本地审查进度" : "Could not save local review progress"}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
