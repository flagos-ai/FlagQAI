import type { HistoryTarget } from "./components/TaskHistory";
import { conversationKey } from "./state/agent-recovery";
import { useEditOverlaps } from "./hooks/useEditOverlaps";
import { useAgentNotifications } from "./hooks/useAgentNotifications";
import { hasParallelChat, ownsParkedChat, useBackgroundChats, useBackgroundTasks, type BackgroundTask } from "./hooks/useBackgroundTasks";
import { readOptions } from "./state/editor-assist";
import { TextSearch } from "./components/TextSearch";
import type {SearchDoc, SearchRequest} from "./components/WorkspaceSearch";
import { useDocuments, DocumentContext } from "./hooks/useDocuments";
import { DocumentEditor } from "./components/DocumentEditor";
import { isTextDocument } from "./state/document-language";
import { destinations } from "./state/navigation";
import { RunConfiguration } from "./components/RunConfiguration";
import { CodeDiff } from "./components/CodeDiff";
import {TurnChanges} from "./components/TurnChanges";
import { taskRequest } from "./api/projects";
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
import { ProjectPicker } from "./components/ProjectPicker";
import { SourceControl } from "./components/SourceControl";
import { ProjectExplorer } from "./components/ProjectExplorer";
import { importExperiment } from "./api/experiments";
import { modelImportKind, readModelImport } from "./state/model-import";
import { usePythonWorkspace } from "./hooks/usePythonWorkspace";
import { usePlatformBridge } from "./hooks/usePlatformBridge";
import type { AgentAttachment } from "./state/agent-attachments";
import { useEditorSync } from "./hooks/useEditorSync";
import { backgroundTask } from "./state/agent-run-status";
import { useAgentConversation } from "./hooks/useAgentConversation";
import { LocaleProvider, useLocale } from "./components/Locale";
import { RuntimeDiagnostics } from "./components/RuntimeDiagnostics";
import { WorkspaceSettings, Welcome, QuickStart } from "./components/WorkspaceSettings";
import { AgentSettings } from "./components/AgentSettings";
import { AgentHistory } from "./components/AgentHistory";
import { CloseButton } from "./components/CloseButton";
import { Activity, useContext, useEffect, useMemo, useRef, useState } from "react";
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
import { usePanelSize, useResizePreview } from "./hooks/usePanelSize";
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
    if (next !== undefined) closeTool();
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
  const openDestination = (target: "diagnostics" | "agent" | "compute" | "guide" | "model" | "experiments" | "research" | "backups") => {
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
      case "research":
      case "backups": setWorkspaceDialog(target); break;
      case "guide": openGuide(); break;
      case "model":
        navigate("model");
        setNotebookEditor(v => ({...v, active:false}));
        break;
      case "experiments": openExperiments(); break;
    }
  };
  const { toggle } = useContext(WorkspaceTheme);

  const [gateTarget, setGateTarget] = useState<{id: string; index: number}>();
  const [jobListHost, setJobListHost] = useState<HTMLDivElement | null>(null);
  const [experiments, setExperiments] = useState<ExperimentView>();
  const [documentRange, setDocumentRange] = useState<{id:string;start:number;end:number;source:string}>();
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
    [sidebarWidth, setSidebarWidth] = usePanelSize("sidebar", 280, 170, 480, state.project?.id),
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
    setInline(undefined);
    setDocumentRange(undefined);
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
  const reviews = editorSync.reviews;
  const [gitProject, setGitProject] = useState<string>();
  const gitOpen = !!gitProject && gitProject === state.project?.id && !reviews.open && !experiments;
  const toolView = !sshActive && (!!experiments || reviews.open || gitOpen);
  useEffect(() => {
    if (!gitOpen || sshActive) setGitProject(undefined);
  }, [gitOpen, sshActive]);
  const closeTool = () => {
    if (gitOpen) {
      setGitProject(undefined);
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".fq-project-heading [data-open-git]")?.focus());
    }
    setExperiments(undefined);
    if (reviews.open) reviews.close();
  };
  const sourceIndex = useProjectIndex(state);
  const [autoSave, setAutoSave] = usePreference("fq-project-auto-save", false, state.project?.id);
  const documents = useDocuments(state.project?.id, autoSave);
  const projectWorkspace = useProjectWorkspace(state, dispatch, sourceIndex, documents, autoSave);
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
    documents.activate();
    if (state.page === "execution") dispatch({ type: "navigate", page: "model" });
    setNotebookEditor({ active: true, id });
  };
  const openProjectFile = async (path: string, preview = false) => {
    clearInline();
    setTaskHidden(true);
    let text = documents.has(path) || isTextDocument(path);
    const opened = text
      ? await projectWorkspace.openDocument(() => documents.open(path))
      : await projectWorkspace.openFile(path, preview, () => { text = true; });
    if (opened && !text) documents.activate();
    if (opened && text) {
      dispatch({type:"close-run"});
      if(state.page!=="model") dispatch({type:"navigate",page:"model"});
      agent.changes.setOpen("");
    }
    if (opened) closeTool();
    if (opened) setCompactHidden(true);
    if (opened) setNotebookEditor((value) => ({ ...value, active: false }));
    return opened;
  };
  const createProjectFile: typeof projectWorkspace.createFile = async (...args) => {
    const created = await projectWorkspace.createFile(...args);
    if (created) {
      if(!isTextDocument(args[0])) documents.activate();
      setCompactHidden(true);
      setTaskHidden(true);
      setNotebookEditor((value) => ({ ...value, active: false }));
    }
    return created;
  };
  const [taskDraft, setTaskDraft] = useState<{project:string; goal:string; entry?:string;tests?:boolean}>();
  const [taskProgress,setTaskProgress]=useState<import("./api/projects").ProjectTask>();
  const [taskHidden, setTaskHidden] = useState(false);
  const taskMounted = !!taskDraft && taskDraft.project === state.project?.id;
  useEffect(() => {
    const id = state.project?.id;
    if (!id || taskMounted || sshActive) return;
    let stale = false;
    void taskRequest(id, "status", {})
      .then(({ task }) => {
        if (!stale) setTaskProgress(task?.project === id ? task : undefined);
      })
      .catch(() => {
        /* The task panel reports errors on explicit open. */
      });
    return () => {
      stale = true;
    };
  }, [state.project?.id, taskMounted, sshActive]);
  const [reviewHost, setReviewHost] = useState<HTMLDivElement | null>(null);
  const [inline, setInline] = useState<{
    project: string;
    path: string;
    task?: string;
    message?: string;
    preview?: { id: string; source: string };
  }>();
  const clearInline = () => setInline(undefined);
  const showTask = (goal="",entry?:string,tests=false) => {
    if(!state.project)return;
    agent.changes.setOpen("");
    clearInline();
    setTaskProgress(undefined);
    setTaskDraft({project:state.project.id,goal,entry,tests});
    setTaskHidden(false);
    navigate("model");
  };
  const [libraryRequest, setLibraryRequest] = useState<{ tab: "project" | "models" }>();
  const [configuration, setConfiguration] = usePreference(
    "fq-editor-configuration", false, state.project?.id, ["open", "closed"],
  );
  // Keep #execution as a deep link into the model editor's run panel.
  const executing = state.page === "execution";
  const documentTab = state.page === "model" && !notebookEditor.active && !bridge.liveCode &&
    (!taskDraft || taskHidden || taskDraft.project !== state.project?.id) ? documents.active : undefined;
  const sideDocument = state.page === "model" && !notebookEditor.active && !bridge.liveCode &&
    (!taskDraft || taskHidden || taskDraft.project !== state.project?.id) ? documents.side : undefined;
  const pairHost = useRef<HTMLDivElement>(null);
  const [pairSize,setPairSize] = useState({length:800,stacked:false});
  useEffect(()=>{
    const host=pairHost.current;
    if(!sideDocument || !host) return;
    const observer = new ResizeObserver(([entry])=>{
      const stacked = getComputedStyle(host).flexDirection === "column";
      const length = Math.max(1,(stacked ? entry.contentRect.height : entry.contentRect.width)-6);
      setPairSize(old=>old.length===length && old.stacked===stacked ? old : {length,stacked});
    });
    observer.observe(host);
    return ()=>observer.disconnect();
  },[sideDocument?.file.id]);
  const [pairPixels, resizePair] = useResizePreview(
    pairSize.length * documents.ratio, value => documents.resize(value / pairSize.length),
  );
  const pairRatio = pairPixels / pairSize.length;
  const runOpen = !documentTab && (executing || state.page === state.runHost);
  const [runWidth, resizeRun] = usePanelSize("execution", 320, 288, 480, state.project?.id);
  const closeRun = () => dispatch({ type: "close-run" });
  const modeling = state.page === "model" || executing;
  useEffect(() => {
    if (executing) setNotebookEditor(v => v.active ? { ...v, active: false } : v);
  }, [executing]);
  const [slim, setSlim] = usePreference("fq-nav-compact", true);
  const [left, setLeft] = usePreference("fq-agent-left");
  const [editorFocus, setEditorFocus] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [palette, setPalette] = useState(false);
  const [editorOptions,setEditorOptions]=useState(readOptions);
  const [monaco, setMonaco, editorChosen] = usePreference("fq-monaco");
  const documentMonaco = !editorChosen || monaco;
  const [panelCollapsed, collapsePanel] = usePreference("fq-bottom-collapsed", false, state.project?.id);
  const [bottom, selectBottom] = useState<"Output" | "Terminal" | "Problems">(
    "Output",
  );
  const setBottom = (name: typeof bottom) => {
    if (panelCollapsed) collapsePanel(false);
    selectBottom(name);
  };
  const study = bridge.experiment.studies;
  const [layoutWidth, setLayoutWidth] = useState(() => window.innerWidth);
  const narrow = layoutWidth <= 720;
  const [compactHidden, setCompactHidden] = useState(true);
  const compactToggle = useRef<HTMLButtonElement>(null);
  const slimRail = slim || narrow;
  const compactSidebar = narrow && !toolView && !sshActive && !state.agentOpen &&
    !editorFocus && (modeling || state.page === "program" || state.page === "jobs");
  useEffect(() => {
    const compact = window.matchMedia("(max-width: 720px)");
    const resize = () => {
      // Keep an open project dialog and its return target mounted and visible.
      if (compact.matches && treeHost.current?.querySelector("dialog[open]"))
        setCompactHidden(false);
      setLayoutWidth(window.innerWidth);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if (!compactSidebar) setCompactHidden(true);
    if (!compactSidebar || compactHidden) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented ||
        document.querySelector("dialog[open], details[open].fq-toolbar-menu")) return;
      setCompactHidden(true);
      compactToggle.current?.focus();
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [compactSidebar, compactHidden]);
  const [localHidden, setLocalHidden] = usePreference("fq-project-sidebar-hidden", false, state.project?.id);
  const [remoteHidden, setRemoteHidden] = useState(false);
  const explorerHidden = sshActive ? remoteHidden : compactSidebar ? compactHidden : localHidden;
  const setExplorerHidden = sshActive ? setRemoteHidden : compactSidebar ? setCompactHidden : setLocalHidden;
  const revealProject = () => {
    setExplorerHidden(false);
    setLibraryRequest({ tab: "project" });
  };
  const showAgent = sshActive ? remoteReview : state.agentOpen && !(toolView && narrow);
  // Acknowledge a background result only when its own conversation is visible.
  const [hiddenTurn, setHiddenTurn] = useState<string>();
  const task = agent.view.task;
  const turnKey = agent.session && task
    ? JSON.stringify([state.project?.id, agent.session.backendId, agent.session.sessionId, task.turn, task.startedAt])
    : undefined;
  useEffect(() => {
    if (!turnKey || sshActive || !agent.view.projected) return;
    if (showAgent) setHiddenTurn(current => current === turnKey ? undefined : current);
    else if (agent.view.working) setHiddenTurn(turnKey);
  }, [turnKey, sshActive, showAgent, agent.view.projected, agent.view.working]);
  const foregroundStatus = !sshActive && !showAgent && agent.session
    ? backgroundTask(agent, tr, !!turnKey && hiddenTurn === turnKey)
    : undefined;
  // Constrain the rendered panes without replacing the user's wider layout.
  const sideLimit = Math.max(170, Math.min(480, Math.floor(layoutWidth * (showAgent ? 0.22 : 0.32))));
  const agentLimit = Math.max(300, Math.min(580, Math.floor(layoutWidth * (layoutWidth <= 1080 ? 0.43 : 0.34))));
  const visibleSide = Math.min(sidebarWidth, sideLimit);
  const panels = sshActive || !toolView && modeling && !editorFocus && !(expanded && state.agentOpen);
  const canToggleSidebar = panels && (compactSidebar || layoutWidth > (showAgent ? 1080 : 720));
  const canToggleBottom = panels && !notebookEditor.active && !documentTab;
  const panelOpen = !panelCollapsed || study.open;
  const mod = navigator.platform.includes("Mac") ? "⌘" : "Ctrl+";
  const sideLabel = cn ? "项目侧栏" : "Project sidebar";
  const compactLabel = state.page === "jobs" ? (cn ? "任务侧栏" : "Jobs sidebar")
    : state.page === "program" ? tr("Quantum programs") : sideLabel;
  useEffect(() => {
    if (!canToggleSidebar && !compactSidebar) return;
    function toggleSidebar(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "b" ||
          event.isComposing || event.altKey || event.shiftKey ||
          document.querySelector("dialog[open],.fq-task-editor") ||
          (event.target instanceof Element && event.target.closest(".xterm, .fq-shell-panel, input, textarea:not(.inputarea):not(.fq-editor textarea), [contenteditable=true]:not(.fq-monaco *)"))) return;
      event.preventDefault();
      if (!event.repeat) setExplorerHidden(!explorerHidden);
    }
    window.addEventListener("keydown", toggleSidebar, true);
    return () => window.removeEventListener("keydown", toggleSidebar, true);
  }, [canToggleSidebar, compactSidebar, explorerHidden, setExplorerHidden]);
  const showPanel = (name: typeof bottom) => {
    closeTool();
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
  const [textSearch,showTextSearch]=useState<SearchRequest>();
  const [textHit,setTextHit]=useState<{doc:SearchDoc; start:number; length:number}>();
  const revealSearch=(query:string)=>{
    setExpanded(false);
    if(layoutWidth<=1080 && state.agentOpen) dispatch({type:"agent",open:false});
    setCompactHidden(false);
    if(!narrow) setLocalHidden(false);
    showTextSearch({mode:"Text",query});
  };
  const closeSearch=()=>{
    showTextSearch(undefined);
    if(narrow) setCompactHidden(true);
  };
  useEffect(()=>{showTextSearch(undefined);setTextHit(undefined)},[state.project?.id,state.page]);
  const [quickOpen, setQuickOpen] = useState<string>();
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
        setQuickOpen("");
    };
    window.addEventListener("keydown", find, true);
    return () => window.removeEventListener("keydown", find, true);
  }, [sshActive]);
  useEffect(() => {
    if (!modeling || !state.project || sshActive || notebookEditor.active || toolView) return;
    function keys(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing ||
          document.querySelector("dialog[open],.fq-task-editor") ||
          (event.target instanceof Element && event.target.closest(".xterm,.fq-shell-panel"))) return;
      const key = event.key.toLowerCase();
      if (documentTab && event.shiftKey && key==="f") {
        event.preventDefault();
        revealSearch("");
      } else if (event.shiftKey && key === "s") {
        event.preventDefault();
        if (!event.repeat) void projectWorkspace.saveAll();
      } else if (event.shiftKey && key === "t" && documents.recent) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) void documents.reopen(documents.recent);
      } else if (!event.shiftKey && event.code==="Backslash" && (documentTab || sideDocument)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (sideDocument) documents.split(undefined,false,documentTab?.file.path);
        else if (documentTab) {
          dispatch({type:"project-layout",layout:{split:undefined}});
          documents.split(documentTab.file.path,false,documents.tabs.find(t=>t!==documentTab)?.file.path);
        }
      }
    }
    window.addEventListener("keydown",keys,true);
    return ()=>window.removeEventListener("keydown",keys,true);
  });
  const studio = useSynthesisStudio(state);
  const synthInput = state.page === "synthesis" ? studio.input : null;
  const python = usePythonWorkspace(state, dispatch, bridge);
  const backgroundProjects = useBackgroundTasks(projectWorkspace.registry.projects, state.project?.id, sshActive);
  const parkedChats = useBackgroundChats(state.project ?? undefined, agent.session, projectWorkspace.registry.projects, sshActive);
  const chats = useMemo(() => parkedChats.filter(row => row.project.id === (state.project?.id ?? "")), [parkedChats, state.project?.id]);
  const backgroundTasks = useMemo(() => [...parkedChats, ...backgroundProjects], [parkedChats, backgroundProjects]);
  const editOverlaps = useEditOverlaps(sshActive ? undefined : state.project?.id, agent.session, chats,
    JSON.stringify([agent.changes.live, agent.changes.open, agent.changes.turns.map(t => [t.message, t.status])]),
    cn ? "当前会话" : "Current chat");
  const needsInput = backgroundTasks.some(row => !row.offline && row.activity.waiting);
  const failedChat = backgroundTasks.some(row => !row.offline && row.activity.task?.outcome === "error");
  const budgetAlert = !sshActive && !Object.keys(agent.view.permissions).length && !Object.keys(agent.view.questions).length &&
    [agent.view.budget, ...backgroundTasks.filter(row => !row.offline).map(row => row.activity.budget)]
    .some(item => item && ["warning", "unconfirmed", "stopping"].includes(item.state));
  const background = !showAgent && budgetAlert && !needsInput
    ? { badge: "!", label: cn ? "预算提醒" : "Budget alert" }
    : !showAgent && (needsInput || failedChat)
    ? { badge: "!", label: tr(needsInput ? "Needs input" : "Failed") }
    : foregroundStatus;
  useEffect(() => {
    for (const { activity, offline } of chats) {
      if (!offline && activity.task?.outcome && activity.session.status === "idle")
        agent.changes.settle(activity.session, activity.task);
    }
  }, [chats]);

  const openChat = async (ref: import("../../../packages/sdk/index.d.ts").SessionResource, resume?: BackgroundTask) => {
    if (ref.id !== agent.session?.id &&
        await agent.choose({ ...ref, resourceId: ref.id, availability: "active" }))
      setResumeTask(resume?.continueTurn || resume?.retryWorker || resume?.review ? resume : undefined);
  };
  const switchProjects = state.project
    ? [state.project, ...projectWorkspace.registry.projects.filter(p => p.id !== state.project?.id)]
    : projectWorkspace.registry.projects;
  const [resumeTask, setResumeTask] = useState<BackgroundTask>();
  const [historyTarget, setHistoryTarget] = useState<HistoryTarget>();
  const [targetChat, setTargetChat] = useState<BackgroundTask>();
  useEffect(() => {
    if (!targetChat) return;
    if (sshActive || targetChat.project.id !== state.project?.id) {
      setTargetChat(undefined);
      return;
    }
    // Wait for the destination workspace to restore its own session first.
    if (!agent.cwd || agent.busy || !["ready", "connected"].includes(agent.phase) ||
        (agent.session && !agent.view.projected)) return;
    setTargetChat(undefined);
    if (ownsParkedChat(targetChat)) void openChat(targetChat.activity.session, targetChat);
  }, [targetChat, sshActive, state.project?.id, agent.cwd, agent.busy, agent.phase, agent.view.projected]);
  const switchingBlocked = state.busy || projectWorkspace.busy || python.submitting;
  const [chooser, setChooser] = useState<{path: string; error: string}>();
  const [switching, setSwitching] = useState<"creating" | "opening">();
  const projectRequest = useRef<AbortController | null>(null);
  useEffect(() => () => projectRequest.current?.abort(), []);
  const showChooser = () => setChooser({path: "", error: ""});
  const closeChooser = () => {
    projectRequest.current?.abort();
    setChooser(undefined);
  };
  const showProject = () => {
    navigate("model");
    revealProject();
  };
  const switchFolder = async (path: string, create = false, resume?: BackgroundTask, history?: HistoryTarget) => {
    if (switchingBlocked || projectRequest.current || !path.trim()) return;
    const request = new AbortController();
    projectRequest.current = request;
    setSwitching(create ? "creating" : "opening");
    try {
      const success = await projectWorkspace.openProject(path, create, request.signal, error => {
        if (!request.signal.aborted) setChooser({path, error});
      });
      if (!success || request.signal.aborted) return;
      setHistoryTarget(history);
      setTargetChat(resume?.chat ? resume : undefined);
      setResumeTask(resume?.chat ? undefined : resume);
      setChooser(undefined);
      setTaskHidden(true);
      setNotebookEditor(value => ({ ...value, active: false }));
      navigate("model");
      if (narrow && (!state.project || create)) setCompactHidden(false);
      setLibraryRequest({ tab: "project" });
    } finally {
      projectRequest.current = null;
      setSwitching(undefined);
    }
  };
  useAgentNotifications(agent, backgroundTasks, state.project?.id, showAgent, cn, (id, ref) => {
    if (sshActive) return;
    if (id && id !== state.project?.id) {
      const project = projectWorkspace.registry.projects.find(p => p.id === id);
      if (!project) return;
      const target = parkedChats.find(row => row.project.id === id && row.activity.session.id === ref.id);
      void switchFolder(project.path, false, target);
    } else if (ref && (id ?? "") === (state.project?.id ?? "")) openChat(ref);
    dispatch({ type: "agent", open: true });
  });
  const projectLabel = (item: typeof switchProjects[number]) =>
    item.path !== "." && switchProjects.some(other => other.id !== item.id && other.name === item.name)
      ? "./" + item.path : item.name;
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
        if (toolView) {
          document.querySelector<HTMLButtonElement>(".fq-nav [aria-current=page]")?.focus();
          closeTool();
          return;
        }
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
  }, [dispatch, expanded, sshActive, toolView, gitOpen, reviews.close]);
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
        setCompactHidden(true);
      } else {
        const model = await readModelImport(file);
        if (program) {
          setCompactHidden(true);
          await compile(model.source, model.name);
        } else {
          setNotebookEditor((value) => ({ ...value, active: false }));
          dispatch({
            type: "model",
            model: { ...model, language: kind },
            preserveDraft: true,
          });
        }
      }
    } catch (error) {
      setCompactHidden(true);
      setUploadError(
        error instanceof Error ? error.message : "Cannot import this file.",
      );
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };
  const returnLocal = () => !sshActive || parkSSH.current?.();
  const openGit = () => {
    if (!state.project || sshActive || reviews.busy) return;
    if (reviews.open) reviews.close();
    setExperiments(undefined);
    setExpanded(false);
    setEditorFocus(false);
    setGitProject(state.project.id);
  };
  useEffect(() => {
    if (!state.project || sshActive) return;
    function shortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey ||
        event.key.toLowerCase() !== "g" || event.isComposing ||
        document.querySelector("dialog[open],.fq-task-editor") ||
        (event.target instanceof Element && event.target.closest(".xterm,.fq-shell-panel"))) return;
      event.preventDefault();
      if (!event.repeat && !gitOpen) openGit();
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [state.project?.id, sshActive, reviews.busy, reviews.open, gitOpen]);
  const openExperiments = (view: ExperimentView = "Studies") => {
    if (!returnLocal() || reviews.busy) return;
    if (reviews.open) reviews.close();
    setExpanded(false);
    setExperiments(view);
  };
  const navigate = (page: Page) => {
    if (page !== "model" && !returnLocal()) return;
    closeTool();
    setCompactHidden(true);
    if (narrow && !sshActive && state.agentOpen) dispatch({ type: "agent", open: false });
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
  const showChatChanges = () => {
    clearInline();
    setTaskHidden(true);
    navigate("model");
  };
  useEffect(() => {
    if (!resumeTask?.review) return;
    if (sshActive || state.project?.id !== resumeTask.project.id) {
      setResumeTask(undefined);
      return;
    }
    // A restored HTTP resource can have a new ID. Match the native chat
    // before opening the precise checkpoint selected in the task center.
    if (agent.busy || !agent.session || !agent.view.projected) return;
    setResumeTask(undefined);
    if (conversationKey(agent.session) !== conversationKey(resumeTask.activity.session)) return;
    const { message, path } = resumeTask.review;
    agent.changes.setOpen(message, path);
    showChatChanges();
  }, [resumeTask, sshActive, state.project?.id, agent.session, agent.busy, agent.view.projected]);
  const [agentWidth, setAgentWidth] = usePanelSize(
    "agent-right",
    370,
    300,
    580,
    state.project?.id,
  );
  const visibleAgent = Math.min(agentWidth, agentLimit);
  const [editorIssues, setEditorIssues] = useState<{
    id: string;
    source: string;
    issues: import("./contracts/quantum-workspace").Diagnostic[];
  }>();
  const turnVisible = !!agent.changes.open && !!state.project && !!agent.changes.session && state.page === "model";
  const reviewingTurn = turnVisible && !toolView;
  const editorVisible = modeling && !documentTab && !toolView && !notebookEditor.active &&
    !turnVisible && !bridge.liveCode && !(taskDraft && taskDraft.project === state.project?.id && !taskHidden);
  const currentTask =
    taskProgress?.project === state.project?.id ? taskProgress : undefined;
  const fileReviews = new Map<
    string,
    import("./components/ProjectExplorer").AgentFileReview
  >();
  const project = state.project;
  if (project && modeling && !sshActive) {
    const available = new Set(project.files?.map((f) => f.path));
    for (const turn of agent.changes.turns) {
      for (const path of turn.pendingPaths ?? turn.paths ?? []) {
        if (fileReviews.has(path) && (turn.status !== "review" || fileReviews.get(path)?.pending)) continue;
        const missing = !available.has(path) && !project.truncated;
        fileReviews.set(path, {
          pending: turn.status === "review",
          missing,
          open: async () => {
            if (missing || documents.has(path) || isTextDocument(path)) {
              clearInline();
              setTaskHidden(true);
              agent.changes.setOpen(turn.message, path);
            } else if (await openProjectFile(path)) {
              agent.changes.setOpen("");
              setInline({ project: project.id, path, message: turn.message });
            }
          },
        });
      }
    }
    if (currentTask?.status === "review" || currentTask?.status === "applied") {
      for (const change of currentTask.changes) {
        const { path } = change;
        if (
          currentTask.status === "applied" &&
          (!currentTask.accepted?.includes(path) ||
            fileReviews.has(path) ||
            !available.has(path))
        )
          continue;
        const missing = !available.has(path) && !project.truncated;
        fileReviews.set(path, {
          pending: currentTask.status === "review",
          added: change.before === null,
          missing,
          open: async () => {
            agent.changes.setOpen("");
            if (!taskMounted) setTaskDraft({ project: project.id, goal: "" });
            if (missing || currentTask.status === "applied") {
              setTaskHidden(false);
              setInline({ project: project.id, path, task: currentTask.id });
            } else if (await openProjectFile(path)) {
              setInline({ project: project.id, path, task: currentTask.id });
            }
          },
        });
      }
    }
  }
  const focusedReview =
    inline &&
    inline.project === project?.id &&
    editorVisible &&
    inline.path === state.editorLink?.project?.path
      ? inline
      : undefined;
  // Pin the synchronized text once per turn and file. Repeated writes are
  // compared with the same base, never with the user's unsaved buffer.
  const link = state.editorLink;
  const liveMessage = agent.isolated ? undefined : agent.changes.live;
  const fileKey = link?.project && link.project.id === project?.id
    ? JSON.stringify([agent.changes.session, link.id]) : undefined;
  const baseline = useRef<{
    file: string; message: string; source: string; shown: boolean;
  } | undefined>(undefined);
  const cleanFile = !!link && !link.incoming && state.source === link.base;
  const latestTurn = agent.changes.turns[0];
  useEffect(() => {
    if (monaco || !fileKey || !link?.project || !cleanFile || !editorVisible) {
      baseline.current = undefined;
      return;
    }
    if (liveMessage && (baseline.current?.file !== fileKey || baseline.current.message !== liveMessage))
      baseline.current = { file: fileKey, message: liveMessage, source: link.base, shown: false };
    const initial = baseline.current;
    if (!initial || initial.file !== fileKey || initial.shown || focusedReview) return;
    // Short turns can finish between file polls. Open their final review
    // directly, without interrupting an editor that has regained focus.
    const complete = latestTurn?.message === initial.message && latestTurn.paths?.includes(link.project.path);
    if (!complete && (!liveMessage || initial.source === link.base || !(agent.view.working || agent.sending)))
      return;
    initial.shown = true;
    if (document.activeElement?.closest(".fq-model-center")) return;
    setInline({
      project: link.project.id, path: link.project.path, message: initial.message,
      preview: complete ? undefined : { id: fileKey, source: initial.source },
    });
  }, [monaco, fileKey, liveMessage, latestTurn, link?.base, cleanFile, editorVisible, focusedReview,
      agent.view.working, agent.sending]);
  const preview = cleanFile && fileKey && focusedReview?.preview?.id === fileKey &&
    focusedReview.message === liveMessage ? focusedReview.preview : undefined;
  const inlineTask =
    focusedReview?.task &&
    focusedReview.task === currentTask?.id &&
    currentTask.status === "review" &&
    !currentTask.checking
      ? focusedReview
      : undefined;
  const inlineTurn =
    focusedReview?.message &&
    agent.changes.turns.some((t) => t.message === focusedReview.message)
      ? focusedReview.message
      : undefined;
  const openHistoryTask = (target: HistoryTarget) => {
    dispatch({type:"agent", open:true});
    if (target.project && target.project.id !== state.project?.id)
      void switchFolder(target.project.path, false, undefined, target);
    else setHistoryTarget(target);
  };
  const agentPane = () => (
    <AgentPanel
      projects={switchProjects}
      historyTarget={historyTarget}
      clearHistoryTask={() => setHistoryTarget(undefined)}
      openHistoryTask={openHistoryTask}
      backgroundTasks={backgroundTasks}
      editOverlaps={editOverlaps}
      resumeTask={resumeTask?.review ? undefined : resumeTask}
      onResumeHandled={() => setResumeTask(undefined)}
      openBackground={switchingBlocked ? undefined : (path, resume) => resume?.chat && resume.project.id === (state.project?.id ?? "")
        ? void openChat(resume.activity.session, resume) : void switchFolder(path, false, resume)}
      documentTabs={documents.all}
      activeDocument={!toolView && !turnVisible ? documentTab : undefined}
      documentRange={documentRange}
      onDiagnostics={() => setDiagnostics(true)}
      key={state.project?.id ?? "workspace"}
      target={activeNotebook || documentTab ? undefined : agentTarget(state,
        state.page === "synthesis" ? synthesisSelection(state, studio, python).current : undefined)}
      onChanges={showChatChanges}
      onProjectTask={(goal,tests)=>showTask(goal,undefined,tests)}
      taskProgress={taskDraft && taskDraft.project===state.project?.id?taskProgress:undefined}
      onShowProgress={()=>{agent.changes.setOpen("");setTaskHidden(false);navigate("model")}}
      sourceIndex={sourceIndex}
      layoutTools={
        <>
          <button
            className="fq-agent-dock-toggle"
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
      editorVisible={editorVisible && !focusedReview}
      editorIssues={editorIssues?.id === sourceIndex.activeId && editorIssues.source === state.source
        ? editorIssues.issues : undefined}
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
        ...(range && editorVisible && !focusedReview && range.end <= state.source.length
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
        ...(state.projectTabs || []).filter((tab) => tab.project.id === state.project?.id).map((tab) => ({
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
            <ProjectExplorer key={state.project?.id + ":" + !!state.project?.truncated}
              onRemote={() => openRemote("")}
              welcome={welcome ? <Welcome start={openGuide} dismiss={dismissWelcome} /> : null}
              reviews={fileReviews}
              documentPath={documentTab?.file.path}
              onGit={openGit}
              onTask={()=>showTask()}
              state={state}
              projectLabel={projectLabel}
              showChooser={showChooser}
              openProject={switchFolder}
              workspace={{
                ...projectWorkspace,
                createFile: createProjectFile,
                openFile: openProjectFile,
              }}
              dispatch={dispatch}
            />
          }
          programs={state.programs}
          models={state.models}
          folders={state.modelFolders}
          dispatch={dispatch}
          onSelect={(model, tab) => {
            documents.activate();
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
                    title={`${p.name} · ${p.compiled.qubits} qubits · depth ${p.compiled.depth} · ${p.experiment?.filename || "Compiled program"} · ${new Date(p.created).toLocaleString()}`}
                    className={
                      "fq-library-card " +
                      (p.id === state.selectedProgramId ? "selected" : "")
                    }
                    onClick={() => {
                      setCompactHidden(true);
                      dispatch({ type: "program", id: p.id });
                    }}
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
                    {p.experiment && (
                      <span className="fq-sr-only">
                        {p.experiment.has_result ? tr("Saved result") : tr("Circuit only")}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      );
    if (state.page === "jobs")
      return <JobSources state={state} setHost={setJobListHost} dispatch={(action) => {
        if (action.type === "job" || action.type === "research-run" || action.type === "compare-experiments")
          setCompactHidden(true);
        dispatch(action);
      }} />;
    if (synthInput)
      return <SynthesisPanel studio={studio} dispatch={dispatch} state={state}
        backend={synthInput.python ? python.environment?.transport : backendLabel}
        disabled={python.submitting || ["queued","running"].includes(python.run?.status || "") || compilingSource !== null}
      />;
    return null;
  };
  return (
    <div className="fq-workspace fq-ui-controls" data-theme={theme} data-execution={runOpen || undefined}>
      {chooser && (
        <ProjectPicker
          root={projectWorkspace.registry.workspace_root}
          initialPath={chooser.path}
          error={chooser.error}
          pending={switching ?? (switchingBlocked ? "waiting" : undefined)}
          edit={() => { if (chooser.error) setChooser({...chooser, error: ""}); }}
          close={closeChooser}
          submit={switchFolder}
        />
      )}
      {quickOpen !== undefined && (
        <QuickOpen key={state.project?.id} initialQuery={quickOpen}
          project={state.project}
          recent={state.editorLayout?.recent}
          activePath={documentTab?.file.path ?? state.editorLink?.project?.path}
          onOpen={openProjectFile}
          workspaceBusy={projectWorkspace.busy}
          error={projectWorkspace.error}
          onClose={() => setQuickOpen(undefined)}
          onProject={() => {
            setQuickOpen(undefined);
            closeTool();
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
            ...(state.project && !sshActive ? [
              [tr("Save all"), () => void projectWorkspace.saveAll()],
              [autoSave ? (cn ? "关闭自动保存" : "Disable Auto Save") : (cn ? "启用自动保存" : "Enable Auto Save"), () => setAutoSave(!autoSave)],
            ] as [string, () => void][] : []),
            ...(state.project && !sshActive ? [[cn ? "Git 源代码管理" : "Git source control", openGit] as [string, () => void]] : []),
            ...((projectWorkspace.undoFiles || projectWorkspace.undoMove) ? [[
              cn ? "撤销上次文件操作" : "Undo last file operation",
              () => void (projectWorkspace.undoFiles ?? projectWorkspace.undoMove)?.(),
            ] as [string, () => void]] : []),
            ...destinations.map(({page, label}): [string, () => void] => [
              "Go to " + label,
              () => navigate(page),
            ]),
            ["Go to Experiments", openExperiments],
            [
              "Find file",
              () => {
                setExpanded(false);
                setQuickOpen("");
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
              (documentTab ? documentMonaco : monaco) ? "Use basic editor" : "Use Monaco Editor",
              () => {
                if (!documentTab) showPanel("Output");
                setMonaco(!(documentTab ? documentMonaco : monaco));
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
            ["Research queue", () => openExperiments("Queue")],
            [parked ? restoreLabel : tr("Open remote folder"), () => openRemote("")],
            [cn ? "研究包" : "Research packages", () => setWorkspaceDialog("research")],
            [cn ? "备份与恢复" : tr("Backups"), () => setWorkspaceDialog("backups")],
            ["Workspace settings", () => setSettings(true)],
            [tr("Workspace"), () => {
              if (!returnLocal()) return;
              navigate("model");
              revealProject();
              dispatch({ type: "agent", open: true });
              bridge.experiment.studies.setOpen(true);
            }],
            ["Quick start", openGuide],
            ["Switch theme", toggle],
            ...(!sshActive && !switchingBlocked ? [
              ["Open project", showChooser] as [string, () => void],
              ...switchProjects.filter(p => p.id !== state.project?.id).map(
                (p): [string, () => void] => [
                  (cn ? "切换项目 · " : "Switch project · ") + projectLabel(p),
                  () => void switchFolder(p.path),
                ],
              ),
            ] : []),
          ]}
        />
      )}
      <header className="fq-header">
        <a
          href="#model"
          aria-label="FlagQuantum"
          onClick={() => navigate("model")}
        >
          <img className="fq-wordmark" src="/assets/flagquantum-wordmark.svg" alt="FlagQuantum" />
        </a>
        {!sshActive && !switchProjects.length && (
          <div className="fq-project-switch">
            <button aria-label={cn ? "选择项目" : "Choose project"} title={tr("Open project")}
              disabled={switchingBlocked} onClick={showChooser}>
              <UIIcon name="folder" size={16} />
              <span>{cn ? "项目" : "Projects"}</span>
            </button>
          </div>
        )}
        {!sshActive && switchProjects.length > 0 && (
          <ToolbarMenu
            className="fq-project-switch"
            label={cn ? "切换项目" : "Switch project"}
            disabled={switchingBlocked}
            closeOnSelect
            trigger={<>
              <UIIcon name={switching ? "refresh" : "folder"} size={16} />
              <span title={state.project?.root} aria-live="polite">
                {switching ? (cn ? "正在打开…" : "Opening…") : state.project ? projectLabel(state.project) : (cn ? "项目" : "Projects")}
              </span>
              <UIIcon name="chevron" size={13} />
            </>}
          >
            <div className="fq-switch-list">
              {switchProjects.map(item => {
                const current = item.id === state.project?.id;
                const job = backgroundProjects.find(row => row.project.id === item.id);
                return (
                  <button key={item.id} title={item.root} aria-current={current || undefined}
                    disabled={switchingBlocked}
                    onClick={() => current ? showProject() : void switchFolder(item.path)}>
                    <UIIcon name="folder" />
                    <span>{projectLabel(item)}</span>
                    {job && <small className="fq-project-activity">{job.offline ? (cn ? "待重连" : "Offline")
                      : job.activity.waiting ? (cn ? "待确认" : "Needs input")
                      : job.activity.subagents.some(c => c.status === "running") || job.activity.session.status === "running"
                        ? (cn ? "运行中" : "Running") : (cn ? "查看任务" : "View task")}</small>}
                    {current && <UIIcon name="check" />}
                  </button>
                );
              })}
            </div>
            <hr />
            <button disabled={switchingBlocked} onClick={showChooser}>
              <UIIcon name="folder" />
              {cn ? "打开其他项目…" : "Open another project…"}
            </button>
          </ToolbarMenu>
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
          <ComputeEnvironment onRemote={openRemote} backend={backend} open={computeOpen} setOpen={setComputeOpen} />
          <div className="fq-panel-switches">
            <button aria-label={sideLabel} disabled={!canToggleSidebar}
              aria-pressed={canToggleSidebar && !explorerHidden}
              title={sideLabel + " (" + mod + "B)"} onClick={() => setExplorerHidden(!explorerHidden)}>
              <UIIcon name="projectPanel" size={17} />
            </button>
            <button aria-label={cn ? "底部面板" : "Bottom panel"} disabled={!canToggleBottom}
              aria-pressed={canToggleBottom && panelOpen}
              title={(cn ? "底部面板" : "Bottom panel") + " (" + mod + "J)"}
              onClick={() => { study.setOpen(false); collapsePanel(panelOpen); }}>
              <UIIcon name="bottomPanel" size={17} />
            </button>
          </div>
          <button className="fq-theme-button" title={tr("Workspace settings")} aria-label={tr("Workspace settings")} onClick={() => setSettings(true)}>
            <UIIcon name="settings" size={17} />
          </button>
          </>}
          {sshActive && <ThemeButton />}
        </div>
        <img className="fq-flagos" src="/assets/flagos-logo-white.svg" alt="FlagOS" />
      </header>
      {workspaceDialog === "research" && (
        <ResearchPackages
          dispatch={dispatch}
          onClose={() => setWorkspaceDialog(undefined)}
          onNavigate={() => {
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
          (toolView ? " tool-view" : "") +
          ((toolView || synthInput || ((modeling || compactSidebar) && explorerHidden)) ? " explorer-hidden" : "") +
          (sshActive ? " ssh-active" : "") +
          (showAgent ? " with-agent" : "") +
          (slimRail ? " slim" : "") +
          (compactSidebar ? " compact-sidebar" : "") +
          (left ? " dock-left" : "") +
          (!toolView && !sshActive && expanded && state.agentOpen ? " agent-only" : "")
        }
        style={
          {
            "--rail": slimRail ? "48px" : "92px",
            "--side": visibleSide + "px",
            "--agent": visibleAgent + "px",
          } as React.CSSProperties
        }
      >
        <nav className="fq-nav" aria-label={tr("Research workspace")}>
          {compactSidebar ? (
            <button ref={compactToggle} className="fq-rail-toggle" aria-label={compactLabel}
              title={compactLabel + " (" + mod + "B)"} aria-expanded={!compactHidden}
              onClick={() => setCompactHidden(!compactHidden)}>
              <UIIcon name="projectPanel" size={17} />
            </button>
          ) : <button
            className="fq-rail-toggle"
            style={narrow ? { visibility: "hidden" } : undefined}
            aria-label={slim ? tr("Expand navigation") : tr("Collapse navigation")}
            title={slim ? tr("Expand navigation") : tr("Collapse navigation")}
            onClick={() => setSlim(!slim)}
          >
            <UIIcon name="collapse" className={slim ? "fq-flip" : ""} />
          </button>}
          {destinations.map(({page, label, hint}) => (
            <button
              key={page}
              title={tr(label) + " · " + tr(hint)}
              aria-label={tr(label)}
              aria-current={!toolView && !reviewingTurn && (state.page === page || (executing && page === "model")) ? "page" : undefined}
              className={!toolView && !reviewingTurn && (state.page === page || (executing && page === "model")) ? "active" : ""}
              onClick={() => {
                if (agent.changes.open) agent.changes.setOpen("");
                navigate(page);
              }}
            >
              <Icon name={page} />
              <span>{tr(label)}</span>
            </button>
          ))}
          <button
            title={tr("Experiments") + " · " + tr("Plan studies and compare results")}
            aria-current={experiments ? "page" : undefined}
            className={experiments ? "active" : ""}
            disabled={reviews.busy}
            aria-label={tr("Experiments")}
            onClick={() => experiments ? closeTool() : openExperiments()}
          >
            <Icon name="experiments" />
            <span>{tr("Experiments")}</span>
          </button>
          {!sshActive && editorSync.reviews.available && (
            <button
              className={"fq-disk-launch" + (reviews.open || reviewingTurn || gitOpen ? " active" : "")}
              aria-current={reviews.open || reviewingTurn || gitOpen ? "page" : undefined}
              aria-label={tr("Changes")}
              title={cn ? "磁盘更改与版本历史" : "Review disk changes and version history"}
              onClick={() => {
                if (reviewingTurn) return agent.changes.setOpen("");
                if (reviews.open) return closeTool();
                setExpanded(false);
                setExperiments(undefined);
                reviews.show();
              }}
            >
              <UIIcon name="changes" size={18} />
              <span>{tr("Changes")}</span>
              {editorSync.reviews.changes.length > 0 && (
                <b>{editorSync.reviews.changes.length}</b>
              )}
            </button>
          )}
          <div className="push" />
          <div className="fq-rail-divider" aria-hidden="true" />
          <button
            aria-label="FlagQAI Agent"
            title={background ? "Agent · " + background.label : "Agent"}
            aria-description={background?.label}
            aria-expanded={showAgent}
            className={showAgent ? "active" : ""}
            onClick={() => {
              if (sshActive) return setRemoteReview(!remoteReview);
              if (toolView && narrow) closeTool();
              dispatch({ type: "agent", open: !showAgent });
            }}
          >
            <Icon name="agent" />
            <span>Agent</span>
            {background && <b className="fq-agent-background" aria-hidden="true">{background.badge}</b>}
          </button>
        </nav>
        <Activity mode={toolView ? "hidden" : "visible"}>
        <aside ref={treeHost} className="fq-sidebar">{!synthInput && sidebar()}</aside>
        <Separator
          label="Resize left sidebar"
          value={visibleSide}
          onChange={setSidebarWidth}
          min={170}
          max={sideLimit}
          initial={280}
        />
        </Activity>
        <main ref={editorHost} className="fq-main">
          <Activity mode={toolView && experiments && !reviews.open ? "visible" : "hidden"}>
            <ExperimentHub key={state.project?.id} initial={experiments ?? "Studies"}
              jobs={study} dispatch={dispatch} close={closeTool} />
          </Activity>
          {toolView && gitOpen && (
            <SourceControl key={gitProject} state={state} dispatch={dispatch} close={closeTool}
              openFile={(path)=>openProjectFile(path)} openError={projectWorkspace.error} />
          )}
          {toolView && reviews.open && (
            <DiskReview
              jobs={reviews}
              onAgentTurn={agent.changes.turns.length ? () => {
                setTaskHidden(true);
                agent.changes.setOpen(agent.changes.open || agent.changes.turns[0].message);
                navigate("model");
              } : undefined}
            />
          )}
          <Activity mode={toolView ? "hidden" : "visible"}>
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
          {turnVisible && (
            <TurnChanges editOverlaps={editOverlaps} documents={documents} sourceIndex={sourceIndex} focusPath={agent.changes.focus?.path}
              key={JSON.stringify([state.project?.id, agent.changes.session, agent.changes.open, agent.changes.focus?.request])} state={state} dispatch={dispatch} changes={agent.changes} blocked={agent.view.working || agent.sending || !agent.view.projected}/>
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
              inlineReview={inlineTask ? {path:inlineTask.path,host:reviewHost,close:clearInline}
                : !taskHidden && inline?.task && inline.task===currentTask?.id
                  ? {path:inline.path,host:null,close:clearInline} : undefined}
              minimize={(hidden)=>{clearInline();setTaskHidden(hidden);}}
              close={()=>{clearInline();setTaskDraft(undefined);}}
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
          <div ref={pairHost} className="fq-run-content" data-doc-pair={sideDocument ? (documents.left?"left":"right") : undefined}>
          {sideDocument && <DocumentContext.Provider value={documents}>
            <DocumentEditor options={editorOptions} monaco={documentMonaco} key={sideDocument.file.id} state={state} dispatch={dispatch} workspace={projectWorkspace} secondary/>
            <Separator label={cn ? "调整编辑器分屏" : "Resize split editors"}
              orientation={pairSize.stacked ? "horizontal" : "vertical"}
              min={pairSize.length*.2} max={pairSize.length*.8} value={pairPixels}
              initial={pairSize.length/2} onChange={resizePair}/>
          </DocumentContext.Provider>}
          <div className="fq-primary-editor" style={sideDocument ? {flexGrow:documents.left ? (1-pairRatio)/pairRatio : pairRatio/(1-pairRatio)} : undefined}>
          {modeling && <DocumentContext.Provider value={documents}>
            {textSearch && !notebookEditor.active && !bridge.liveCode && !editorFocus &&
              <TextSearch key={state.project?.id} request={textSearch} state={state} sourceIndex={sourceIndex}
                close={closeSearch} dispatch={dispatch}
                jump={(doc:SearchDoc & {document?:boolean},start,length)=>{
                  if(doc.document && doc.file) {
                    const file=doc.file;
                    void projectWorkspace.openDocument(async()=>{
                      await documents.open(file.path,file);
                      documents.select({id:file.id,start,length});
                    });
                  } else {
                    documents.activate();
                    setTextHit({doc,start,length});
                  }
                  if(narrow) closeSearch();
                }}/>}
            {documentTab && <DocumentEditor onSelection={setDocumentRange} options={editorOptions} monaco={documentMonaco} workspace={projectWorkspace} key={documentTab.file.id} state={state} dispatch={dispatch}/>}
            <Activity mode={documentTab?"hidden":"visible"}>
            <ModelPage
              backend={backend}
              configuration={configuration}
              setConfiguration={setConfiguration}
              sourceIndex={sourceIndex}
              fileReviews={fileReviews}
              reviewSlot={inlineTask ? <div className="fq-inline-review-host" ref={setReviewHost}/> :
                preview ? (
                  <section className="fq-task-editor turn-review" aria-label={cn ? "实时差异" : "Live changes"}
                    onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); clearInline(); } }}>
                    <header>
                      <strong>{focusedReview?.path}</strong>
                      <CloseButton label={cn ? "关闭" : "Close"} onClick={clearInline}/>
                    </header>
                    <CodeDiff before={preview.source} after={state.source} language={state.language ?? "qasm"}
                      afterLabel={cn ? "磁盘版本" : "On disk"} beforeLabel={cn ? "修改前" : "Before"}/>
                  </section>
                ) : inlineTurn ? <TurnChanges editOverlaps={editOverlaps} documents={documents} key={inlineTurn+":"+focusedReview!.path}
                  focusPath={focusedReview!.path} state={state} sourceIndex={sourceIndex}
                  dispatch={dispatch} blocked={agent.view.working || agent.sending || !agent.view.projected}
                  changes={{...agent.changes,open:inlineTurn,setOpen:(next)=>{
                    clearInline();
                    if (next) agent.changes.setOpen(next);
                  }}}/> : undefined}
              onSelection={setRange}
              onEditorIssues={setEditorIssues}
              agent={agent}
              focus={editorFocus}
              setFocus={setEditorFocus}
              options={editorOptions} setOptions={setEditorOptions}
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
              revealSearch={revealSearch} textHit={textHit} clearHit={()=>setTextHit(undefined)}
              onFindFile={(path = "") => setQuickOpen(path)}
              projectWorkspace={projectWorkspace}
              onOpenProject={() => {
                revealProject();
                requestAnimationFrame(() => document.querySelector<HTMLElement>(".fq-project-explorer .fq-project-file-search input, .fq-project-explorer .fq-project-start button")?.focus());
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
            </Activity>
          </DocumentContext.Provider>}
          </div>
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
            <JobsPage onSelectJob={() => setCompactHidden(true)} historyHost={jobListHost} state={state} dispatch={dispatch} openExperiments={() => openDestination("experiments")} />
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
          <StudyDock jobs={study} show={openExperiments} />
          </Activity>
        </main>
        {(state.agentOpen || remoteNode !== undefined) && (
          <>
            {showAgent && <Separator
              label="Resize Agent"
              value={visibleAgent}
              onChange={setAgentWidth}
              min={300}
              max={agentLimit}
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
      {diagnostics && <RuntimeDiagnostics backendId={agent.session?.backendId ?? agent.backend} close={() => setDiagnostics(false)} open={openDestination}
        reconnect={agent.busy || agent.phase === "connected" || agent.phase === "connecting" ? undefined : () => {
          setDiagnostics(false);
          dispatch({type:"agent", open:true});
          void agent.connect();
        }} />}
      {settings && (
        <WorkspaceSettings slim={slim} left={left} monaco={documentTab ? documentMonaco : monaco} collapsed={panelCollapsed}
          setSlim={setSlim} setLeft={v => {setExpanded(false); setLeft(v);}} setMonaco={setMonaco}
          collapse={collapsePanel} open={openDestination} close={() => setSettings(false)} />
      )}
      {guide && <QuickStart close={() => setGuide(false)} open={openDestination} />}
      {agentDialog === "providers" && (
        <AgentSettings agent={agent} parallel={hasParallelChat(chats, state.project?.id)} initialTab="providers" onClose={() => setAgentDialog(undefined)}
          onHistory={() => setAgentDialog("history")} />
      )}
      {agentDialog === "history" && <AgentHistory projects={switchProjects} onTask={openHistoryTask} agent={agent} onClose={() => setAgentDialog(undefined)} />}
    </div>
  );
}
