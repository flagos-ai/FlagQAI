import { circuitProject, jobProject } from "../state/project-session";
import { useLocale } from "./Locale";
import { SourceControl } from "./SourceControl";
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
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";

type File = NonNullable<ProjectInfo["files"]>[number];
function FileTree({
  files,
  prefix = "",
  selected,
  busy,
  onOpen,
  folders,
  searching,
}: {
  files: File[];
  prefix?: string;
  selected?: string;
  busy: boolean;
  onOpen: (path: string, preview: boolean) => void;
  folders: ReturnType<typeof useProjectFolders>;
  searching: boolean;
}) {
  const directories = [
    ...new Set(
      files
        .map((file) => file.path.slice(prefix.length))
        .filter((path) => path.includes("/"))
        .map((path) => path.split("/")[0]),
    ),
  ];
  return (
    <>
      {directories.map((folder) => (
        <details
          className="fq-project-folder"
          key={`${folder}:${searching ? "search" : "tree"}`}
          open={searching || !folders.closed.includes(prefix + folder)}
        >
          <summary
            onClick={(event) => {
              // Keep one source of truth. Native asynchronous toggle events can
              // race a polling rerender and restore the previous open state.
              event.preventDefault();
              if (!searching)
                folders.toggle(
                  prefix + folder,
                  !folders.closed.includes(prefix + folder),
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
          <FileTree
            files={files.filter((file) =>
              file.path.startsWith(prefix + folder + "/"),
            )}
            prefix={prefix + folder + "/"}
            selected={selected}
            busy={busy}
            onOpen={onOpen}
            folders={folders}
            searching={searching}
          />
        </details>
      ))}
      {files
        .filter((file) => !file.path.slice(prefix.length).includes("/"))
        .map((file) => (
          <button
            key={file.path}
            aria-label={`Open ${file.path}`}
            title={file.path}
            className={selected === file.path ? "selected" : ""}
            aria-current={selected === file.path ? "true" : undefined}
            aria-busy={busy}
            onClick={(e) => onOpen(file.path, e.detail < 2)}
          >
            <span aria-hidden="true" className="fq-project-file-kind">
              <UIIcon
                name={file.kind === "artifact" ? "circuit" : "file"}
                size={14}
              />
            </span>
            <span className="fq-project-file-name">
              {file.path.split("/").at(-1)}
            </span>
            {file.kind === "artifact" && (
              <small title="Read-only experiment">.fqx</small>
            )}
          </button>
        ))}
    </>
  );
}
export function ProjectExplorer({
  chooseProject,
  onChooserShown,
  onRemote,
  welcome,
  onTask,
  state,
  workspace,
  dispatch,
}: {
  dispatch: React.Dispatch<WorkspaceAction>;
  state: WorkspaceState;
  workspace: ProjectWorkspace;
  chooseProject: boolean;
  onChooserShown: () => void;
  onRemote: () => void;
  welcome?: React.ReactNode;
  onTask: () => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const project = state.project;
  const [control, setControl] = useState(false);
  const [opening, setOpening] = useState(false),
    [mode, setMode] = useState<"open" | "create">("open"),
    [path, setPath] = useState("."),
    [file, setFile] = useState(""),
    [creating, setCreating] = useState(false),
    [query, setQuery] = useState("");
  const [creatingFile, setCreatingFile] = useState(false);
  const createLock = useRef(false);
  const chooserVersion = useRef(0);
  const chooserErrorId = useId();
  const [attemptedProject, setAttemptedProject] = useState<number | null>(null);
  const projectLock = useRef(false);
  const [pendingProject, setPendingProject] = useState<{
    version: number;
    create: boolean;
  } | null>(null);
  const showChooser = () => {
    chooserVersion.current++;
    setAttemptedProject(null);
    setOpening(true);
  };
  useEffect(() => {
    if (!chooseProject) return;
    setMode("open");
    setPath(project?.path ?? ".");
    showChooser();
    onChooserShown();
  }, [chooseProject]);
  const closeChooser = () => {
    chooserVersion.current++;
    setOpening(false);
  };
  const editChooser = () => {
    chooserVersion.current++;
    setAttemptedProject(null);
  };
  const chooserError =
    attemptedProject === chooserVersion.current ? workspace.error : "";
  const pathInput = useRef<HTMLInputElement>(null);
  const newFileButton = useRef<HTMLButtonElement>(null);
  const fileSearch = useRef<HTMLInputElement>(null);

  const search = query.trim().toLowerCase();
  const matchingFiles = (project?.files || []).filter((item) =>
    item.path.toLowerCase().includes(search),
  );
  useEffect(() => {
    setCreating(false);
    setFile("");
    setQuery("");
  }, [project?.id]);
  const folders = useProjectFolders(project?.id);
  const openProject = async (value: string, create = false) => {
    if (projectLock.current || workspace.busy || !value.trim()) return;
    projectLock.current = true;
    const version = chooserVersion.current;
    setAttemptedProject(version);
    setPendingProject({ version, create });
    try {
      if (await workspace.openProject(value, create)) {
        if (version === chooserVersion.current) closeChooser();
      }
    } finally {
      projectLock.current = false;
      setPendingProject(null);
    }
  };
  const outputs = state.programs.filter(
    (program) => project && circuitProject(state, program) === project.id,
  );
  const jobs = state.jobs.filter(
    (job) => project && jobProject(state, job) === project.id,
  );
  return (
    <div className="fq-library-body fq-project-explorer">
      {opening && (
        <Modal
          className="fq-project-dialog"
          label="Open local project"
          onClose={closeChooser}
          initialFocus={pathInput}
        >
          <header>
            <h2>{mode === "open" ? tr("Open project") : "New project"}</h2>
            <CloseButton label="Close project chooser" onClick={closeChooser} />
          </header>
          <div
            className="fq-project-mode"
            role="group"
            aria-label="Project action"
          >
            <button
              aria-pressed={mode === "open"}
              disabled={workspace.busy}
              onClick={() => {
                editChooser();
                setMode("open");
              }}
            >
              Open existing
            </button>
            <button
              aria-pressed={mode === "create"}
              disabled={workspace.busy}
              onClick={() => {
                editChooser();
                setMode("create");
                if (path === ".") setPath("");
              }}
            >
              Create new
            </button>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void openProject(path, mode === "create");
            }}
          >
            <label>
              Folder path
              <input
                ref={pathInput}
                aria-label="Project directory"
                value={path}
                onChange={(event) => {
                  editChooser();
                  setPath(event.target.value);
                }}
                aria-invalid={!!chooserError}
                aria-describedby={chooserError ? chooserErrorId : undefined}
                placeholder="experiments/bell"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                  }
                }}
              />
            </label>
            <p className="fq-project-hint">
              Choose a folder inside your local workspace. Relative and full
              paths are supported.
            </p>
            <details>
              <summary>Workspace location</summary>
              <code>
                {workspace.registry.workspace_root ||
                  "Configured Agent workspace"}
              </code>
            </details>
            {chooserError && (
              <p role="alert" id={chooserErrorId}>
                {chooserError}
              </p>
            )}
            <footer>
              <button type="button" onClick={closeChooser}>
                {tr("Cancel")}
              </button>
              <button
                className="primary"
                disabled={
                  workspace.busy ||
                  !path.trim() ||
                  (mode === "create" && path === ".")
                }
              >
                {workspace.busy
                  ? pendingProject?.version === chooserVersion.current
                    ? pendingProject.create
                      ? "Creating…"
                      : "Opening…"
                    : "Waiting…"
                  : mode === "create"
                    ? "Create folder"
                    : "Open folder"}
              </button>
            </footer>
          </form>
          {!!workspace.registry.projects.length && mode === "open" && (
            <section className="fq-project-recents">
              <small className="eyebrow">RECENT PROJECTS</small>
              {workspace.registry.projects.map((item) => (
                <button
                  key={item.id}
                  disabled={workspace.busy}
                  onClick={() => void openProject(item.path)}
                >
                  <b>{item.name}</b>
                  <small>{item.path}</small>
                </button>
              ))}
            </section>
          )}
        </Modal>
      )}
      {project && (
        <button className="fq-open-remote" onClick={onRemote}>
          <UIIcon name="plug" size={15} />
          {tr("Open remote folder")}
        </button>
      )}
      {workspace.error && !opening && <p role="alert">{workspace.error}</p>}
      {project ? (
        <>
          {control && (
            <SourceControl
              key={project.id}
              state={state}
              dispatch={dispatch}
              close={() => setControl(false)}
            />
          )}
          <div className="fq-project-heading">
            <span title={project.root}>
              <b>{cn ? "文件" : "Files"}</b>
            </span>
            <button
              className="fq-sc-trigger"
              aria-label="Project task"
              title="Generate, verify and review Python changes"
              onClick={onTask}
            >
              Agent task
            </button>
            <button
              className="fq-sc-trigger"
              aria-label="Source control"
              title="Git changes, drafts and project checkpoints"
              onClick={() => setControl(true)}
            >
              {tr("Changes")}
            </button>
            <button
              aria-label="Change project"
              title="Open another project"
              onClick={() => {
                setPath(project.path);
                setMode("open");
                showChooser();
              }}
            >
              <UIIcon name="more" />
            </button>
          </div>
          <div className="fq-project-file-tools">
            <div className="fq-project-file-search">
              <input
                ref={fileSearch}
                aria-label="Find project file"
                placeholder="Find a file…"
                value={query}
                maxLength={256}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !query) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (!event.nativeEvent.isComposing) setQuery("");
                }}
              />
              {!!query && (
                <button
                  type="button"
                  aria-label="Clear project file search"
                  title="Clear search"
                  onClick={() => {
                    setQuery("");
                    fileSearch.current?.focus({ preventScroll: true });
                  }}
                >
                  <UIIcon name="close" size={12} />
                </button>
              )}
            </div>
            <button
              aria-label="New file"
              ref={newFileButton}
              title="New Python or OpenQASM file"
              aria-expanded={creating}
              onClick={() => setCreating(!creating)}
            >
              <UIIcon name="plus" />
            </button>
          </div>
          {creating && (
            <form
              className="fq-project-create"
              aria-busy={creatingFile}
              onSubmit={(event) => {
                event.preventDefault();
                if (createLock.current || workspace.busy || !file.trim())
                  return;
                createLock.current = true;
                setCreatingFile(true);
                void workspace
                  .createFile(file)
                  .then((saved) => {
                    if (saved) {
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
                aria-label="New project file"
                placeholder="src/main.py"
                value={file}
                onChange={(event) => setFile(event.target.value)}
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
                aria-label="Create project file"
                disabled={creatingFile || workspace.busy || !file.trim()}
              >
                {creatingFile ? "Creating…" : "Add"}
              </button>
            </form>
          )}
          <div className="fq-project-tree" aria-label="Project files">
            <FileTree
              files={matchingFiles}
              busy={workspace.busy}
              folders={folders}
              searching={!!search}
              selected={
                state.editorLink?.project?.id === project.id
                  ? state.editorLink.project.path
                  : undefined
              }
              onOpen={(path, preview) => void workspace.openFile(path, preview)}
            />
          </div>
          {!project.files?.length && (
            <div className="fq-project-empty">
              <p>Your project is ready.</p>
              <small>
                Add a Python or OpenQASM file. Files created by Agent appear
                here too.
              </small>
              <button onClick={() => setCreating(true)}>
                Create first file
              </button>
            </div>
          )}
          {!!search && !!project.files?.length && !matchingFiles.length && (
            <p className="fq-project-hint" role="status">
              No matching files. Clear the search to show all files.
            </p>
          )}
          {!!outputs.length && (
            <details className="fq-project-outputs" open>
              <summary>{tr("Circuits")} <small>{outputs.length}</small></summary>
              {outputs.map(program => (
                <button key={program.id} onClick={() => dispatch({ type: "open-circuit", program })}>
                  <UIIcon name="circuit" />
                  <span>
                    {program.experiment?.filename || program.name}
                    <small>{program.compiled.qubits} {cn ? "量子比特" : program.compiled.qubits === 1 ? "qubit" : "qubits"} · {program.origin?.project?.entry ?? (program.experiment ? "Python" : "OpenQASM")}</small>
                  </span>
                </button>
              ))}
            </details>
          )}
          {!!jobs.length && (
            <details className="fq-project-outputs" open>
              <summary>{tr("Jobs")} <small>{jobs.length}</small></summary>
              {jobs.map(job => (
                <button key={job.id} onClick={() => {
                  dispatch({ type: "job", id: job.id });
                  dispatch({ type: "navigate", page: "jobs" });
                }}>
                  <UIIcon name="clock" />
                  <span>{job.name}<small>{tr(job.status)} · {job.request.shots} {tr("Shots")}</small></span>
                </button>
              ))}
            </details>
          )}
          <details className="fq-project-location">
            <summary>Project details</summary>
            <code>{project.root}</code>
            <p>Python · OpenQASM · read-only .fqx</p>
            {project.truncated && (
              <p role="status">
                File list limited. Open a smaller folder to run this project.
              </p>
            )}
            {project.errors?.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </details>
        </>
      ) : (
        <section className="fq-project-start" aria-label={tr("Local files")}>
          <h3>{cn ? "打开工作区" : "Open a workspace"}</h3>
          <p>
            {cn
              ? "选择项目文件所在的位置。"
              : "Choose where your project files live."}
          </p>
          <div className="fq-start-options">
            <button
              aria-label={tr("Open project")}
              onClick={() => {
                setMode("open");
                showChooser();
              }}
            >
              <UIIcon name="folder" size={19} />
              <span>
                <b>{tr("Open project")}</b>
                <small>{cn ? "本机文件夹" : "Local folder"}</small>
              </span>
              <UIIcon name="chevron" size={14} />
            </button>
            <button aria-label={tr("Open remote folder")} onClick={onRemote}>
              <UIIcon name="server" size={19} />
              <span>
                <b>{tr("Open remote folder")}</b>
                <small>{cn ? "通过 SSH 连接" : "Connect via SSH"}</small>
              </span>
              <UIIcon name="chevron" size={14} />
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
                  {item.name}
                </button>
              ))}
            </section>
          )}
          {welcome}
        </section>
      )}
      <ResearchProjects dispatch={dispatch} />
    </div>
  );
}
