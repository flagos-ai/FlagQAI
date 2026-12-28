import { destinations } from "./state/navigation";
import { RunConfiguration } from "./components/RunConfiguration";
import {TurnChanges} from "./components/TurnChanges";
import { ProjectTaskPanel } from "./components/ProjectTaskPanel";
import { useProjectIndex } from "./hooks/useProjectIndex";
import { pythonFailure } from "./state/python-failure";
import { modelFilename } from "./state/model-filename";
import { Commands } from "./components/Commands";
import { usePreference } from "./hooks/usePreference";
import { DiskReview } from "./components/DiskReview";
import { StudyDock } from "./components/StudyDock";
import { ExperimentHub, type ExperimentView } from "./components/ExperimentHub";
import { notebookExamples } from "./state/notebooks";
import {
  notebookContext,
  notebookAttachment,
  type NotebookContext,
} from "./state/notebook-context";
import { ToolbarMenu } from "./components/ToolbarMenu";
import { RemoteWorkspace } from "./components/RemoteWorkspace";
import { ComputeEnvironment } from "./components/ComputeEnvironment";
import { ResearchPackages } from "./components/ResearchPackages";
import { WorkspaceBackupNotice } from "./components/WorkspaceBackupNotice";
import { WorkspaceBackups } from "./components/WorkspaceBackups";
import { JobSources } from "./components/JobSources";
import {
  ThemeButton,
  WorkspaceTheme,
  useWorkspaceTheme,
} from "./components/WorkspaceTheme";
import { UIIcon } from "./components/UIIcon";
import { QuickOpen } from "./components/QuickOpen";
import { workspaceShortcut } from "./state/workspace-continuity";
import { useProjectWorkspace } from "./hooks/useProjectWorkspace";
import { ProjectExplorer } from "./components/ProjectExplorer";
import { importExperiment } from "./api/experiments";
import { modelImportKind, readModelImport } from "./state/model-import";
import { usePythonWorkspace } from "./hooks/usePythonWorkspace";
import { usePlatformBridge } from "./hooks/usePlatformBridge";
import type { AgentAttachment } from "./state/agent-attachments";
import { useEditorSync } from "./hooks/useEditorSync";
import { useAgentConversation } from "./hooks/useAgentConversation";
import { LocaleProvider, useLocale } from "./components/Locale";
import { RuntimeDiagnostics } from "./components/RuntimeDiagnostics";
import { WorkspaceSettings, Welcome, QuickStart } from "./components/WorkspaceSettings";
import { AgentSettings } from "./components/AgentSettings";
import { AgentHistory } from "./components/AgentHistory";
import { CloseButton } from "./components/CloseButton";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./components/Icons";
import { ModelLibrary } from "./components/ModelLibrary";
import { agentTarget } from "./state/agent-target";
import { AgentPanel } from "./components/AgentPanel";
import { Separator } from "./components/Separator";
import { ModelPage } from "./pages/ModelPage";
import { ProgramPage } from "./pages/ProgramPage";
import { useSynthesisStudio } from "./hooks/useSynthesisStudio";
import { SynthesisPanel } from "./components/SynthesisPanel";
import { SynthesisPage, synthesisSelection } from "./pages/SynthesisPage";
import { JobsPage } from "./pages/JobsPage";
import { useQuantumWorkspace } from "./hooks/useQuantumWorkspace";
import { usePanelSize } from "./hooks/usePanelSize";
import type { Page } from "./contracts/quantum-workspace";
import { editorFiles } from "./api/editor-files";
import {
  pythonRepairRequest,
  type PythonRepairRequest,
} from "./state/python-failure";

import { researchTurnsFromProgress } from "./state/research-turns";
import { progressTurns } from "./state/agent-progress";
export default function App() {
  const theme = useWorkspaceTheme();
  return (
    <LocaleProvider><WorkspaceTheme.Provider value={theme}>
      <Workspace theme={theme.theme} />
    </WorkspaceTheme.Provider></LocaleProvider>
  );
}

function Workspace({ theme }: { theme: "light" | "dark" }) {
  const { t: tr, chinese: cn } = useLocale();
  const [workspaceDialog, setWorkspaceDialog] = useState<"research" | "backups">();
  const [diagnostics, setDiagnostics] = useState(false);
  const [settings, setSettings] = useState(false);
  const [remoteNode, setRemoteNode] = useState<string>();
  const [connected, setConnected] = useState(false);
  const [remoteReview, setRemoteReview] = useState(false);
  const parkSSH = useRef<(() => boolean) | null>(null);
  const treeHost = useRef<HTMLElement>(null);
  const editorHost = useRef<HTMLElement>(null);
  const agentHost = useRef<HTMLElement>(null);
  const toolsHost = useRef<HTMLDivElement>(null);
  const [parked, setParked] = useState<{ node: string; name: string; root: string; dirty: boolean }>();
  const sshActive = connected && !parked;
  const [activity, setActivity] = useState({ terminals: 0, grants: 0 });
  const restoreLabel = cn ? "恢复远程工作区" : "Restore remote workspace";
  function openRemote(next?: string) {
    if (parked && next !== undefined) {
      if (next && next !== parked.node) {
        window.alert(cn ? "请先关闭当前远程工作区，再切换节点。" : "Close the current remote workspace before switching nodes.");
      }
      navigate("model");
      setParked(undefined);
      return;
    }
    setParked(undefined);
    setConnected(false);
    setRemoteReview(false);
    setRemoteNode(next);
  }
  const [computeOpen, setComputeOpen] = useState(false);
  const [agentDialog, setAgentDialog] = useState<"providers" | "history">();
  const [welcome, setWelcome] = useState(() => {
    try {
      return !localStorage.getItem("fq-welcome-done") && !localStorage.getItem("fq-react-workspace-v1");
    } catch { return true; }
  });
  const dismissWelcome = () => {
    setWelcome(false);
    try { localStorage.setItem("fq-welcome-done", "1"); } catch {}
  };
  const openGuide = () => {
    dismissWelcome();
    setGuide(true);
  };
  const openDestination = (target: "diagnostics" | "agent" | "compute" | "guide" | "model" | "experiments") => {
    setDiagnostics(false);
    setSettings(false);
    setGuide(false);
    switch (target) {
      case "diagnostics": setDiagnostics(true); break;
      case "agent":
        dispatch({type:"agent", open:true});
        setAgentDialog("providers");
        break;
      case "compute": setComputeOpen(true); break;
      case "guide": openGuide(); break;
      case "model":
        navigate("model");
        setNotebookEditor(v => ({...v, active:false}));
        break;
      case "experiments": setExperiments("Studies"); break;
    }
  };
  const { toggle } = useContext(WorkspaceTheme);

  const [gateTarget, setGateTarget] = useState<{id: string; index: number}>();
  const [jobListHost, setJobListHost] = useState<HTMLDivElement | null>(null);
  const [experiments, setExperiments] = useState<ExperimentView>();
  const [range, setRange] = useState<{ start: number; end: number }>();
  const [pendingAttachment, setPendingAttachment] = useState<AgentAttachment>();
  const [pendingRepair, setPendingRepair] = useState<PythonRepairRequest>();
  const {
      state,
      dispatch,
      compile,
      compilingSource,
      run,
      setActionContext,
      backendLabel,
      backend,
      backupStatus,
      retryBackup,
    } = useQuantumWorkspace(),
    [sidebarWidth, setSidebarWidth] = usePanelSize("sidebar", 280, 170, 480),
    [guide, setGuide] = useState(false),
    [uploadError, setUploadError] = useState("");
  const agent = useAgentConversation(state.project?.id, state.agentOpen);
  const agentProject = useRef(state.project?.id);
  const changingProject = agentProject.current !== state.project?.id;
  useEffect(() => {
    agentProject.current = state.project?.id;
    setPendingRepair(undefined);
    setPendingAttachment(undefined);
    setRange(undefined);
    setAgentDialog(undefined);
  }, [state.project?.id]);
  const [notebookEditor, setNotebookEditor] = useState<{
    active: boolean;
    id?: string;
  }>(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("fq-notebook-editor-v1") || "null",
      );
      return {
        active: saved?.active === true && location.hash !== "#synthesis",
        id: typeof saved?.id === "string" ? saved.id : undefined,
      };
    } catch {
      return { active: false };
    }
  });
  const [notebookSnapshot, setNotebookSnapshot] = useState<NotebookContext>();
  const activeNotebook = useMemo(() => {
    if (state.page !== "model" || !notebookEditor.active) return undefined;
    const entry =
      notebookExamples.find((item) => item.id === notebookEditor.id) ||
      notebookExamples.find(
        (item) => item.path === "community/basic_examples/superposition",
      )!;
    const id = /^import:[a-f0-9]{32}$/.test(notebookEditor.id || "")
      ? notebookEditor.id!
      : entry.id;
    return notebookSnapshot?.id === id
      ? notebookSnapshot
      : notebookContext(id, entry.id === id ? entry.title : id, []);
  }, [state.page, notebookEditor, notebookSnapshot]);
  useEffect(() => {
    if (gateTarget) setGateTarget(undefined);
  }, [gateTarget]);
  const bridge = usePlatformBridge(state, dispatch, agent, activeNotebook);
  const researchTurns = useMemo(
    () =>
      researchTurnsFromProgress(progressTurns(agent.view, []), bridge.actions),
    [agent.view, bridge.actions],
  );
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    setActionContext(
      bridge.ready && bridge.session
        ? { client: bridge.client, session: bridge.session }
        : undefined,
    );
  }, [bridge.ready, bridge.client, bridge.session]);
  const editorSync = useEditorSync(state, dispatch);
  const projectWorkspace = useProjectWorkspace(state, dispatch);
  useEffect(() => {
    try {
      localStorage.setItem(
        "fq-notebook-editor-v1",
        JSON.stringify(notebookEditor),
      );
    } catch {
      /* Keep the editor usable without storage. */
    }
  }, [notebookEditor]);
  useEffect(() => {
    const legacy = (event: HashChangeEvent) => {
      if (new URL(event.newURL).hash === "#synthesis")
        setNotebookEditor((value) => ({ ...value, active: false }));
    };
    window.addEventListener("hashchange", legacy);
    return () => window.removeEventListener("hashchange", legacy);
  }, []);
  const openNotebook = (id: string) => {
    if (state.page === "execution") dispatch({ type: "navigate", page: "model" });
    setNotebookEditor({ active: true, id });
  };
  const openProjectFile = async (path: string, preview = false) => {
    setTaskHidden(true);
    const opened = await projectWorkspace.openFile(path, preview);
    if (opened) setNotebookEditor((value) => ({ ...value, active: false }));
    return opened;
  };
  const createProjectFile = async (path: string) => {
    const created = await projectWorkspace.createFile(path);
    if (created) {
      setTaskHidden(true);
      setNotebookEditor((value) => ({ ...value, active: false }));
    }
    return created;
  };
  const [taskDraft, setTaskDraft] = useState<{project:string; goal:string; entry?:string;tests?:boolean}>();
  const [taskProgress,setTaskProgress]=useState<import("./api/projects").ProjectTask>();
  const [taskHidden, setTaskHidden] = useState(false);
  const showTask = (goal="",entry?:string,tests=false) => {
    if(!state.project)return;
    agent.changes.setOpen("");
    setTaskProgress(undefined);
    setTaskDraft({project:state.project.id,goal,entry,tests});
    setTaskHidden(false);
    navigate("model");
  };
  const [chooseProject, setChooseProject] = useState(false);
  const [libraryRequest, setLibraryRequest] = useState<{ tab: "project" | "models" }>();
  const [configuration, setConfiguration] = useState(() => {
    try {
      return localStorage.getItem("fq-editor-configuration") === "open";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(
        "fq-editor-configuration",
        configuration ? "open" : "closed",
      );
    } catch {
      /* The panel remains usable without storage. */
    }
  }, [configuration]);
  // Keep #execution as a deep link into the model editor's run panel.
  const executing = state.page === "execution";
  const runOpen = executing || state.page === state.runHost;
  const [runWidth, resizeRun] = usePanelSize("execution", 320, 288, 480);
  const closeRun = () => dispatch({ type: "close-run" });
  const modeling = state.page === "model" || executing;
  useEffect(() => {
    if (executing) setNotebookEditor(v => v.active ? { ...v, active: false } : v);
  }, [executing]);
  const [slim, setSlim] = usePreference("fq-nav-compact");
  const [left, setLeft] = usePreference("fq-agent-left");
  const [editorFocus, setEditorFocus] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [palette, setPalette] = useState(false);
  const [monaco, setMonaco] = usePreference("fq-monaco");
  const [panelCollapsed, collapsePanel] = usePreference("fq-bottom-collapsed");
  const [bottom, selectBottom] = useState<"Output" | "Terminal" | "Problems">(
    "Output",
  );
  const setBottom = (name: typeof bottom) => {
    if (panelCollapsed) collapsePanel(false);
    selectBottom(name);
  };
  const study = bridge.experiment.studies;
  const [localHidden, setLocalHidden] = usePreference("fq-project-sidebar-hidden");
  const [remoteHidden, setRemoteHidden] = useState(false);
  const explorerHidden = sshActive ? remoteHidden : localHidden;
  const setExplorerHidden = sshActive ? setRemoteHidden : setLocalHidden;
  const revealProject = () => {
    setExplorerHidden(false);
    setLibraryRequest({ tab: "project" });
  };
  const showAgent = sshActive ? remoteReview : state.agentOpen;
  const panels = sshActive || modeling && !editorFocus && !(expanded && state.agentOpen);
  const panelOpen = !panelCollapsed || study.open;
  const mod = navigator.platform.includes("Mac") ? "⌘" : "Ctrl+";
  const sideLabel = cn ? "项目侧栏" : "Project sidebar";
  useEffect(() => {
    if (!panels) return;
    function toggleSidebar(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "b" ||
          event.isComposing || event.altKey || event.shiftKey ||
          window.innerWidth <= (showAgent ? 1080 : 720) ||
          document.querySelector("dialog[open],.fq-task-editor") ||
          (event.target instanceof Element && event.target.closest(".xterm, .fq-shell-panel, input, textarea:not(.inputarea):not(.fq-editor textarea), [contenteditable=true]:not(.fq-monaco *)"))) return;
      event.preventDefault();
      if (!event.repeat) setExplorerHidden(!explorerHidden);
    }
    window.addEventListener("keydown", toggleSidebar, true);
    return () => window.removeEventListener("keydown", toggleSidebar, true);
  }, [panels, explorerHidden, setExplorerHidden, showAgent]);
  const showPanel = (name: typeof bottom) => {
    setExpanded(false);
    setEditorFocus(false);
    setNotebookEditor((v) => ({ ...v, active: false }));
    dispatch({ type: "navigate", page: "model" });
    study.setOpen(false);
    setBottom(name);
  };
  useEffect(() => {
    if (!state.agentOpen) setExpanded(false);
    else setEditorFocus(false);
  }, [state.agentOpen]);
  const [quickOpen, setQuickOpen] = useState(false);
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (sshActive) return;
      if (event.target instanceof Element && event.target.closest(".fq-shell-panel")) return;
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        !event.isComposing &&
        (event.key.toLowerCase() === "k" || event.key === ",")
      ) {
        if (!document.querySelector("dialog[open]")) {
          event.preventDefault();
          event.stopPropagation();
          if (event.key === ",") setSettings(true);
          else setPalette(true);
        }
        return;
      }
      if (workspaceShortcut(event) !== "find") return;
      event.preventDefault();
      if (!event.repeat && !document.querySelector("dialog[open]"))
        setQuickOpen(true);
    };
    window.addEventListener("keydown", find, true);
    return () => window.removeEventListener("keydown", find, true);
  }, [sshActive]);
  const studio = useSynthesisStudio(state);
  const synthInput = state.page === "synthesis" ? studio.input : null;
  const python = usePythonWorkspace(state, dispatch, bridge);
  const switchingBlocked = state.busy || projectWorkspace.busy || python.submitting;
  const switchFolder = async (path: string, create = false) => {
    if (switchingBlocked) return;
    const success = await projectWorkspace.openProject(path, create);
    if (success) {
      setTaskHidden(true);
      setNotebookEditor(value => ({ ...value, active: false }));
    }
    return success;
  };
  const programUpload = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const importingRef = useRef(false);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (sshActive) return;
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !(e.target instanceof Element && e.target.closest(".fq-monaco")) &&
        !document.querySelector("dialog[open], :is(:popover-open)")
      ) {
        if (expanded) {
          setExpanded(false);
          return;
        }
        dispatch({ type: "agent", open: false });
        setGuide(false);
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [dispatch, expanded, sshActive]);
  const upload = async (file: File, program = false) => {
    if (state.busy || importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    setUploadError("");
    try {
      const kind = modelImportKind(file, program);
      if (kind === "experiment") {
        const record = await importExperiment(file);
        dispatch({ type: "import-experiment", record, open: true });
      } else {
        const model = await readModelImport(file);
        if (program) await compile(model.source, model.name);
        else {
          setNotebookEditor((value) => ({ ...value, active: false }));
          dispatch({
            type: "model",
            model: { ...model, language: kind },
            preserveDraft: true,
          });
        }
      }
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : "Cannot import this file.",
      );
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };
  const returnLocal = () => !sshActive || parkSSH.current?.();
  const openExperiments = () => { if (returnLocal()) setExperiments("Studies"); };
  const navigate = (page: Page) => {
    if (page !== "model" && !returnLocal()) return;
    setExpanded(false);
    setEditorFocus(false);
    if (page === "program" && state.page === "synthesis") {
      const program = synthesisSelection(state, studio, python).current;
      if (program) {
        dispatch({ type: "open-circuit", program });
        return;
      }
    }
    dispatch({ type: "navigate", page });
  };
  const [agentWidth, setAgentWidth] = usePanelSize(
    "agent-right",
    370,
    300,
    580,
  );
  const sourceIndex = useProjectIndex(state);
  const agentPane = () => (
    <AgentPanel
      onDiagnostics={() => setDiagnostics(true)}
      key={state.project?.id ?? "workspace"}
      target={activeNotebook ? undefined : agentTarget(state,
        state.page === "synthesis" ? synthesisSelection(state, studio, python).current : undefined)}
      onChanges={()=>{setTaskHidden(true);navigate("model");}}
      onProjectTask={(goal,tests)=>showTask(goal,undefined,tests)}
      taskProgress={taskDraft && taskDraft.project===state.project?.id?taskProgress:undefined}
      onShowProgress={()=>{agent.changes.setOpen("");setTaskHidden(false);navigate("model")}}
      sourceIndex={sourceIndex}
      layoutTools={
        <>
          <button
            aria-label={left ? tr("Dock Agent right") : tr("Dock Agent left")}
            title={left ? tr("Dock Agent right") : tr("Dock Agent left")}
            onClick={() => {
              setLeft(!left);
              setExpanded(false);
            }}
          >
            <UIIcon name="collapse" className={left ? "fq-flip" : ""} />
          </button>
          <button
            aria-label={expanded ? tr("Restore Agent") : tr("Expand Agent")}
            title={expanded ? tr("Restore Agent") : tr("Expand Agent")}
            onClick={() => setExpanded(!expanded)}
          >
            <UIIcon name={expanded ? "restore" : "expand"} />
          </button>
        </>
      }
      notebook={activeNotebook}
      editorVisible={modeling && !notebookEditor.active}
      runFailure={
        state.language === "python" && python.run?.source === state.source
          ? pythonFailure(python.run)
          : null
      }
      language={state.page === "program" ? "qasm" : state.language}
      agent={agent}
      bridge={bridge}
      jobs={state.jobs}
      pythonRuns={python.runs}
      pendingAttachment={changingProject ? undefined : pendingAttachment}
      pendingRepair={changingProject ? undefined : pendingRepair}
      onRepairConsumed={() => setPendingRepair(undefined)}
      onAttachmentConsumed={() => setPendingAttachment(undefined)}
      project={state.project}
      references={[
        ...(range && modeling && range.end <= state.source.length
          ? [
              {
                id: "selection",
                name:
                  modelFilename(state.name, state.language) +
                  " · L" +
                  state.source.slice(0, range.start).split("\n").length,
                source: state.source.slice(range.start, range.end),
                language: state.language,
                kind: "model" as const,
                selection: {
                  startLine: state.source.slice(0, range.start).split("\n")
                    .length,
                  endLine: state.source
                    .slice(0, range.end)
                    .replace(/\n$/, "")
                    .split("\n").length,
                },
              },
            ]
          : []),
        ...(state.projectTabs || []).map((tab) => ({
          id: tab.id,
          name: tab.project.name + "/" + tab.path,
          source: tab.source,
          language: tab.language,
          workspaceFile: tab.editorLink.path,
          kind: "model" as const,
        })),
        ...state.models.map((model) => ({
          id: "model-" + (model.language || "qasm") + "-" + model.name,
          name: modelFilename(model.name, model.language),
          source: model.source,
          language: model.language,
          kind: "model" as const,
        })),
        ...state.programs.map((program) => ({
          id: "program-" + program.id,
          name: program.name + ".qasm",
          source: program.source,
          kind: "program" as const,
        })),
      ]}
      editorFile={
        state.editorLink &&
        (state.page !== "program" ||
          state.programs.find((p) => p.id === state.selectedProgramId)
            ?.source === state.source)
          ? state.editorLink.path
          : undefined
      }
      source={
        state.page === "program"
          ? state.programs.find(
              (program) => program.id === state.selectedProgramId,
            )?.source || state.source
          : state.source
      }
      name={
        state.page === "program"
          ? state.programs.find(
              (program) => program.id === state.selectedProgramId,
            )?.name || state.name
          : state.name
      }
      contextLabel={
        state.page === "program" ? "CURRENT PROGRAM" : "CURRENT MODEL"
      }
      onClose={() => {
        if (state.page !== "program") {
          if (state.page !== "model") navigate("model");
          setExplorerHidden(false);
          setLibraryRequest({ tab: "models" });
        }
        dispatch({ type: "agent", open: false });
      }}
    />
  );
  const sidebar = () => {
    if (modeling)
      return (
        <ModelLibrary
          activeExample={
            notebookEditor.active
              ? undefined
              : state.libraryTabs?.find((t) => t.id === state.activeLibraryTab)
                  ?.path
          }
          onOpenNotebook={openNotebook}
          onCreateNotebook={async (id, request) => {
            const result = await projectWorkspace.createNotebook(id, request);
            if (result) {
              setNotebookEditor((value) => ({ ...value, active: false }));
              revealProject();
            }
            return result;
          }}
          libraryRequest={libraryRequest}
          projectPanel={
            <ProjectExplorer
              onRemote={() => openRemote("")}
              welcome={welcome ? <Welcome start={openGuide} dismiss={dismissWelcome} /> : null}
              onTask={()=>showTask()}
              state={state}
              chooseProject={chooseProject}
              onChooserShown={() => setChooseProject(false)}
              workspace={{
                ...projectWorkspace,
                createFile: createProjectFile,
                openFile: openProjectFile,
                openProject: switchFolder,
              }}
              dispatch={dispatch}
            />
          }
          programs={state.programs}
          models={state.models}
          folders={state.modelFolders}
          dispatch={dispatch}
          onSelect={(model, tab) => {
            setNotebookEditor((value) => ({ ...value, active: false }));
            dispatch({
              type: "model",
              model,
              tab,
              preserveDraft:
                !tab || (!state.activeLibraryTab && !state.activeProjectTab),
            });
          }}
          onUpload={(file) => void upload(file)}
          busy={state.busy || importing}
          importing={importing}
        />
      );
    if (state.page === "program")
      return (
        <>
          <div className="fq-pane-title">
            {tr("Quantum programs")} <small>{state.programs.length}</small>
          </div>
          <div className="fq-library-body fq-program-library">
            <div className="fq-program-library-tools">
              <button
                className="outline"
                disabled={state.busy || importing}
                onClick={() => programUpload.current?.click()}
              >
                <UIIcon name="upload" size={14} />
                {importing ? tr("Importing file…") : tr("Upload Quantum Program")}
              </button>
              <small>
                {tr("OpenQASM: up to 32 KiB · .fqx experiment: up to 16 MiB")}
              </small>
            </div>
            {state.error && <p role="alert">{state.error.message}</p>}
            <ul className="fq-program-list" aria-label={tr("Quantum programs")}>
              {state.programs.map((p) => (
                <li key={p.id}>
                  <button
                    aria-label={`Open quantum program ${p.name}`}
                    aria-current={
                      p.id === state.selectedProgramId ? "true" : undefined
                    }
                    title={`${p.name} · ${p.experiment?.filename || "Compiled program"} · ${new Date(p.created).toLocaleString()}`}
                    className={
                      "fq-library-card " +
                      (p.id === state.selectedProgramId ? "selected" : "")
                    }
                    onClick={() => dispatch({ type: "program", id: p.id })}
                  >
                    <span className="fq-program-row-title">
                      <UIIcon name="circuit" size={14} />
                      <strong>{p.name}</strong>
                      <time
                        title={new Date(p.created).toLocaleString()}
                        aria-label={`Created ${new Date(p.created).toLocaleString()}`}
                      >
                        {new Date(p.created).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                    </span>
                    <small className="fq-program-row-summary">
                      <span>
                        {p.compiled.qubits} qubits · depth {p.compiled.depth}
                      </span>
                      {p.experiment && (
                        <span>
                          ·{" "}
                          {p.experiment.has_result
                            ? tr("Saved result")
                            : tr("Circuit only")}
                        </span>
                      )}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
            {!state.programs.length && (
              <p>{tr("Compiled programs will appear here.")}</p>
            )}
          </div>
          <footer>{tr("Up to 8 local snapshots")}</footer>
        </>
      );
    if (state.page === "jobs")
      return <JobSources state={state} dispatch={dispatch} setHost={setJobListHost} />;
    if (synthInput)
      return <SynthesisPanel studio={studio} dispatch={dispatch} state={state}
        backend={synthInput.python ? python.environment?.transport : backendLabel}
        disabled={python.submitting || ["queued","running"].includes(python.run?.status || "") || compilingSource !== null}
      />;
    return null;
  };
  return (
    <div className="fq-workspace fq-ui-controls" data-theme={theme} data-execution={runOpen || undefined}>
      {editorSync.reviews.open && <DiskReview jobs={editorSync.reviews} />}
      {experiments && (
        <ExperimentHub initial={experiments} jobs={study}
          dispatch={dispatch}
          close={() => setExperiments(undefined)}
        />
      )}
      {quickOpen && (
        <QuickOpen
          project={state.project}
          activePath={state.editorLink?.project?.path}
          onOpen={openProjectFile}
          workspaceBusy={projectWorkspace.busy}
          error={projectWorkspace.error}
          onClose={() => setQuickOpen(false)}
          onProject={() => {
            setQuickOpen(false);
            dispatch({ type: "navigate", page: "model" });
            dispatch({ type: "agent", open: false });
            revealProject();
          }}
        />
      )}
      {palette && (
        <Commands
          close={() => setPalette(false)}
          items={[
            ...destinations.map(({page, label}): [string, () => void] => [
              "Go to " + label,
              () => navigate(page),
            ]),
            ["Go to Experiments", openExperiments],
            [
              "Find file",
              () => {
                setExpanded(false);
                setQuickOpen(true);
              },
            ],
            [
              slim ? "Expand navigation" : "Collapse navigation",
              () => setSlim(!slim),
            ],
            [
              state.agentOpen ? "Close Agent" : "Open Agent",
              () => dispatch({ type: "agent", open: !state.agentOpen }),
            ],
            [
              left ? "Dock Agent right" : "Dock Agent left",
              () => {
                setLeft(!left);
                setExpanded(false);
                dispatch({ type: "agent", open: true });
              },
            ],
            [
              expanded ? "Restore Agent" : "Expand Agent",
              () => {
                dispatch({ type: "agent", open: true });
                setEditorFocus(false);
                setExpanded(!expanded);
              },
            ],
            [
              monaco ? "Use basic editor" : "Use Monaco Editor",
              () => {
                showPanel("Output");
                setMonaco(!monaco);
              },
            ],
            ["Show output", () => showPanel("Output")],
            ["Show problems", () => showPanel("Problems")],
            ["Open terminal", () => showPanel("Terminal")],
            [
              "Research",
              () => {
                setExpanded(false);
                study.setOpen(true);
              },
            ],
            ["Research queue", () => setExperiments("Queue")],
            [parked ? restoreLabel : tr("Open remote folder"), () => openRemote("")],
            ["Workspace settings", () => setSettings(true)],
            ["Quick start", openGuide],
            ["Switch theme", toggle],
          ]}
        />
      )}
      <header className="fq-header">
        <a
          href="#model"
          aria-label="FlagQuantum"
          onClick={() => navigate("model")}
        >
          <span className="fq-brand">FlagQuantum</span>
        </a>
        {!sshActive && (state.project || projectWorkspace.registry.projects.length > 0) && (
          <div className="fq-project-switch" title={state.project?.root ?? tr("Open project")}>
            <UIIcon name="folder" size={16} />
            <span>{state.project?.name ?? (cn ? "项目" : "Projects")}</span>
            <UIIcon name="chevron" size={13} />
            <select
              aria-label={cn ? "切换项目" : "Switch project"}
              disabled={switchingBlocked}
              value={state.project?.id ?? ""}
              onChange={async event => {
                const id = event.target.value;
                const item = projectWorkspace.registry.projects.find(p => p.id === id);
                if (item) await switchFolder(item.path);
                else setChooseProject(true);
                navigate("model");
                revealProject();
              }}
            >
              {!state.project && <option value="" disabled>{cn ? "最近项目" : "Recent projects"}</option>}
              {state.project && <option value={state.project.id}>{state.project.path}</option>}
              {projectWorkspace.registry.projects.filter(p => p.id !== state.project?.id).map(p =>
                <option value={p.id} key={p.id}>{p.path}</option>
              )}
              <option value="open">{cn ? "打开其他项目…" : "Open another project…"}</option>
            </select>
          </div>
        )}
        {parked && (
          <button className="fq-restore-ssh" aria-label={restoreLabel}
            title={[restoreLabel, parked.root, parked.dirty && (cn ? "有未保存的修改" : "Unsaved changes"),
              activity.grants > 0 && (cn ? "本机模型授权仍有效，使用可能产生费用" : "Local model access remains active. Usage may incur charges.")].filter(Boolean).join(" · ")}
            onClick={() => openRemote("")}>
            <UIIcon name="server" size={15} />
            <span>{parked.name}</span>
            {parked.dirty && <b>●</b>}
            {activity.terminals > 0 && <><UIIcon name="terminal" size={14} />{activity.terminals}</>}
            {activity.grants > 0 && <strong><UIIcon name="lock" size={13} />{cn ? "模型授权中" : "Model active"}</strong>}
          </button>
        )}
        <div className="fq-header-tools" ref={toolsHost}>
          {!sshActive && <>
          <div className="fq-panel-switches">
            {panels && (
              <button aria-label={sideLabel} aria-pressed={!explorerHidden}
                title={sideLabel + " (" + mod + "B)"} onClick={() => setExplorerHidden(!explorerHidden)}>
                <UIIcon name="projectPanel" size={17} />
              </button>
            )}
            {panels && !notebookEditor.active && (
              <button aria-label={cn ? "底部面板" : "Bottom panel"} aria-pressed={panelOpen}
                title={(cn ? "底部面板" : "Bottom panel") + " (" + mod + "J)"}
                onClick={() => { study.setOpen(false); collapsePanel(panelOpen); }}>
                <UIIcon name="bottomPanel" size={17} />
              </button>
            )}
          </div>
          {editorSync.reviews.available && (
            <button
              className="fq-disk-launch"
              title="Review disk changes and version history"
              onClick={() => editorSync.reviews.show()}
            >
              {tr("Changes")}
              {editorSync.reviews.changes.length > 0 && (
                <b>{editorSync.reviews.changes.length}</b>
              )}
            </button>
          )}
          <div className="fq-command-slot">
            <button
              className="fq-command-launch"
              aria-label={tr("Command palette")}
              title={tr("Command palette (⌘K / Ctrl+K)")}
              onClick={() => setPalette(true)}
            >
              <UIIcon name="search" size={14} />
              <span>{tr("Commands")}</span>
              <kbd>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl "}K</kbd>
            </button>
          </div>
          {!parked && <button className="fq-theme-button fq-ssh-launch"
            aria-label={cn ? "远程开发" : "Remote development"}
            title={cn ? "远程开发 · 打开 SSH 工作区" : "Remote development · Open SSH workspace"}
            onClick={() => openRemote("")}>
            <UIIcon name="server" size={16}/><span>SSH</span>
          </button>}
          <ComputeEnvironment onRemote={openRemote} backend={backend} open={computeOpen} setOpen={setComputeOpen} />
          </>}
          <ThemeButton />
          {!sshActive && <>
          <button className="fq-theme-button" title={tr("Workspace settings")} aria-label={tr("Workspace settings")} onClick={() => setSettings(true)}>
            <UIIcon name="settings" size={17} />
          </button>
          <ToolbarMenu label={tr("Workspace actions")}>
            <button onClick={() => setWorkspaceDialog("research")}>{tr("Research")}</button>
            <button onClick={() => setWorkspaceDialog("backups")}>{tr("Backups")}</button>
            <button onClick={openGuide}>{tr("User Guide ↗")}</button>
          </ToolbarMenu></>}
        </div>
        <div className="fq-header-partners" aria-label="BAAI and FlagOS">
          <img
            className="fq-partner-baai"
            src="/assets/baai-logo-white.png"
            alt="BAAI 智源研究院"
            title="北京智源人工智能研究院"
            width="93"
            height="30"
          />
          <span className="fq-partner-divider" aria-hidden="true" />
          <img
            className="fq-partner-flagos"
            src="/assets/flagos-logo-white.svg"
            alt="FlagOS"
            title="FlagOS"
            width="80"
            height="24"
          />
        </div>
      </header>
      {workspaceDialog === "research" && (
        <ResearchPackages
          dispatch={dispatch}
          onClose={() => setWorkspaceDialog(undefined)}
          onNavigate={() => {
            toolsHost.current?.querySelector("details.fq-toolbar-menu")?.removeAttribute("open");
            setWorkspaceDialog(undefined);
          }}
        />
      )}
      {workspaceDialog === "backups" && (
        <WorkspaceBackups state={state} dispatch={dispatch} onClose={() => setWorkspaceDialog(undefined)} />
      )}
      <div
        className={
          "fq-app" +
          ((synthInput || (modeling && explorerHidden)) ? " explorer-hidden" : "") +
          (sshActive ? " ssh-active" : "") +
          (showAgent ? " with-agent" : "") +
          (slim ? " slim" : "") +
          (left ? " dock-left" : "") +
          (!sshActive && expanded && state.agentOpen ? " agent-only" : "")
        }
        style={
          {
            "--rail": slim ? "54px" : "92px",
            "--side": sidebarWidth + "px",
            "--agent": agentWidth + "px",
          } as React.CSSProperties
        }
      >
        <nav className="fq-nav" aria-label={tr("Research workspace")}>
          <button
            className="fq-rail-toggle"
            aria-label={slim ? tr("Expand navigation") : tr("Collapse navigation")}
            title={slim ? tr("Expand navigation") : tr("Collapse navigation")}
            onClick={() => setSlim(!slim)}
          >
            <UIIcon name="collapse" className={slim ? "fq-flip" : ""} />
          </button>
          {destinations.map(({page, label, hint}) => (
            <button
              key={page}
              title={tr(label) + " · " + tr(hint)}
              aria-label={tr(label)}
              aria-current={(state.page === page || (executing && page === "model")) ? "page" : undefined}
              className={(state.page === page || (executing && page === "model")) ? "active" : ""}
              onClick={() => navigate(page)}
            >
              <Icon name={page} />
              <span>{tr(label)}</span>
            </button>
          ))}
          <button
            title={tr("Experiments") + " · " + tr("Plan studies and compare results")}
            aria-haspopup="dialog"
            aria-expanded={!!experiments}
            aria-label={tr("Experiments")}
            onClick={openExperiments}
          >
            <Icon name="experiments" />
            <span>{tr("Experiments")}</span>
          </button>
          <div className="push" />
          <div className="fq-rail-divider" aria-hidden="true" />
          <button
            aria-label="FlagQAI Agent"
            title="Agent"
            aria-expanded={showAgent}
            className={showAgent ? "active" : ""}
            onClick={() => sshActive ? setRemoteReview(!remoteReview) : dispatch({ type: "agent", open: !state.agentOpen })}
          >
            <Icon name="agent" />
            <span>Agent</span>
          </button>
          <button
            aria-label={tr("Workspace")}
            title={tr("Workspace")}
            onClick={() => {
              if (!returnLocal()) return;
              navigate("model");
              revealProject();
              dispatch({ type: "agent", open: true });
              bridge.experiment.studies.setOpen(true);
            }}
          >
            <Icon name="workspace" />
            <span>{tr("Workspace")}</span>
          </button>
          <button
            aria-label={tr("Learn more")}
            title={tr("Learn more")}
            onClick={() => { if (returnLocal()) openGuide(); }}
          >
            <Icon name="guide" />
            <span>{tr("Learn more")}</span>
          </button>
        </nav>
        <aside ref={treeHost} className="fq-sidebar">{!synthInput && sidebar()}</aside>
        <Separator
          label="Resize left sidebar"
          value={sidebarWidth}
          onChange={setSidebarWidth}
          min={170}
          max={480}
          initial={280}
        />
        <main ref={editorHost} className="fq-main">
          <input
            ref={programUpload}
            hidden
            type="file"
            accept=".qasm,.txt,.fqx"
            onChange={(e) => {
              if (e.target.files?.[0]) void upload(e.target.files[0], true);
              e.target.value = "";
            }}
          />
          {agent.changes.open && state.project && agent.changes.session && state.page==="model" && (
            <TurnChanges sourceIndex={sourceIndex} key={agent.changes.open} state={state} dispatch={dispatch} changes={agent.changes} blocked={agent.view.working||agent.sending}/>
          )}
          {taskDraft && taskDraft.project === state.project?.id && state.page==="model" && (
            <ProjectTaskPanel
              key={JSON.stringify(taskDraft)}
              state={state}
              dispatch={dispatch}
              initialTests={taskDraft.tests}
              onProgress={setTaskProgress}
              initialEntry={taskDraft.entry}
              initialGoal={taskDraft.goal}
              initialAgent={taskDraft.goal && (agent.session?.backendId??agent.backend)==="dsh"?"dsh":"codex"}
              hidden={taskHidden}
              minimize={setTaskHidden}
              close={()=>setTaskDraft(undefined)}
            />
          )}
          <WorkspaceBackupNotice
            status={backupStatus}
            state={state}
            onRetry={retryBackup}
          />
          {uploadError && (
            <div className="fq-diagnostic error" role="alert">
              {uploadError}
              <CloseButton
                label={tr("Dismiss import error")}
                title={tr("Dismiss import error")}
                onClick={() => setUploadError("")}
              />
            </div>
          )}
          <div className="fq-run-layout" style={runOpen ? {gridTemplateColumns: `minmax(0,1fr) 6px ${runWidth}px`} : undefined}>
          <div className="fq-run-content">
          {modeling && (
            <ModelPage
              backend={backend}
              configuration={configuration}
              setConfiguration={setConfiguration}
              sourceIndex={sourceIndex}
              onSelection={setRange}
              agent={agent}
              focus={editorFocus}
              setFocus={setEditorFocus}
              monaco={monaco}
              setMonaco={setMonaco}
              panelCollapsed={panelCollapsed}
              collapsePanel={collapsePanel}
              bottom={bottom}
              setBottom={setBottom}
              notebookEditor={notebookEditor}
              onNotebookContextChange={setNotebookSnapshot}
              onEnvironment={() => setComputeOpen(true)}
              onNotebookEditorChange={setNotebookEditor}
              codePreview={bridge.liveCode}
              onFindFile={() => setQuickOpen(true)}
              projectWorkspace={projectWorkspace}
              onOpenProject={() => {
                revealProject();
              }}
              python={python}
              research={{
                turns: researchTurns,
                bridge,
              }}
              editorSync={editorSync}
              backendLabel={backendLabel}
              onRepairProject={showTask}
              onRepairPython={async (failed) => {
                const snapshot = state;
                if (failed.project) {
                  const project = failed.project;
                  const path = [
                    project.path === "." ? "" : project.path,
                    project.entry,
                  ]
                    .filter(Boolean)
                    .join("/");
                  setPendingRepair(
                    pythonRepairRequest(failed, {
                      id: "project:" + project.id + ":" + project.entry,
                      path,
                      source: failed.source,
                      revision: failed.source_hash || "",
                    }),
                  );
                  dispatch({ type: "agent", open: true });
                  return;
                }
                const file = await editorFiles.create(failed.source, "python");
                const request = pythonRepairRequest(failed, file);
                if (
                  latest.current.name !== snapshot.name ||
                  latest.current.language !== "python"
                )
                  throw Error(
                    "The active model changed. Open the failed Python run and try again.",
                  );
                dispatch({
                  type: "link-editor",
                  name: snapshot.name,
                  expectedSource: failed.source,
                  file,
                });
                setPendingRepair(request);
                dispatch({ type: "agent", open: true });
              }}
              onReferenceDocument={() => {
                setPendingAttachment(
                  activeNotebook
                    ? notebookAttachment(activeNotebook)
                    : {
                        id: "document-" + crypto.randomUUID(),
                        name: modelFilename(state.name, state.language),
                        source: state.source,
                        language: state.language,
                        kind: "model",
                        workspaceFile: state.editorLink?.path,
                      },
                );
                dispatch({ type: "agent", open: true });
              }}
              onAttachSelection={(source, startLine, endLine) => {
                setPendingAttachment({
                  id: "selection-" + crypto.randomUUID(),
                  name: `${modelFilename(state.name, state.language)} · L${startLine}${endLine === startLine ? "" : "–" + endLine}`,
                  source,
                  language: state.language,
                  kind: "model",
                  workspaceFile: state.editorLink?.path,
                  selection: { startLine, endLine },
                });
                dispatch({ type: "agent", open: true });
              }}
              state={state}
              dispatch={dispatch}
              compilingSource={compilingSource}
              compile={(source, name) => compile(source, name, true)}
            />
          )}
          {state.page === "program" && (
            <ProgramPage
              onUpload={() => programUpload.current?.click()}
              key={state.selectedProgramId}
              initialGate={gateTarget?.id === state.selectedProgramId ? gateTarget?.index : undefined}
              state={state}
              dispatch={dispatch}
              compile={() => void compile()}
            />
          )}
          {state.page === "jobs" && (
            <JobsPage historyHost={jobListHost} state={state} dispatch={dispatch} openExperiments={() => openDestination("experiments")} />
          )}
          {synthInput && (
            <SynthesisPage
              backend={backend}
              library={sidebar()}
              studio={studio}
              pythonWorkspace={python}
              projectBusy={projectWorkspace.busy}
              inspectGate={(id, index) => {
                setGateTarget({id, index});
                dispatch({type: "program", id});
                dispatch({type: "navigate", page: "program"});
              }}
              state={state}
              dispatch={dispatch}
              compile={() => void compile()}
              compilingSource={compilingSource}
            />
          )}
          </div>
          {runOpen && (
            <>
              <Separator label="Resize configuration" reverse value={runWidth} onChange={resizeRun} min={288} max={480} initial={320} />
              <RunConfiguration
                python={{
                  transport: python.environment?.transport,
                  openEnvironment: () => {
                    closeRun();
                    setConfiguration(true);
                  },
                }}
                backend={backend}
                state={state}
                dispatch={dispatch}
                run={run}
                close={closeRun}
              />
            </>
          )}
          </div>
          <StudyDock jobs={study} show={setExperiments} />
        </main>
        {(state.agentOpen || remoteNode !== undefined) && (
          <>
            {showAgent && <Separator
              label="Resize Agent"
              value={agentWidth}
              onChange={setAgentWidth}
              min={300}
              max={580}
              initial={370}
              reverse={!left}
            />}
            <aside ref={agentHost} className="fq-sidebar fq-agent-right" style={showAgent ? undefined : {display:"none"}}>{state.agentOpen && agentPane()}</aside>
          </>
        )}
      </div>
      {remoteNode !== undefined && (
        <RemoteWorkspace parkRef={parkSSH}
          chatConfig={{
            backend: agent.session?.backendId || agent.backend,
            initialModel: agent.view.model,
            settings: () => setAgentDialog("providers"),
            settingsOpen: !!agentDialog,
          }}
          hosts={{ tree: treeHost, editor: editorHost, agent: agentHost, tools: toolsHost }}
          review={remoteReview} setReview={setRemoteReview}
          explorerHidden={remoteHidden} toggleExplorer={() => setRemoteHidden(!remoteHidden)}
          onConnect={(open, layout) => {
            setConnected(open);
            setRemoteReview(open && (layout?.review ?? window.innerWidth > 1080));
            if (open) {
              navigate("model");
              setRemoteHidden(layout?.explorerHidden ?? false);
            }
          }}
          minimized={!!parked} minimize={setParked} reportActivity={setActivity}
          initialNode={remoteNode} close={() => openRemote(undefined)}
          setup={() => {openRemote(undefined); setComputeOpen(true);}} />
      )}
      {diagnostics && <RuntimeDiagnostics close={() => setDiagnostics(false)} open={openDestination}
        reconnect={agent.busy || agent.phase === "connected" || agent.phase === "connecting" ? undefined : () => {
          setDiagnostics(false);
          dispatch({type:"agent", open:true});
          void agent.connect();
        }} />}
      {settings && (
        <WorkspaceSettings slim={slim} left={left} monaco={monaco} collapsed={panelCollapsed}
          setSlim={setSlim} setLeft={v => {setExpanded(false); setLeft(v);}} setMonaco={setMonaco}
          collapse={collapsePanel} open={openDestination} close={() => setSettings(false)} />
      )}
      {guide && <QuickStart close={() => setGuide(false)} open={openDestination} />}
      {agentDialog === "providers" && (
        <AgentSettings agent={agent} initialTab="providers" onClose={() => setAgentDialog(undefined)}
          onHistory={() => setAgentDialog("history")} />
      )}
      {agentDialog === "history" && <AgentHistory agent={agent} onClose={() => setAgentDialog(undefined)} />}
    </div>
  );
}
