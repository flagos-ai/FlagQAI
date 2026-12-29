import { RefactorReview } from "./RefactorReview";
import type { MovePlan } from "../state/python-move";
import { useEffect, useRef, useState } from "react";
import { projectsAPI, type FileOperation } from "../api/projects";
import type { ProjectInfo } from "../state/project-workspace";
import type { ProjectWorkspace } from "../hooks/useProjectWorkspace";
import { pathHint, pathIssue } from "../state/project-picker";
import { CloseButton } from "./CloseButton";
import { useLocale } from "./Locale";
import { Modal } from "./Modal";

const errors: Record<string, string> = {
  "Save drafts and review pending changes first.":
    "请先保存草稿并处理待审核的更改。",
  "File changed on disk. Review it before continuing.":
    "磁盘文件已更新，请核对内容后重试。",
  "File changed during move. Review both locations.":
    "移动期间文件发生变化，请检查原位置和目标位置。",
  "A file already exists at the destination.": "目标位置已有同名文件。",
  "The file already exists. Open it before editing.":
    "文件已存在，请先打开并检查内容。",
};

export type SourceEntry = { path: string; revision: string; token?: string };
export function ProjectFileActions({
  project,
  entry,
  batch,
  workspace,
  mode,
  destination,
  close,
}: {
  project: ProjectInfo;
  entry: SourceEntry | null;
  batch?: SourceEntry[];
  workspace: ProjectWorkspace;
  mode?: "rename" | "move" | "trash";
  destination?: string;
  close: (restoreFocus?: boolean) => void;
}) {
  const { chinese: cn } = useLocale();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const input = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState(destination ?? (batch ? "" : entry?.path ?? ""));
  const [done, setDone] = useState<string[]>([]);
  const pending = batch?.filter((item) => !done.includes(item.path));
  const deleting = mode === "trash";
  const [files, setFiles] = useState<SourceEntry[]>();
  const [plan, setPlan] = useState<MovePlan>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (entry) {
      const field = input.current;
      if (field && batch) field.select();
      else if (field)
        field.setSelectionRange(
          field.value.lastIndexOf("/") + 1,
          field.value.lastIndexOf("."),
        );
      return;
    }
    const controller = new AbortController();
    projectsAPI
      .trash(project.id, controller.signal)
      .then((r) => setFiles(r.files))
      .catch(() => {
        if (!controller.signal.aborted)
          setError(t("Cannot load deleted files.", "无法读取已删除的文件。"));
      });
    return () => controller.abort();
  }, [project.id, entry, retry]);
  const title = !entry
    ? t("Deleted files", "已删除的文件")
    : deleting
      ? batch ? t("Move files to trash?", "将所选文件移入回收站？")
        : t("Move file to trash?", "将文件移入回收站？")
      : batch ? t("Move files", "移动文件")
      : t("Rename or move", "重命名或移动");
  const destinationFor = (path: string) =>
    (target === "." ? "" : target + "/") + path.split("/").at(-1);
  const destinations = pending?.map((item) => destinationFor(item.path)) ?? [];
  const collision = destinations.find((path, index) =>
    destinations.indexOf(path) !== index ||
    [...(project.files ?? []), ...(project.documents ?? [])].some((file) => file.path === path && pending?.[index].path !== path),
  );
  const invalid = destinations.map((path) => pathIssue(path, true)).find(Boolean);
  const issue = batch
    ? deleting || !target ? "" :
      pathHint(pathIssue(target), cn) ||
      pathHint(invalid, cn) ||
      (collision ? t("Already exists", "文件已存在") + " · " + collision : "")
    : entry && !deleting && target !== entry.path
      ? pathHint(pathIssue(target, true), cn) ||
        (target.slice(target.lastIndexOf(".")).toLowerCase() !==
        entry.path.slice(entry.path.lastIndexOf(".")).toLowerCase()
          ? t("Keep the file extension.", "请保留原扩展名。")
          : [...(project.files ?? []), ...(project.documents ?? [])].some((f) => f.path === target)
            ? t("A file already exists here.", "目标位置已有同名文件。")
            : "")
      : "";
  const busy = workspace.busy;
  const unchanged = pending
    ? !target || pending.every((item) => destinationFor(item.path) === item.path)
    : target === entry?.path;
  async function apply(file: SourceEntry, action: FileOperation["action"]) {
    setError("");
    const operations = (pending ?? [file]).map((item) => ({
      action,
      path: item.path,
      expected_revision: item.revision,
      token: item.token,
      target: action === "move" ? (batch ? destinationFor(item.path) : target) : undefined,
    })).filter((op) => op.path !== op.target);
    try {
      const review = workspace.planMove(project, operations);
      if (review) return setPlan(review);
    } catch (problem) {
      const message = (problem as Error).message;
      return setError(cn ? errors[message] ?? message : message);
    }
    const success = await workspace.changeFiles(
      project,
      operations,
      (message) =>
        setError(cn ? (errors[message] ?? `操作失败。${message}`) : message),
      (path) => { if (batch) setDone((prev) => [...prev, path]); },
    );
    if (success) close();
  }
  if (plan) {
    return (
      <RefactorReview
        label={plan.actions.map(op => op.path + " → " + op.target).join(", ")}
        files={plan.edits}
        cancel={t("Cancel", "取消")}
        apply={t("Move and update imports", "移动并更新导入")}
        busy={busy}
        error={error || (plan.hash !== project.snapshot_hash ? t("Project changed.", "项目已更改。") : "")}
        onClose={() => close()}
        onApply={async () => {
          if (await workspace.refactor(plan, setError)) close();
        }}
      />
    );
  }
  if (entry && mode === "rename") {
    const prefix = entry.path.slice(0, entry.path.lastIndexOf("/") + 1);
    const name = target.slice(prefix.length);
    const problem = /[/\\]/.test(name)
      ? t("Use Move to change folders.", "更改目录请使用移动。")
      : issue || error;
    return (
      <form
        className="fq-inline-rename"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || problem || !name.trim()) return;
          if (target === entry.path) close();
          else void apply(entry, "move");
        }}
      >
        <input
          ref={input}
          autoFocus
          readOnly={busy}
          aria-label={t("Rename file", "重命名文件")}
          title={project.truncated ? t("Rename without updating imports", "仅重命名，不更新导入") : undefined}
          aria-invalid={!!problem}
          spellCheck={false}
          value={name}
          onBlur={() => { if (!busy) close(); }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.stopPropagation();
              if (!busy) close(true);
            }
          }}
          onChange={(event) => {
            setTarget(prefix + event.target.value);
            setError("");
          }}
        />
        {problem && <span role="alert">{problem}</span>}
      </form>
    );
  }
  return (
    <Modal
      className="fq-file-actions"
      label={title}
      initialFocus={input}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        {!busy && (
          <CloseButton
            label={t("Close file actions", "关闭文件操作")}
            onClick={() => close()}
          />
        )}
      </header>
      {entry ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && !issue && !deleting && !unchanged)
              void apply(entry, "move");
          }}
        >
          {batch ? (
            <div className="fq-batch-paths">
              {batch.map(({ path }) => (
                <div key={path}>{done.includes(path) && "✓ "}<bdi>{path}</bdi></div>
              ))}
            </div>
          ) : <p><bdi>{entry.path}</bdi></p>}
          {deleting ? batch ? null : (
            <p>
              {t(
                "A local recovery copy will be kept under Deleted files. This removes the file from the project.",
                "从项目中移除文件并保留本地恢复副本。可在「已删除的文件」中还原。",
              )}
            </p>
          ) : (
            <>
              <label>
                {batch ? t("Destination folder", "目标文件夹") : t("Project-relative path", "项目内路径")}
                <input
                  ref={input}
                  disabled={busy}
                  value={target}
                  spellCheck={false}
                  aria-invalid={!!issue}
                  onChange={(e) => {
                    setTarget(e.target.value);
                    setError("");
                  }}
                />
              </label>
            </>
          )}
          {(issue || error) && <p role="alert">{issue || error}</p>}
          <footer>
            <button
              type="button"
              disabled={busy}
              onClick={() => close()}
            >
              {t("Cancel", "取消")}
            </button>
            {deleting ? (
              <button
                key="trash"
                className="file-danger"
                type="button"
                disabled={busy}
                onClick={() => void apply(entry, "trash")}
              >
                {t("Move to trash", "移入回收站")}
              </button>
            ) : (
              <button
                key="move"
                className="primary"
                type="submit"
                disabled={busy || !!issue || unchanged}
              >
                {project.truncated && (batch ?? [entry]).some(f => /\.py$/i.test(f.path))
                  ? t("Move without updating imports", "仅移动，不更新导入") : t("Apply", "应用")}
              </button>
            )}
          </footer>
        </form>
      ) : (
        <>
          {error && (
            <p role="alert">
              {error}{" "}
              {!files && (
                <button
                  onClick={() => {
                    setError("");
                    setRetry(retry + 1);
                  }}
                >
                  {t("Retry", "重试")}
                </button>
              )}
            </p>
          )}
          {!files && !error && (
            <p role="status">{t("Loading…", "正在读取…")}</p>
          )}
          {files?.length === 0 && (
            <p>{t("No deleted files", "没有已删除的文件")}</p>
          )}
          {files?.map((file) => (
            <div className="file-restore" key={file.token}>
              <bdi>{file.path}</bdi>
              <button
                disabled={busy}
                onClick={() => void apply(file, "restore")}
              >
                {t("Restore", "还原")}
              </button>
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}
