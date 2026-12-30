import { ProjectFileIcon } from "./ProjectFileIcon";
import { useDirectoryPage } from "../hooks/useDirectoryPage";
import { FileMenu } from "./FileMenu";
import { circuitProject, jobProject } from "../state/project-session";
import { useLocale } from "./Locale";
import { ResearchProjects } from "./ResearchProjects";
import { UIIcon } from "./UIIcon";
import { useProjectFolders } from "../hooks/useProjectFolders";
import { useEffect, useId, useRef, useState } from "react";
import type { ProjectWorkspace } from "../hooks/useProjectWorkspace";
import type {
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
import type { ProjectInfo } from "../state/project-workspace";
import { ProjectFileActions, type SourceEntry } from "./ProjectFileActions";
import { pathHint, pathIssue } from "../state/project-picker";

export type AgentFileReview = {pending?:boolean; added?:boolean; missing?:boolean; open:()=>void};
type File = NonNullable<ProjectInfo["files"]>[number] | NonNullable<ProjectInfo["documents"]>[number];
function navigateTree(event: React.KeyboardEvent<HTMLDivElement>) {
  const { key, currentTarget, target } = event;
  if (!(target instanceof HTMLElement) || event.altKey || event.metaKey || event.ctrlKey) return;
  if (!["ArrowDown", "ArrowUp", "Home", "End", "ArrowLeft", "ArrowRight"].includes(key)) return;
  const rows = Array.from(currentTarget.querySelectorAll<HTMLElement>(
    "summary, .fq-file-row > button:first-child",
  )).filter((el) => {
    const parent = el.tagName === "SUMMARY" ? el.parentElement?.parentElement : el.parentElement;
    return !parent?.closest("details:not([open])");
  });
  const index = rows.indexOf(target);
  if (index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const folder = target.closest("details");
  if (key === "ArrowLeft") {
    if (target.matches("summary") && folder?.open) target.click();
    else target.parentElement?.parentElement?.closest("details")?.querySelector("summary")?.focus();
  } else if (key === "ArrowRight") {
    if (!target.matches("summary")) return;
    if (folder?.open) folder.querySelector<HTMLElement>(":scope > details > summary, :scope > .fq-file-row > button:first-child")?.focus();
    else target.click();
  } else if (key === "Home") rows[0]?.focus();
  else if (key === "End") rows.at(-1)?.focus();
  else rows[index + (key === "ArrowDown" ? 1 : -1)]?.focus();
}

function FileTree({
  files: knownFiles,
  reviews,
  paths: knownPaths,
  lazy,
  query = "",
  prefix = "",
  selected,
  marked,
  busy,
  onOpen,
  rename,
  folders,
  searching,
}: {
  files: File[];
  reviews: Map<string, AgentFileReview>;
  paths: string[];
  lazy?: string;
  query?: string;
  prefix?: string;
  selected?: string;
  marked: string[];
  busy: boolean;
  rename?: { path: string; form: React.ReactNode };
  onOpen: (path: string, preview: boolean) => void;
  folders: ReturnType<typeof useProjectFolders>;
  searching: boolean;
}) {
  const { chinese: cn } = useLocale();
  const reveal = lazy && !searching && selected?.startsWith(prefix)
    ? prefix + selected.slice(prefix.length).split("/")[0] : "";
  const {page, error, remaining, more, previous, offset} = useDirectoryPage(
    lazy, prefix.slice(0,-1), query, busy, reveal,
  );
  const firstRow = useRef<HTMLElement | null>(null);
  const displayedOffset = page?.offset ?? 0;
  const previousOffset = useRef(displayedOffset);
  useEffect(() => {
    if (previousOffset.current === displayedOffset) return;
    previousOffset.current = displayedOffset;
    firstRow.current?.focus({ preventScroll: true });
    firstRow.current?.scrollIntoView({ block: "nearest" });
  }, [displayedOffset]);
  const files = lazy ? page?.files ?? [] : knownFiles;
  const paths = lazy ? page?.folders ?? [] : knownPaths;
  const flat = !!lazy && searching;
  const directories = flat ? [] : [
    ...new Set(
      [...files.map(file => file.path), ...paths.map(path => path + "/")]
        .map(path => path.slice(prefix.length))
        .filter((path) => path.includes("/"))
        .map((path) => path.split("/")[0]),
    ),
  ].sort((a,b) => a.localeCompare(b));
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {lazy && !page && !error && <span role="status">{cn ? "加载中…" : "Loading…"}</span>}
      {flat && page && !page.total && <p role="status">{cn ? "未找到匹配文件" : "No matching files."}</p>}
      {displayedOffset > 0 && <button type="button" disabled={offset !== displayedOffset} onClick={previous}>
        {cn ? "上一页" : "Previous page"}
      </button>}
      {directories.map((folder, index) => (
        <details
          className="fq-project-folder"
          key={`${folder}:${searching ? "search" : "tree"}`}
          open={searching || !folders.folded(prefix + folder)}
        >
          <summary
            ref={index === 0 ? node => { firstRow.current = node; } : undefined}
            data-folder={prefix + folder}
            onClick={(event) => {
              // Keep one source of truth. Native asynchronous toggle events can
              // race a polling rerender and restore the previous open state.
              if (searching) return;
              event.preventDefault();
              folders.toggle(
                prefix + folder,
                !folders.folded(prefix + folder),
              );
            }}
          >
            <UIIcon
              name="chevron"
              size={12}
              className="fq-project-folder-chevron"
            />
            <UIIcon name="folder" size={14} />
            <span className="fq-project-file-name" title={prefix + folder}>
              {folder}
            </span>
          </summary>
          {(searching || !folders.folded(prefix + folder)) && <FileTree
            lazy={lazy}
            paths={lazy ? [] : paths.filter(path => path.startsWith(prefix + folder + "/"))}
            files={lazy ? [] : files.filter((file) =>
              file.path.startsWith(prefix + folder + "/"),
            )}
            prefix={prefix + folder + "/"}
            selected={selected}
            marked={marked}
            busy={busy}
            reviews={reviews}
            onOpen={onOpen}
            rename={rename}
            folders={folders}
            searching={searching}
          />}
        </details>
      ))}
      {files
        .filter((file) => flat || !file.path.slice(prefix.length).includes("/"))
        .map((file, index) => rename?.path === file.path ? (
          <div key={file.path} className="fq-file-row">{rename.form}</div>
        ) : (
          <div
            className="fq-file-row"
            key={file.path}
            data-path={file.path}
            data-source={file.revision}
            draggable={!!file.revision && !busy}
          >
            <button
              ref={!directories.length && index === 0 ? node => { firstRow.current = node; } : undefined}
              aria-label={cn ? `打开 ${file.path}` : `Open ${file.path}`}
              title={file.path}
              className={(marked.length ? marked.includes(file.path) : selected === file.path) ? "selected" : ""}
              aria-pressed={marked.length ? marked.includes(file.path) : undefined}
              aria-current={selected === file.path ? "true" : undefined}
              aria-busy={busy}
              onClick={(e) => onOpen(file.path, e.detail < 2)}
            >
              <ProjectFileIcon path={file.path} />
              <span className="fq-project-file-name">
                {flat ? file.path : file.path.split("/").at(-1)}
              </span>
              {file.kind === "artifact" && (
                <small title="Read-only experiment">.fqx</small>
              )}
            </button>
            {reviews.has(file.path) && (
              <button className="fq-agent-file-mark" data-pending={!!reviews.get(file.path)?.pending}
                aria-label={cn ? "审阅 Agent 更改 " + file.path : "Review Agent changes in " + file.path}
                title={cn ? "审阅 Agent 更改" : "Review Agent changes"}
                disabled={busy}
                onClick={() => reviews.get(file.path)?.open()}>
                {reviews.get(file.path)?.added ? "+" : <UIIcon name="changes" size={14}/>}
              </button>
            )}
            {file.revision && (
              <button
                className="fq-file-more"
                disabled={busy}
                title={cn ? "文件操作" : "File actions"}
                aria-label={
                  cn ? `文件操作 ${file.path}` : `File actions for ${file.path}`
                }
                aria-haspopup="menu"
              >
                <UIIcon name="more" size={14} />
              </button>
            )}
          </div>
        ))}
      {remaining > 0 && <button type="button" disabled={offset !== displayedOffset} onClick={more}>
        {cn ? "加载更多" : "Show more"} ({remaining})
      </button>}
    </>
  );
}
export function ProjectExplorer({
  projectLabel,
  reviews = new Map<string, AgentFileReview>(),
  documentPath,
  showChooser,
  openProject,
  onRemote,
  welcome,
  onTask,
  onGit,
  state,
  workspace,
  dispatch,
}: {
  dispatch: React.Dispatch<WorkspaceAction>;
  state: WorkspaceState;
  workspace: ProjectWorkspace;
  documentPath?:string;
  reviews?: Map<string, AgentFileReview>;
  projectLabel: (project: ProjectInfo) => string;
  showChooser: () => void;
  openProject: (path: string) => Promise<void>;
  onRemote: () => void;
  welcome?: React.ReactNode;
  onTask: () => void;
  onGit: () => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const project = state.project;
  const undoFiles = workspace.undoFiles ?? workspace.undoMove;
  const undoLabel = workspace.undoKind === "create" ? (cn ? "撤销新建文件" : "Undo create file")
    : workspace.undoKind === "paste" ? (cn ? "撤销粘贴" : "Undo paste")
    : workspace.undoKind === "restore" ? (cn ? "撤销删除" : "Undo delete")
    : workspace.undoKind === "move" ? (cn ? "撤销文件更改" : "Undo file change")
    : (cn ? "撤销移动和导入修改" : "Undo move and imports");
  const undoTarget = typeof workspace.undoTarget === "number"
    ? (cn ? workspace.undoTarget + " 个文件" : workspace.undoTarget + " files")
    : workspace.undoTarget;
  const undoItem = workspace.undoFiles && (
    <>
      <hr />
      <button role="menuitem" onClick={workspace.undoFiles} title={undoTarget}>
        {undoLabel}
        <bdi className="fq-undo-target">{undoTarget}</bdi>
      </button>
    </>
  );
  const [action, setAction] = useState<{
    entry: SourceEntry;
    mode: "rename" | "move" | "trash";
    batch?: SourceEntry[];
    destination?: string;
  } | null>();
  const [menu, setMenu] = useState<{
    entry: SourceEntry;
    batch?: SourceEntry[];
    origin: HTMLElement;
    x: number;
    y: number;
  }>();
  const [directoryMenu, setDirectoryMenu] = useState<{
    path: string; origin: HTMLElement; x: number; y: number;
  }>();
  const drag = useRef<SourceEntry | undefined>(undefined);
  const tree = useRef<HTMLDivElement>(null);
  const [marked, setMarked] = useState<string[]>([]);
  const anchor = useRef("");
  function resetSelection() {
    setMarked([]);
    anchor.current = "";
  }
  function visibleFiles() {
    return Array.from(tree.current?.querySelectorAll<HTMLElement>("[data-source]") ?? [])
      .filter((row) => !row.closest("details:not([open])"));
  }
  function batchFor(entry: SourceEntry) {
    if (marked.length < 2 || !marked.includes(entry.path)) return;
    const files = visibleFiles().filter((row) => marked.includes(row.dataset.path!))
      .map(source).filter((item): item is SourceEntry => !!item);
    return files.length > 1 ? files : undefined;
  }
  function selectFile(event: React.MouseEvent<HTMLDivElement>) {
    const target = event.target as Element;
    if (target.closest(".fq-file-more,.fq-agent-file-mark,input")) return;
    const path = target.closest<HTMLElement>("[data-source]")?.dataset.path;
    if (!path) return resetSelection();
    const toggle = event.ctrlKey || event.metaKey;
    if (event.shiftKey || toggle) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        const paths = visibleFiles().map((row) => row.dataset.path!);
        const index = paths.indexOf(path);
        const start = paths.indexOf(anchor.current);
        if (start !== -1) {
          const range = paths.slice(Math.min(start, index), Math.max(start, index) + 1);
          setMarked(toggle ? [...new Set([...marked, ...range])] : range);
          return;
        }
      }
      const current = marked.length ? marked : anchor.current ? [anchor.current] : [];
      const next = current.includes(path) ? current.filter((p) => p !== path) : [...current, path];
      if (!next.length) return resetSelection();
      setMarked(next);
    } else setMarked([]);
    anchor.current = path;
  }
  function source(target: EventTarget) {
    if (!(target instanceof Element) || workspace.busy || !project) return;
    const row = target.closest<HTMLElement>("[data-path]")?.dataset;
    const path = row?.path;
    if (!path || !row.source) return;
    const tab = state.projectTabs?.find(
      (t) => t.project.id === project.id && t.path === path && !t.closed,
    );
    const link = tab && tab.id === state.activeProjectTab
      ? state.editorLink
      : tab?.editorLink;
    return { path, revision: link?.revision ?? row.source };
  }
  function showActions(event: React.MouseEvent | React.KeyboardEvent) {
    const entry = source(event.target);
    if (!entry) {
      const el = event.target as HTMLElement;
      if (workspace.busy || el.closest(".fq-file-row,input")) return;
      const origin = el.closest("summary") ?? tree.current;
      if (!origin) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = origin.getBoundingClientRect();
      setDirectoryMenu({path: folderAt(el) ?? "", origin,
        x: "clientX" in event ? event.clientX : rect.left,
        y: "clientY" in event ? event.clientY : rect.bottom});
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const origin = (event.target as Element).closest("button") ??
      (event.target as Element).closest("[data-path]")!.querySelector("button")!;
    if (!marked.includes(entry.path)) resetSelection();
    const rect = origin.getBoundingClientRect();
    const pointer = event.type === "contextmenu" && "clientX" in event;
    setMenu({
      entry, origin, batch: batchFor(entry),
      x: pointer ? event.clientX : rect.left,
      y: pointer ? event.clientY : rect.bottom + 3,
    });
  }
  function folderAt(target: EventTarget) {
    return (target as Element).closest<HTMLElement>(".fq-project-folder")
      ?.querySelector<HTMLElement>(":scope > summary")?.dataset.folder;
  }
  function clearDrag() {
    drag.current = undefined;
    tree.current?.removeAttribute("data-drop");
    tree.current?.querySelector("[data-drop]")?.removeAttribute("data-drop");
  }
  const [file, setFile] = useState(""),
    [creating, setCreating] = useState(false),
    [query, setQuery] = useState("");
  const [directory, setDirectory] = useState(false);
  function beginCreate(folder: string, isDirectory: boolean) {
    setSaveError("");
    setFile(folder ? folder + "/" : "");
    setDirectory(isDirectory);
    setCreating(true);
    setQuery("");
  }
  function revealFolder(path: string) {
    const parts = path.split("/");
    parts.forEach((_, i) => folders.toggle(parts.slice(0, i + 1).join("/"), false));
  }
  async function paste(folder: string) {
    if (await workspace.pasteFiles(folder)) {
      resetSelection();
      setQuery("");
      if (folder) revealFolder(folder);
    }
  }
  const [creatingFile, setCreatingFile] = useState(false);
  const [saveError, setSaveError] = useState("");
  const createLock = useRef(false);
  const fileErrorId = useId();
  const fileError = !file || file.endsWith("/")
    ? undefined
    : pathHint(pathIssue(file, !directory), cn) ||
      (file === "." || project?.folders?.includes(file) || project?.files?.some((item) => item.path === file) || project?.documents?.some(item => item.path === file)
        ? cn
          ? "已有同名文件，请打开它或更改名称。"
          : "This file already exists. Open it or choose another name."
        : undefined);

  const newFileButton = useRef<HTMLButtonElement>(null);
  const fileSearch = useRef<HTMLInputElement>(null);

  const search = query.trim().toLowerCase();
  const visible = project?.documents?.length
    ? [...(project.files ?? []), ...project.documents].sort((a,b)=>a.path.localeCompare(b.path))
    : project?.files ?? [];
  const pendingReviews = [...reviews.values()].filter(r => r.pending).length;
  const proposed = [...reviews].filter(([,r])=>r.missing).map(([path])=>({
    path,kind:"source" as const,size:0
  }));
  const matchingFiles = [...visible,...proposed].filter((item) =>
    item.path.toLowerCase().includes(search),
  );
  useEffect(() => {
    setAction(undefined);
    setMenu(undefined);
    setDirectoryMenu(undefined);
    clearDrag();
    setCreating(false);
    setFile("");
    setSaveError("");
    setQuery("");
  }, [project?.id]);
  useEffect(resetSelection, [project?.id, query]);
  const folders = useProjectFolders(project?.id, !!project?.truncated);
  const currentPath = documentPath ?? state.editorLink?.project?.path;
  useEffect(() => {
    if (!currentPath || search || !tree.current) return;
    const root = tree.current;
    const reveal = () => {
      const row = root.querySelector<HTMLElement>('[aria-current="true"]');
      if (!row || row.closest("[data-path]")?.getAttribute("data-path") !== currentPath) return false;
      row.scrollIntoView({block: "nearest", inline: "nearest"});
      return true;
    };
    if (reveal()) return;
    const observer = new MutationObserver(() => {
      if (reveal()) observer.disconnect();
    });
    observer.observe(root, {childList: true, subtree: true});
    return () => observer.disconnect();
  }, [project?.id, currentPath, search]);
  useEffect(() => {
    if ((!project?.truncated && !documentPath) || !currentPath?.includes("/")) return;
    revealFolder(currentPath.slice(0, currentPath.lastIndexOf("/")));
  }, [project?.id, currentPath]);
  const form = project && action !== undefined && (
    <ProjectFileActions
      key={project.id}
      project={project}
      entry={action?.entry ?? null}
      mode={action?.mode}
      batch={action?.batch}
      destination={action?.destination}
      workspace={workspace}
      close={(restoreFocus) => {
        setAction(undefined);
        resetSelection();
        if (restoreFocus && action) requestAnimationFrame(() => {
          tree.current?.querySelector<HTMLButtonElement>(
            `[data-path="${CSS.escape(action.entry.path)}"] > button`,
          )?.focus();
        });
      }}
    />
  );
  const outputs = state.programs.filter(
    (program) => project && circuitProject(state, program) === project.id,
  );
  const jobs = state.jobs.filter(
    (job) => project && jobProject(state, job) === project.id,
  );
  return (
    <div className="fq-library-body fq-project-explorer">
      {workspace.undoMove && (
        <button disabled={workspace.busy} onClick={workspace.undoMove}>{undoLabel}</button>
      )}
      {workspace.error && <p className="fq-project-error" role="alert">{workspace.error}</p>}
      {project ? (
        <>
          {action?.mode !== "rename" && form}
          {directoryMenu && (
            <FileMenu {...directoryMenu} close={() => setDirectoryMenu(undefined)}>
              <button role="menuitem" autoFocus onClick={() => beginCreate(directoryMenu.path, false)}>
                {cn ? "新建文件" : "New file"}
              </button>
              <button role="menuitem" onClick={() => beginCreate(directoryMenu.path, true)}>
                {cn ? "新建文件夹" : "New folder"}
              </button>
              <button role="menuitem" disabled={!workspace.copied} onClick={() => void paste(directoryMenu.path)}>
                {cn ? "粘贴" : "Paste"}
              </button>
              {undoItem}
            </FileMenu>
          )}
          {menu && (
            <FileMenu {...menu} close={() => setMenu(undefined)}>
              <button role="menuitem" autoFocus onClick={() => {
                if (menu.batch) void workspace.openFiles(menu.batch.map((item) => item.path));
                else void workspace.openFile(menu.entry.path);
                resetSelection();
              }}>
                {cn ? "打开" : "Open"}{menu.batch && ` (${menu.batch.length})`}
              </button>
              <button role="menuitem" onClick={() => {
                workspace.copyFiles(menu.batch ?? [menu.entry]);
                menu.origin.focus();
              }}>
                {cn ? "复制" : "Copy"}{menu.batch && ` (${menu.batch.length})`}
              </button>
              {workspace.copied && <button role="menuitem" onClick={() =>
                void paste(menu.entry.path.split("/").slice(0, -1).join("/"))}>
                {cn ? "粘贴" : "Paste"}
              </button>}
              <hr />
              {!menu.batch && <button role="menuitem" onClick={() => setAction({ entry: menu.entry, mode: "rename" })}>
                {cn ? "重命名" : "Rename"}<kbd>F2</kbd>
              </button>}
              <button role="menuitem" onClick={() => setAction({ entry: menu.entry, batch: menu.batch, mode: "move" })}>
                {cn ? "移动…" : "Move…"}
              </button>
              <button className="fq-file-danger" role="menuitem" onClick={() => setAction({ entry: menu.entry, batch: menu.batch, mode: "trash" })}>
                {cn ? "删除…" : "Delete…"}
              </button>
              {undoItem}
            </FileMenu>
          )}
          <div className="fq-project-heading">
            <span
              title={[
                project.root,
                project.truncated &&
                  (cn ? "文件列表不完整" : "Partial file list"),
                ...(project.errors ?? []),
              ]
                .filter(Boolean)
                .join("\n")}
            >
              <b>{cn ? "文件" : "Files"}{pendingReviews > 0 && (
                <span className="fq-review-count" title={cn ? "待审查文件" : "Files awaiting review"}
                  aria-label={cn ? pendingReviews + " 个待审查文件" : pendingReviews + " files awaiting review"}>
                  {pendingReviews}
                </span>
              )}</b>
            </span>
            <button
              className="fq-sc-trigger"
              aria-label={cn ? "项目任务" : "Project task"}
              title={
                cn
                  ? "生成、验证并审阅 Python 更改"
                  : "Generate, verify and review Python changes"
              }
              onClick={onTask}
            >
              <span lang={cn ? "zh" : "en"}>{cn ? "智能体" : "Agent"}</span>{cn ? "任务" : "Task"}
            </button>
            <button
              className="fq-sc-trigger"
              aria-label={cn ? "源代码管理" : "Source control"}
              title={
                cn
                  ? "Git 更改、草稿与项目检查点"
                  : "Git changes, drafts and project checkpoints"
              }
              data-open-git aria-keyshortcuts="Control+Shift+G Meta+Shift+G" onClick={onGit}
            >
              Git
            </button>
            <button
              className="fq-trash-link"
              aria-label={cn ? "已删除的文件" : "Deleted files"}
              title={cn ? "已删除的文件" : "Deleted files"}
              disabled={workspace.busy}
              onClick={() => setAction(null)}
            >
              <UIIcon name="trash" size={15} />
            </button>
          </div>
          <div className="fq-project-file-tools">
            {(project.truncated || !!visible.length) && (
              <div className="fq-project-file-search">
                <input
                  ref={fileSearch}
                  aria-label={cn ? "查找项目文件" : "Find project file"}
                  placeholder={cn ? "查找文件…" : "Find a file…"}
                  value={query}
                  maxLength={256}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "ArrowDown" || (event.key === "Enter" && search)) {
                      event.preventDefault();
                      const first = Array.from(
                        tree.current?.querySelectorAll<HTMLButtonElement>(".fq-file-row > button:first-child") ?? [],
                      ).find((row) => !row.closest("details:not([open])"));
                      if (event.key === "Enter") first?.click();
                      else first?.focus();
                      return;
                    }
                    if (event.key !== "Escape" || !query) return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (!event.nativeEvent.isComposing) setQuery("");
                  }}
                />
                {!!query && (
                  <button
                    type="button"
                    aria-label={
                      cn ? "清空文件搜索" : "Clear project file search"
                    }
                    title={cn ? "清空搜索" : "Clear search"}
                    onClick={() => {
                      setQuery("");
                      fileSearch.current?.focus({ preventScroll: true });
                    }}
                  >
                    <UIIcon name="close" size={12} />
                  </button>
                )}
              </div>
            )}
            <button
              aria-label={cn ? "新建文件" : "New file"}
              ref={newFileButton}
              title={cn ? "新建文件" : "New file"}
              aria-expanded={creating && !directory}
              onClick={() => creating && !directory ? setCreating(false) : beginCreate("", false)}
            >
              <UIIcon name="plus" />
              {!visible.length && (cn ? "新建文件" : "New file")}
            </button>
            <button aria-label={cn ? "新建文件夹" : "New folder"}
              title={cn ? "新建文件夹" : "New folder"}
              aria-expanded={creating && directory}
              onClick={() => creating && directory ? setCreating(false) : beginCreate("", true)}>
              <UIIcon name="newFolder" size={16} />
            </button>
          </div>
          {creating && (
            <form
              className="fq-project-create"
              aria-busy={creatingFile}
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  createLock.current ||
                  workspace.busy ||
                  fileError ||
                  !file.trim() || file.endsWith("/")
                )
                  return;
                createLock.current = true;
                setSaveError("");
                setCreatingFile(true);
                void (directory ? workspace.createFolder : workspace.createFile)(file, setSaveError)
                  .then((saved) => {
                    if (saved) {
                      if (file.includes("/")) revealFolder(file.slice(0,file.lastIndexOf("/")));
                      setFile("");
                      setCreating(false);
                    }
                  })
                  .finally(() => {
                    createLock.current = false;
                    setCreatingFile(false);
                  });
              }}
            >
              <input
                autoFocus
                readOnly={creatingFile}
                aria-invalid={!!fileError || !!saveError}
                aria-describedby={
                  fileError || saveError ? fileErrorId : undefined
                }
                aria-label={directory ? (cn ? "项目文件夹名称" : "New project folder") : cn ? "新项目文件" : "New project file"}
                placeholder={directory ? "src" : "src/main.py"}
                value={file}
                onChange={(event) => {
                  setSaveError("");
                  setFile(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                  }
                  if (event.key !== "Escape") return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (!event.nativeEvent.isComposing) {
                    setCreating(false);
                    newFileButton.current?.focus({ preventScroll: true });
                  }
                }}
              />
              <button
                aria-label={directory ? (cn ? "创建项目文件夹" : "Create project folder") : cn ? "创建项目文件" : "Create project file"}
                disabled={
                  creatingFile || workspace.busy || !!fileError || !file.trim() || file.endsWith("/")
                }
              >
                {creatingFile
                  ? cn
                    ? "创建中…"
                    : "Creating…"
                  : cn
                    ? "添加"
                    : "Add"}
              </button>
            </form>
          )}
          {creating && (fileError || saveError) && (
            <p role="alert" id={fileErrorId}>
              {fileError || saveError}
            </p>
          )}
          <div
            className="fq-project-tree"
            aria-label="Project files"
            tabIndex={-1}
            ref={tree}
            onContextMenu={showActions}
            onClickCapture={selectFile}
            onClick={(event) => {
              if ((event.target as Element).closest(".fq-file-more")) showActions(event);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.target instanceof HTMLInputElement) return;
              if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
                return showActions(event);
              if (event.key === "Escape" && marked.length) {
                event.stopPropagation();
                return resetSelection();
              }
              if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
                const key = event.key.toLowerCase();
                if (key === "z" && undoFiles) {
                  event.preventDefault();
                  event.stopPropagation();
                  void undoFiles();
                  return;
                }
                const item = source(event.target);
                if ((key === "c" && item) || (key === "v" && workspace.copied)) {
                  event.preventDefault();
                  event.stopPropagation();
                  if (key === "c" && item) workspace.copyFiles(batchFor(item) ?? [item]);
                  else void paste(folderAt(event.target) ?? "");
                  return;
                }
              }
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
                event.preventDefault();
                event.stopPropagation();
                setMarked(visibleFiles().map((row) => row.dataset.path!));
                return;
              }
              navigateTree(event);
              const entry = source(event.target);
              if (entry && (event.key === "F2" || event.key === "Delete" ||
                  (event.metaKey && event.key === "Backspace"))) {
                event.preventDefault();
                event.stopPropagation();
                const batch = batchFor(entry);
                if (event.key === "F2" && batch) return;
                setAction({ entry, batch, mode: event.key === "F2" ? "rename" : "trash" });
              }
            }}
            onDragStart={(event) => {
              const entry = source(event.target);
              if (!entry) return;
              drag.current = entry;
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("application/x-flagqai-file", entry.path);
            }}
            onDragOver={(event) => {
              if (!drag.current) return;
              event.preventDefault();
              const root = event.currentTarget;
              const target = (event.target as Element).closest(".fq-project-folder") ?? root;
              const previous = root.querySelector("[data-drop]") ?? root;
              if (previous !== target) previous.removeAttribute("data-drop");
              target.setAttribute("data-drop", "");
            }}
            onDragEnd={clearDrag}
            onDrop={(event) => {
              const entry = drag.current;
              if (!entry) return;
              event.preventDefault();
              clearDrag();
              const folder = folderAt(event.target);
              const destination = (folder ? folder + "/" : "") + entry.path.split("/").at(-1);
              const batch = batchFor(entry);
              if (batch) setAction({ entry, batch, mode: "move", destination: folder ?? "." });
              else if (!workspace.busy && destination !== entry.path)
                setAction({ entry, mode: "move", destination });
            }}
          >
            <FileTree
              key={project.id + ":" + (project.truncated ? search : "")}
              lazy={project.truncated ? project.id : undefined}
              query={search}
              paths={search ? [] : project.folders ?? []}
              reviews={reviews}
              files={matchingFiles}
              marked={marked}
              rename={action?.mode === "rename" ? { path: action.entry.path, form } : undefined}
              busy={workspace.busy}
              folders={folders}
              searching={!!search}
              selected={
                documentPath ?? (state.editorLink?.project?.id === project.id
                  ? state.editorLink.project.path
                  : undefined)
              }
              onOpen={(path, preview) => reviews.get(path)?.missing ? reviews.get(path)!.open() : void workspace.openFile(path, preview)}
            />
          </div>
          {!project.truncated && !!search && !!visible.length && !matchingFiles.length && (
            <p className="fq-project-hint" role="status">
              {cn ? "未找到匹配文件" : "No matching files."}
            </p>
          )}
          {!!outputs.length && (
            <details className="fq-project-outputs" open>
              <summary>
                {tr("Circuits")} <small>{outputs.length}</small>
              </summary>
              {outputs.map((program) => (
                <button
                  title={`${program.compiled.qubits} ${cn ? "量子比特" : program.compiled.qubits === 1 ? "qubit" : "qubits"} · ${program.origin?.project?.entry ?? (program.experiment ? "Python" : "OpenQASM")}`}
                  key={program.id}
                  onClick={() => dispatch({ type: "open-circuit", program })}
                >
                  <UIIcon name="circuit" />
                  <span>{program.experiment?.filename || program.name}</span>
                </button>
              ))}
            </details>
          )}
          {!!jobs.length && (
            <details className="fq-project-outputs" open>
              <summary>
                {tr("Jobs")} <small>{jobs.length}</small>
              </summary>
              {jobs.map((job) => (
                <button
                  title={`${tr(job.status)} · ${job.request.shots} ${tr("Shots")}`}
                  key={job.id}
                  onClick={() => {
                    dispatch({ type: "job", id: job.id });
                    dispatch({ type: "navigate", page: "jobs" });
                  }}
                >
                  <UIIcon name="clock" />
                  <span>{job.name}</span>
                </button>
              ))}
            </details>
          )}
        </>
      ) : (
        <section className="fq-project-start" aria-label={tr("Local files")}>
          <h3 className="fq-sr-only">{cn ? "打开工作区" : "Open a workspace"}</h3>
          <div className="fq-start-options">
            <button onClick={showChooser}>
              <UIIcon name="folder" size={16} />
              {tr("Open project")}
            </button>
            <button onClick={onRemote}>
              <UIIcon name="server" size={16} />
              {tr("Open remote folder")}
            </button>
          </div>
          {!!workspace.registry.projects.length && (
            <section className="fq-project-recents">
              <small className="eyebrow">{tr("RECENT")}</small>
              {workspace.registry.projects.slice(0, 4).map((item) => (
                <button
                  key={item.id}
                  disabled={workspace.busy}
                  title={item.root}
                  onClick={() => void openProject(item.path)}
                >
                  <UIIcon name="clock" size={14} />
                  <bdi>{projectLabel(item)}</bdi>
                </button>
              ))}
            </section>
          )}
        </section>
      )}
      <ResearchProjects dispatch={dispatch} />
      {!project && welcome}
    </div>
  );
}
