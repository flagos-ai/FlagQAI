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
}: {
  sourceIndex: SourceIndex;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  changes: ReturnType<typeof useTurnChanges>;
  blocked: boolean;
}) {
  const { t: tr } = useLocale();
  const project = state.project!;
  const params = { session: changes.session, message: changes.open };
  const [review, setReview] = useState<Review>();
  const [index, select] = useState(0);
  const [choices, set] = useState<Record<number, boolean>[]>([]);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  function show(data: Review) {
    setReview(data);
    set(data.changes.map((_, i) => ({ ...data.picks?.[i] })));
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
  async function apply(restore: boolean) {
    if (!review || locked) return;
    if (
      restore &&
      !window.confirm(
        "Restore all changed project files to their contents before this turn? Files created during this turn will be removed.",
      )
    )
      return;
    wait(true);
    fail("");
    try {
      const result = await request<Result>(
        project.id,
        restore ? "turn-restore" : "turn-apply",
        {
          ...params,
          status: review.status,
          picks: files.map((f, i) =>
            f.ranges.map((_, j) => choices[i][j] ?? true),
          ),
        },
      );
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
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="fq-task-editor turn-review" aria-label="Chat changes">
      <header>
        <strong>{tr("Changes")}</strong>
        <select
          aria-label="Chat turn"
          disabled={busy}
          value={changes.open}
          onChange={(e) => changes.setOpen(e.target.value)}
        >
          {changes.turns.map((t) => (
            <option key={t.message} value={t.message}>
              {new Date(t.stamp).toLocaleString()} · {t.status}
            </option>
          ))}
        </select>
        <Counts files={files} />
        <button disabled={busy} onClick={() => changes.setOpen("")}>
          {tr("Close")}
        </button>
      </header>
      <div className="te-file-meta">
        {project.name} · Python &amp; QASM · Disk changes during this turn,
        including other edits. Already written.
      </div>
      {file && (
        <>
          <nav>
            {files.map((f, i) => (
              <div key={f.path} className="te-tab" data-active={i === index}>
                <button
                  title={f.path}
                  aria-pressed={index === i}
                  onClick={() => select(i)}
                >
                  {f.before === null
                    ? "New · "
                    : f.after === null
                      ? "Deleted · "
                      : ""}
                  {f.path}
                </button>
                <Counts files={[f]} />
              </div>
            ))}
          </nav>
          {impact.length > 0 && (
            <details
              className="turn-impact"
              open={impact.some(
                (i) =>
                  i.status === "Signature changed" ||
                  i.status === "Definition removed",
              )}
            >
              <summary>
                Related calls · {impact.length} · Static analysis, tests not run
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
            <fieldset disabled={busy || !editable}>
              <ChangeBlocks
                inline
                diff={reviewBlocks(
                  file.before ?? "",
                  file.after ?? "",
                  file.ranges,
                )}
                choices={choices[index] ?? {}}
                setChoices={(next) =>
                  set(choices.map((c, i) => (i === index ? next : c)))
                }
              />
            </fieldset>
          </div>
          <footer>
            <span>
              {dirty
                ? "Save or resolve open drafts first."
                : blocked
                  ? "Wait for the current turn to finish."
                  : editable
                    ? pending + " undecided · Unmarked edits will be kept."
                    : review?.status === "restored"
                      ? "Restored · Original diff"
                      : "Reviewed · Original diff"}
            </span>
            {review?.status !== "restored" && (
              <button disabled={locked} onClick={() => void apply(true)}>
                Restore turn
              </button>
            )}
            {editable && (
              <button
                className="primary"
                disabled={locked}
                onClick={() => void apply(false)}
              >
                {choices.some((c) => Object.values(c).includes(false))
                  ? "Apply decisions"
                  : "Keep all"}
              </button>
            )}
          </footer>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
