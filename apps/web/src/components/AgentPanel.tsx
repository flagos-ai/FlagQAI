import { ProjectUsage, ProjectAlert, useProjectUsage } from "./ProjectUsage";
import type { HistoryTarget } from "./TaskHistory";
import { conversationKey, stored } from "../state/agent-recovery";
import { savedActivity } from "../state/task-checkpoint";
import { hasParallelChat, type BackgroundTask } from "../hooks/useBackgroundTasks";
import { AgentInventory } from "./AgentInventory";
import { AgentPopover } from "./AgentPopover";
import { documentLanguage } from "../state/document-language";
import type { useDocuments } from "../hooks/useDocuments";
import { useConversationDraft } from "../hooks/useConversationDraft";
import { GitHubIdentity } from "./GitHubIdentity";
import { githubContext, pullIntent } from "../state/github-identity.ts";
import { useLocale } from "./Locale";
import {
  chatMode,
  hasModes,
  limitedControls,
  submittedMode,
  type ChatMode,
} from "../state/chat-mode";
import {
  contextOptions,
  folderSnapshot,
  runSnapshot,
  type ContextOption,
} from "../state/agent-references";
import { pythonAPI, type PythonRun } from "../api/python-runs";
import { relatedCode } from "../state/project-index";
import { modelFilename } from "../state/model-filename";
import type { ProjectInfo } from "../state/project-workspace";
import { projectsAPI } from "../api/projects";
import { OptimizationControls } from "./OptimizationControls";
import { invalid } from "../../../../packages/workspace-service/adaptive.mts";
import { ResultsStudio } from "./ResultsStudio";

import {
  notebookAttachment,
  type NotebookContext,
} from "../state/notebook-context";
import { qaoaTaskPrompt } from "../tasks/qaoa-maxcut.mjs";
import { AgentModelSelect } from "./AgentModelSelect";
import { UIIcon } from "./UIIcon";
import { startupMessages } from "../state/agent-startup";
import { continuationDraft, continuationKey } from "../state/agent-continuation";
import { agentRunStatus, interruptedTask } from "../state/agent-run-status";
import {
  agentFollowUp,
  followUpMessageControls,
} from "../state/agent-follow-up";
import type { PlatformBridge } from "../hooks/usePlatformBridge";
import type { QuantumJob } from "../contracts/quantum-workspace";
import {
  editorSnapshot,
  jobReference,
  attachmentMessage,
  platformMessage,
  consumeAttachments,
  attachmentSnapshot,
  referenceQuery,
  type AgentAttachment,
} from "../state/agent-attachments";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { CodeExample } from "./CodeExample";
import { useAgentSubagents } from "../hooks/useAgentSubagents";
import { childRunning, dockProgress } from "../state/agent-progress";
import { AgentSubagentDock } from "./AgentSubagentDock";
import { useAutoGrowTextarea } from "../hooks/useAutoGrowTextarea";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentConversation } from "../hooks/useAgentConversation";
import { AgentCommandMenu, COMMAND_MENU_ID } from "./AgentCommandMenu";
import {
  commandQuery,
  matchCommands,
  exactCommand,
  type AgentCommand,
} from "../state/agent-commands";
import { AgentHistory } from "./AgentHistory";
import { AgentSettings } from "./AgentSettings";
import { AgentAutoCompaction } from "./AgentAutoCompaction";
import { BudgetNotice } from "./TaskBudget";
import { AgentContextButton, AgentContextUsage } from "./AgentContextUsage";
import { AgentTranscript } from "./AgentTranscript";
import type { PythonRepairRequest } from "../state/python-failure";
const suggestions = [
  {
    title: "Optimize Max-Cut",
    detail: "6 nodes · QAOA · compare and reproduce",
    icon: "experiment",
    prompt: qaoaTaskPrompt,
  },
  {
    title: "Explain this circuit",
    detail: "Gates, registers and what they do",
    icon: "circuit",
    prompt:
      "Explain the current circuit step by step, including its registers and gate hierarchy.",
  },
  {
    title: "Review the model",
    detail: "Check assumptions and suggest improvements",
    icon: "code",
    prompt:
      "Review the current model. Explain potential issues and suggest changes before applying them.",
  },
  {
    title: "Plan an experiment",
    detail: "Turn a question into a quantum workflow",
    icon: "experiment",
    prompt:
      "Help me plan an experiment with the current model, including parameters, execution settings and expected results.",
  },
];
function TaskIcon({ name }: { name: string }) {
  if (name === "circuit" || name === "code") return <UIIcon name={name} size={18} />;
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 2h6m-5 0v6l-5 8a1.2 1.2 0 0 0 1 2h12a1.2 1.2 0 0 0 1-2l-5-8V2M6 12h8" />
      <path d="M8 15h1m3 0h1" />
    </svg>
  );
}
export function AgentPanel({
  projects, historyTarget, openHistoryTask, clearHistoryTask,
  backgroundTasks = [],
  editOverlaps,
  resumeTask,
  onResumeHandled,
  openBackground,
  onDiagnostics,
  target,
  onChanges,
  onProjectTask,
  taskProgress,
  onShowProgress,
  sourceIndex,
  editorVisible,
  editorIssues,
  runFailure,
  layoutTools,
  name,
  source,
  notebook,
  contextLabel = "CURRENT MODEL",
  language = "qasm",
  agent,
  bridge,
  jobs,
  pythonRuns,
  editorFile,
  onClose,
  project,
  references = [],
  activeDocument, documentRange, documentTabs,
  pendingAttachment,
  pendingRepair,
  onRepairConsumed,
  onAttachmentConsumed,
}: {
  projects: ProjectInfo[];
  historyTarget?: HistoryTarget;
  openHistoryTask: (task: HistoryTarget) => void;
  clearHistoryTask: () => void;
  backgroundTasks?: BackgroundTask[];
  editOverlaps?: import("../hooks/useEditOverlaps").EditOverlaps;
  resumeTask?: BackgroundTask;
  onResumeHandled?: () => void;
  openBackground?: (path: string, resume?: BackgroundTask) => void;
  onDiagnostics: () => void;
  target?: ReturnType<typeof import("../state/agent-target").agentTarget>;
  onChanges?: () => void;
  onProjectTask?: (goal: string, tests?: boolean) => void;
  taskProgress?: import("../api/projects").ProjectTask;
  onShowProgress?: () => void;
  sourceIndex: import("../hooks/useProjectIndex").SourceIndex;
  editorVisible?: boolean;
  editorIssues?: import("../contracts/quantum-workspace").Diagnostic[];
  runFailure?: import("../state/python-failure").PythonFailure | null;
  layoutTools?: React.ReactNode;
  name: string;
  source: string;
  notebook?: NotebookContext;
  contextLabel?: string;
  language?: "qasm" | "python";
  agent: AgentConversation;
  bridge: PlatformBridge;
  jobs: QuantumJob[];
  pythonRuns: PythonRun[];
  editorFile?: string;
  onClose: () => void;
  project?: ProjectInfo;
  references?: AgentAttachment[];
  activeDocument?: ReturnType<typeof useDocuments>["active"];
  documentTabs?: ReturnType<typeof useDocuments>["all"];
  documentRange?: {id:string; start:number;end:number;source:string};
  pendingAttachment?: AgentAttachment;
  pendingRepair?: PythonRepairRequest;
  onRepairConsumed?: () => void;
  onAttachmentConsumed?: () => void;
}) {
  const { t: tr, chinese: githubChinese } = useLocale();
  const [githubIntent, showGithub] = useState<{
    title: string;
    login?: string;
    alias?: string;
    pr?: string;
    prompt?: string;
  }>();
  const [githubHost, setGithubHost] = useState<HTMLDivElement | null>(null);
  const [repository, setRepository] = useState<import("../state/github-identity").Repo>();
  const [githubName, setGithubName] = useState("");
  const { draft, setDraft, prepareContinuation, resumeKey, attachments, setAttachments, saved, scope: draftScope } =
    useConversationDraft(project?.id, agent.session, agent.adoptDraft);
  const githubScope = JSON.stringify([project?.id, agent.session?.id]);
  useEffect(() => {
    showGithub(undefined);
    setGithubName("");
    setRepository(undefined);
  }, [githubScope]);
  const { children: roster, team: savedTeam } = useAgentSubagents(
    agent.session?.id,
    agent.phase === "connected",
  );
  const { children, todos } = useMemo(() => dockProgress(agent.view, roster), [agent.view, roster]);
  const taskHost = useRef<HTMLDivElement>(null);
  const lastActivity = useMemo(() => {
    if (agent.phase === "connected" && agent.view.projected) return;
    const ref = agent.session ?? stored(project?.id);
    return ref ? savedActivity(project?.id, ref) : undefined;
  }, [agent.phase, agent.view.projected, agent.session, project?.id]);
  const teamRoot = agent.isolated ? agent.session?.cwd : project?.root;
  let teamTurn = true;
  if (savedTeam) {
    for (let i = agent.view.order.length - 1; i >= 0; i--) {
      const row = agent.view.rows[agent.view.order[i]];
      if (row?.kind !== "user") continue;
      teamTurn = /^\/team\s/.test(row.text);
      break;
    }
  }
  const checkpoint = savedTeam?.root === teamRoot && (savedTeam?.messageId
    ? savedTeam.messageId === agent.view.task?.messageId : teamTurn || savedTeam?.active) ? savedTeam : undefined;
  const hasTasks = !!checkpoint || !!lastActivity || !!agent.view.task || backgroundTasks.length > 0 || children.length > 0 || todos.length > 0;
  const taskButton = useRef<HTMLButtonElement>(null);
  const taskHeader = useRef<HTMLButtonElement>(null);
  const [taskAnchor, setTaskAnchor] = useState<HTMLButtonElement>();
  const contextButton = useRef<HTMLButtonElement>(null);
  const [inventory, setInventory] = useState<"skills" | "mcp">();
  useEffect(() => setInventory(undefined), [agent.session?.id]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [autoCompactionOpen, setAutoCompactionOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"models" | "providers" | null>(
    null,
  );
  const [inputFocused, setInputFocused] = useState(false),
    [commandDismissed, setCommandDismissed] = useState(false),
    [commandIndex, setCommandIndex] = useState(0);
  const [details, setDetails] = useState<{
    anchor: HTMLButtonElement;
    connection: boolean;
  }>();
  const closeOptions = () => setDetails(undefined);
  const openOptions = (event: React.MouseEvent<HTMLButtonElement>) =>
    setDetails(details?.anchor === event.currentTarget ? undefined : { anchor: event.currentTarget, connection: false });
  const [copied, setCopied] = useState(false);
  const [attachmentError, setAttachmentError] = useState("");
  const [dismissedFollowUp, setDismissedFollowUp] = useState("");
  const [preview, setPreview] = useState<AgentAttachment | null>(null);
  const [repairOffer, setRepairOffer] = useState<PythonRepairRequest | null>(
    null,
  );
  const consumedRepair = useRef<string | null>(null);
  const applyRepair = (request: PythonRepairRequest) => {
    if (attachments.length >= 4) {
      setAttachmentError(
        "Remove a code reference before adding the failed run. The repair request has not been inserted.",
      );
      return;
    }
    addAttachment(request.attachment);
    setDraft((current) =>
      current.trim() ? current + "\n\n" + request.prompt : request.prompt,
    );
    setAttachmentError("");
    setRepairOffer(null);
    onRepairConsumed?.();
    input.current?.focus();
  };
  const [caret, setCaret] = useState(draft.length);
  const [scopeFilter, setScopeFilter] = useState("All");
  const [referenceIndex, setReferenceIndex] = useState(0);
  const [referenceDismissed, setReferenceDismissed] = useState(false);
  const consumed = useRef<string | null>(null);
  const addAttachment = (item: AgentAttachment) =>
    setAttachments((previous) =>
      previous.some((value) => value.id === item.id) || previous.length >= 4
        ? previous
        : [...previous, attachmentSnapshot(item)],
    );
  useEffect(() => {
    setPreview(null);
    setAttachmentError("");
    setRepairOffer(null);
    setCopied(false);
  }, [draftScope]);
  useEffect(() => {
    if (!pendingAttachment || consumed.current === pendingAttachment.id) return;
    consumed.current = pendingAttachment.id;
    if (
      attachments.length >= 4 &&
      !attachments.some((item) => item.id === pendingAttachment.id)
    )
      setAttachmentError(
        "Attach up to four snapshots. Remove one, then send the selection again.",
      );
    addAttachment(pendingAttachment);
    onAttachmentConsumed?.();
    input.current?.focus();
  }, [pendingAttachment]);
  useEffect(() => {
    if (!pendingRepair || consumedRepair.current === pendingRepair.id) return;
    if (attachments.length >= 4) {
      setAttachmentError(
        "Remove a code reference to attach the failed Python run. Your chat draft is unchanged.",
      );
      return;
    }
    consumedRepair.current = pendingRepair.id;
    if (draft.trim()) setRepairOffer(pendingRepair);
    else applyRepair(pendingRepair);
  }, [pendingRepair, attachments.length]);
  const mention = referenceQuery(draft, caret);
  const [reading, setReading] = useState(false);
  const fileRequest = useRef<AbortController | null>(null);
  useEffect(() => () => fileRequest.current?.abort(), [project?.id]);
  const [listed, setListed] = useState<string[]>();
  const listing = !!mention && !!project?.truncated;
  useEffect(() => {
    if (!listing || !project) return;
    const c = new AbortController();
    projectsAPI
      .names(project.id, undefined, c.signal)
      .then(({ paths }) => {
        if (!c.signal.aborted)
          setListed(paths.filter((p) => documentLanguage(p)));
      })
      .catch(() => {
        if (!c.signal.aborted)
          setAttachmentError("Unable to list project files.");
      });
    return () => c.abort();
  }, [listing, project?.id]);
  const paths = useMemo(
    () => [
      ...new Set([
        ...(project?.truncated ? (listed ?? []) : []),
        ...(project?.files ?? [])
          .filter((f) => f.kind === "source")
          .map((f) => f.path),
        ...(project?.documents ?? []).map((f) => f.path),
        ...(documentTabs ?? []).map((t) => t.file.path),
      ]),
    ],
    [project, documentTabs, listed],
  );
  const texts = useMemo(
    () =>
      (documentTabs ?? [])
        .filter(
          (t) => t.restored !== "clean" && t.file.project.id === project?.id,
        )
        .map((t) => ({
          id: t.file.id,
          name: t.file.path,
          file: t.file,
          source: t.source,
          python: false,
          projectId: t.file.project.id,
        })),
    [documentTabs, project?.id],
  );
  const extraRefs = useMemo(
    () =>
      mention
        ? contextOptions(
            [
              ...sourceIndex.index.docs.filter(
                (d) => !texts.some((t) => t.id === d.id),
              ),
              ...texts,
            ],
            activeDocument?.file.id ?? sourceIndex.activeId,
            project,
            pythonRuns,
            paths,
          )
        : [],
    [
      !!mention,
      sourceIndex.index,
      sourceIndex.activeId,
      project,
      pythonRuns,
      paths,
      texts,
      activeDocument?.file.id,
    ],
  );
  type Candidate = ContextOption & { unopened?: string; job?: QuantumJob };
  const textRefs: AgentAttachment[] = texts.map((t) => ({
    id: t.id,
    name: project?.name + "/" + t.name,
    workspaceFile: t.file.workspace_path,
    source: t.source,
    kind: "model",
    documentFormat: documentLanguage(t.name)?.[1],
  }));
  const activeText = textRefs.find((t) => t.id === activeDocument?.file.id);
  let selectedText: AgentAttachment | undefined;
  if (
    activeText &&
    documentRange?.id === activeText.id &&
    documentRange.source === activeText.source
  ) {
    const { source, start, end } = documentRange;
    const startLine = source.slice(0, start).split("\n").length;
    const endLine = source.slice(0, end).replace(/\n$/, "").split("\n").length;
    selectedText = {
      ...activeText,
      id: "selection",
      name: activeText.name + " · L" + startLine,
      source: source.slice(start, end),
      selection: { startLine, endLine },
    };
  }
  const candidates: Candidate[] = [
    ...(selectedText ? [selectedText] : []),
    ...textRefs,
    ...(notebook
      ? [notebookAttachment(notebook)]
      : activeDocument
        ? []
        : [
            {
              id: "current",
              name: modelFilename(name, language),
              language,
              source,
              kind:
                contextLabel === "CURRENT PROGRAM"
                  ? ("program" as const)
                  : ("model" as const),
              workspaceFile: editorFile,
            },
          ]),
    ...references.filter(
      (r) => activeDocument || !editorFile || r.workspaceFile !== editorFile,
    ),
    ...(mention ? paths : [])
      .filter(
        (path) =>
          !textRefs.some((t) => t.name === project?.name + "/" + path) &&
          !references.some((r) => r.name === project?.name + "/" + path),
      )
      .map((path) => ({
        id: "file:" + project!.id + ":" + path,
        name: project!.name + "/" + path,
        kind: "model" as const,
        source: "",
        unopened: path,
      })),
    ...extraRefs,
    ...(mention
      ? jobs
          .filter((job) => job.result && job.status === "completed")
          .map((job) => ({
            job,
            id: "job-" + job.id,
            name: job.name + " · " + job.id.slice(0, 8),
            kind: "result" as const,
            source: "",
          }))
      : []),
  ];
  const matches = candidates
    .filter((item) => {
      if (item.folder && sourceIndex.loading) return false;
      if (scopeFilter === "All") return true;
      if (scopeFilter === "Files") return !item.label && item.kind !== "result";
      if (scopeFilter === "Runs") return item.kind === "result";
      return item.label + "s" === scopeFilter;
    })
    .filter(
      (item) =>
        !mention?.query ||
        [
          item.name,
          item.kind,
          item.label,
          item.label === "Function"
            ? "函数"
            : item.folder
              ? "目录 文件夹"
              : item.runId
                ? "运行 日志"
                : "",
          item.selection ? "code selection 代码 选区" : "",
          item.id === "current"
            ? "current model program 当前模型 当前电路"
            : "",
          item.workspaceFile || item.unopened ? "file 文件" : "",
          item.kind === "result"
            ? "job experiment 结果 实验"
            : item.kind === "program"
              ? "circuit 线路 电路"
              : "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(mention.query),
    ).slice(0, 100);
  useEffect(() => {
    if (referenceIndex >= matches.length) setReferenceIndex(0);
  }, [matches.length, referenceIndex]);
  const referenceOpen =
    inputFocused &&
    !!mention &&
    !referenceDismissed &&
    !settingsTab &&
    !historyOpen;
  useEffect(() => {
    if (referenceOpen)
      document
        .getElementById("fq-reference-option-" + referenceIndex)
        ?.scrollIntoView({ block: "nearest" });
  }, [referenceOpen, referenceIndex, scopeFilter, mention?.query]);
  const chooseReference = async (item: Candidate) => {
    if (!mention || fileRequest.current) return;

    if (
      attachments.length >= 4 &&
      !attachments.some((value) => value.id === item.id)
    ) {
      setAttachmentError(
        "Attach up to four snapshots. Remove one to add another.",
      );
      return;
    }
    setAttachmentError("");
    if (item.folder && !item.unread?.length) item = folderSnapshot(item);
    if (item.runId || ((item.unopened || item.unread?.length) && project)) {
      const req = new AbortController();
      fileRequest.current = req;
      setReading(true);
      try {
        if (item.runId) {
          const run = await pythonAPI.read(item.runId, req.signal);
          if (req.signal.aborted || input.current?.value !== draft) return;
          item = runSnapshot(item, run);
        } else if (item.folder && item.unread && project) {
          const folder = [...item.folder];
          const unread = [...item.unread];
          let size = folder.reduce(
            (n, d) => n + d.source.length + d.name.length + 10,
            0,
          );
          // Fetch only the chosen directory, stopping at the attachment budget.
          while (unread.length && size < 16000 && folder.length < 64) {
            const path = unread.shift()!;
            const file = await projectsAPI.document(
              project.id,
              path,
              req.signal,
            );
            if (req.signal.aborted || input.current?.value !== draft) return;
            folder.push({
              id: file.id,
              name: path,
              source: file.source,
              python: path.endsWith(".py"),
            });
            size += file.source.length + path.length + 10;
          }
          item = folderSnapshot({ ...item, folder, unread });
        } else if (item.unopened && project) {
          const file = await projectsAPI.document(
            project.id,
            item.unopened,
            req.signal,
          );
          if (req.signal.aborted || input.current?.value !== draft) return;
          item = {
            id: file.id,
            kind: "model",
            name: item.name,
            workspaceFile: file.workspace_path,
            source: file.source,
            documentFormat: documentLanguage(file.path)?.[1],
          };
        }
      } catch (e) {
        if (!req.signal.aborted)
          setAttachmentError(
            e instanceof Error ? e.message : "Unable to read file.",
          );
        return;
      } finally {
        fileRequest.current = null;
        setReading(false);
      }
    }
    addAttachment(item.job ? jobReference(item.job) : item);
    const next = draft.slice(0, mention.start) + draft.slice(mention.end);
    setDraft(next);
    setCaret(mention.start);
    setReferenceDismissed(true);
    requestAnimationFrame(() => {
      if (input.current?.value !== next) return;
      input.current.focus();
      input.current.setSelectionRange(mention.start, mention.start);
    });
  };
  const input = useRef<HTMLTextAreaElement>(null),
    copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    composing = useRef(false);
  useEffect(() => {
    if (agent.confirmedDraft !== null)
      setDraft((current) => (current === agent.confirmedDraft ? "" : current));
  }, [agent.confirmedDraft]);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      input.current?.focus();
      input.current?.select();
    }
  };
  const pending =
    Object.keys(agent.view.permissions).length +
    Object.keys(agent.view.questions).length;
  const ready = agent.phase === "connected" && agent.view.projected;
  // Count running conversations once, even when several children are working.
  const activeTasks = Number(ready && !pending && !agent.stopping && agent.view.stop !== "stopping" &&
    (agent.view.working || children.some(childRunning))) +
    backgroundTasks.filter(({ offline, activity }) => !offline && !activity.waiting && !activity.stopping &&
      (activity.session.status === "running" || activity.subagents.some(childRunning))).length;
  const parallel = !!project && (agent.view.working || pending > 0 || children.some(childRunning) ||
    hasParallelChat(backgroundTasks, project.id));
  const taskTitle = githubChinese ? "任务中心" : "Task center";
  const taskCount = githubChinese ? activeTasks + " 个运行中" : activeTasks + " running";
  const mode = chatMode(agent.view.controls);
  const editable = mode === "agent";
  const { experiment } = bridge;
  const team = /^\/team\s+\S/.test(draft);
  const teamAvailable = ready && editable && !experiment.enabled && !!project && agent.session?.backendId === "dsh";
  const retryTeam = /^\/team (?:resume|retry [a-z][a-z0-9-]{0,31})$/.exec(draft);
  const retryBinding = useRef<{draft: string; revision: string} | undefined>(undefined);
  const revision = retryBinding.current?.draft === draft ? retryBinding.current.revision : checkpoint?.revision;
  const staleRetry = !!retryTeam && (!revision || revision !== checkpoint?.revision || checkpoint.active);
  const teamControls = team ? {
    team: true,
    teamRoot,
    teamRevision: retryTeam ? revision : undefined,
    teamGuidance: retryTeam
      ? "Call workbench_team once with empty arguments to resume the selected assignment. Report the result. Never recreate the plan or retry manually."
      : "Use workbench_team once for this goal. Break it into scoped tasks with dependencies, assign disjoint files to parallel writers and include verification. Report actual results and blocked work. If unavailable, stop and explain. Do not substitute direct edits or other delegation.",
  } : undefined;
  const localCommand = exactCommand(draft);
  const prIntent = team ? undefined : pullIntent(draft);
  const prNumber = draft.match(/#([1-9][0-9]*)/)?.[1];
  const slashQuery = prIntent ? null : commandQuery(draft);
  const supportsFork = !agent.isolated && !!agent.session?.capabilities?.includes("fork");
  const supportsInventory = !!agent.session?.capabilities?.includes("inventory");
  const commands = matchCommands(draft).filter(command =>
    command.tab === "team" ? teamAvailable :
    command.tab === "skills" || command.tab === "mcp" ? supportsInventory :
    command.tab !== "fork" || supportsFork);
  const selectedIndex = Math.min(
    commandIndex,
    Math.max(0, commands.length - 1),
  );
  const menuOpen =
    inputFocused &&
    slashQuery !== null &&
    !commandDismissed &&
    !settingsTab &&
    !historyOpen;
  const commandDisabled = (command: AgentCommand) =>
    command.tab === "team" && !teamAvailable ? tr("Conversation unavailable")
    :
    (command.tab === "skills" || command.tab === "mcp") && !supportsInventory ? tr("Inventory unavailable")
    : command.tab === "context" && !agent.session ? tr("Start a conversation first")
    : command.tab === "fork" && (!supportsFork || !ready || agent.compacting ||
      agent.view.context?.compaction || agent.pendingDelivery || agent.stopping)
      ? tr("Conversation unavailable")
    : (command.tab === "new" || command.tab === "fork") &&
    (!agent.cwd ||
      agent.busy ||
      agent.sending ||
      agent.stopping || !!agent.answering || agent.compacting ||
      (command.tab === "fork" && (agent.view.working || pending > 0)))
      ? !agent.cwd
        ? "Connect to FlagQAI first."
        : "Finish the current turn and pending decisions first."
      : undefined;
  const selectCommand = async (command: AgentCommand) => {
    if (commandDisabled(command)) return;
    if (command.tab === "team") {
      setDraft("/team ");
      input.current?.focus();
      return;
    }
    const original = draft;
    if (command.tab === "new" || command.tab === "fork") {
      if (await (command.tab === "fork" ? agent.fork() : agent.newChat(parallel))) {
        setDraft((value) => (value === original ? "" : value));
        setCommandDismissed(true);
      }
      return;
    }
    setCommandDismissed(true);
    if (command.tab === "skills" || command.tab === "mcp") {
      setInventory(command.tab);
    } else if (command.tab === "tasks" || command.tab === "context") {
      const button = command.tab === "tasks" ? taskButton.current ?? taskHeader.current : contextButton.current;
      if (!button) return;
      if (command.tab === "tasks" && taskAnchor) taskHost.current?.querySelector<HTMLElement>("#fq-task-center")?.focus();
      else button.click();
    } else if (command.tab === "resume") {
      agent.clearError();
      setHistoryOpen(true);
    } else setSettingsTab(command.tab);
    setDraft("");
  };
  const fullAccess = agent.view.controls?.mode.current === "danger-full-access";
  const accessNotice = fullAccess
    ? tr("Full access")
    : mode === "ask"
      ? tr("Read only")
      : mode === "plan"
        ? tr("Plan only")
        : null;
  useEffect(() => {
    if ((!editable || agent.isolated) && experiment.enabled && !experiment.progress?.busy)
      experiment.setEnabled(false);
  }, [editable, agent.isolated, experiment.enabled, experiment.progress?.busy]);
  const lastPlan = useMemo(() => {
    if (mode !== "plan" || agent.view.working) return false;
    const rows = agent.view.order
      .map((id) => agent.view.rows[id])
      .filter(Boolean);
    const asked = rows.map((row) => row.kind).lastIndexOf("user");
    if (asked < 0 || submittedMode(rows[asked].text) !== "plan") return false;
    const outcome =
      agent.view.turnTimings?.[rows[asked].seq ?? rows[asked].id]?.outcome;
    if (outcome && outcome !== "completed") return false;
    return rows.slice(asked + 1).filter(row => row.kind === "assistant" && row.text.trim())
      .map(row => row.text.trim()).join("\n\n");
  }, [mode, agent.view]);
  const progress = experiment.progress;
  const opt =
    experiment.enabled && experiment.research && experiment.limits.optimize;
  const projectUsage = useProjectUsage(project?.id, !!taskAnchor, agent.view.working ||
    backgroundTasks.some(row => row.project.id === project?.id && !row.offline && row.activity.session.status !== "idle"));
  const exhausted = (projectUsage.report?.ratio ?? 0) >= 1;
  const canSend =
    !!prIntent ||
    ((!team || (teamAvailable && !staleRetry)) && !(opt && invalid(opt)) &&
      !progress?.busy &&
      !experiment.studies.locked &&
      !experiment.studies.busy &&
      ((!!localCommand && !commandDisabled(localCommand)) ||
        (!exhausted && commandQuery(draft.trim()) === null &&
          ready &&
          (!editable || agent.isolated || !!bridge.controls) &&
          agent.view.controls?.plan?.pending == null &&
          !agent.view.working &&
          !agent.sending &&
          !agent.stopping &&
          agent.view.stop !== "stopping" &&
          !agent.pendingDelivery &&
          !pending &&
          !agent.busy &&
          !agent.view.context?.compaction &&
          !!draft.trim())));
  const [contextSession, setContextSession] = useState<string>();
  const selectionRef = references.find((r) => r.id === "selection");
  const contextItem =
    editorVisible && !experiment.enabled && source.trim()
      ? editorSnapshot({
          ...(selectionRef ?? {
            id: "current",
            name: modelFilename(name, language),
            source,
            language,
            kind: "model" as const,
          }),
          workspaceFile: editorFile,
        }, editorIssues ?? [], runFailure)
      : undefined;
  const contextOn = !!contextSession && contextSession === agent.session?.id;
  const includeContext =
    !!contextItem &&
    contextOn &&
    attachments.length < 4 &&
    !attachments.some(
      (a) => a.name === contextItem.name && a.source === contextItem.source,
    );
  const [relatedScope, setRelatedScope] = useState("");
  const [excluded, setExcluded] = useState(new Set<string>());
  const scope = JSON.stringify([agent.session?.id, project?.id]);
  const allowRelated = !!project && editorVisible && !experiment.enabled;
  const useRelated = allowRelated && relatedScope === scope;
  const pinned = includeContext ? [...attachments, contextItem] : attachments;
  const related =
    useRelated && !sourceIndex.loading
      ? relatedCode(
          sourceIndex.index,
          draft,
          project!.id,
          sourceIndex.activeId,
          pinned,
          excluded,
          includeContext ? contextItem : undefined,
        )
      : [];
  const submit = async (confirmShared = false) => {
    if (prIntent) {
      if (!githubIntent)
        showGithub({ ...prIntent, pr: prNumber, prompt: draft });
      return;
    }
    if (localCommand) {
      selectCommand(localCommand);
      return;
    }
    if (!canSend || reading || (useRelated && sourceIndex.loading)) return;
    // Return focus before Send becomes Stop. Never take it back on a late reply.
    input.current?.focus({ preventScroll: true });
    const submitted = draft;
    const routing = githubContext(submitted, githubName);
    const snapshot = [...pinned, ...related];
    const text = platformMessage(
      attachmentMessage(
        routing ? submitted + "\n\n" + routing : submitted,
        agent.isolated ? snapshot.map(item => ({ ...item, workspaceFile: undefined })) : snapshot,
        editable && useRelated,
      ),
      editable && agent.isolated ? {
        schema: "flagqai.workspace-controls.v1", command: [], ...teamControls,
        taskGuidance: "Work only in the current detached Git worktree. Treat attached editor snapshots as reference. Do not edit the main checkout, switch branches, publish or merge.",
      } : editable
        ? followUpMessageControls(
            bridge.controls && {
              ...bridge.controls,
              ...teamControls,
              currentTarget: target,
              targetGuidance: "Use currentTarget for explicit references to the current file, circuit or job. Check its project before editing. Ask when the target is ambiguous. Do not publish, push, merge or submit hardware jobs without explicit confirmation.",
              github: routing && repository ? {
                repository: repository.repo,
                branch: repository.branch,
                login: githubName || undefined,
              } : undefined,
            },
            followUp,
            submitted,
            snapshot.length > 0,
          )
        : limitedControls(mode),
    );
    if (
      await (editable && experiment.enabled
        ? experiment.start(attachmentMessage(submitted, snapshot), submitted)
        : agent.send(text, submitted, undefined, resumeKey, undefined, confirmShared))
    ) {
      setDraft((current) => (current === submitted ? "" : current));
      setExcluded(new Set());
      setAttachments((current) => consumeAttachments(current, snapshot));
    }
  };
  const hasThread =
    agent.view.order.length > 0 ||
    pending > 0 ||
    agent.view.working ||
    !!agent.pendingDelivery;
  const running =
    experiment.studies.locked ||
    progress?.busy ||
    agent.view.working ||
    agent.sending ||
    agent.stopping ||
    agent.view.stop === "stopping" ||
    pending > 0;
  const latestChange = agent.changes.turns[0];
  const syntax = latestChange?.message === agent.view.task?.messageId ? latestChange?.syntax : undefined;
  const runStatus = agentRunStatus(agent);
  const statusLabel = tr(runStatus);
  const connecting = ["Connecting…", "Synchronizing…", "Reconnecting…"].includes(runStatus);
  const restoring = connecting && !!agent.session && !hasThread;
  const activeBackend = agent.session?.backendId ?? agent.backend;
  const issue = agent.startupIssue;
  const configure = issue === "provider";
  const startChat = !localCommand && !running &&
    (!!issue || (!agent.session && agent.phase === "ready"));
  const start = () => {
    if (configure) setSettingsTab("providers");
    else if (issue === "missing" || issue === "unavailable") void agent.refresh();
    else void agent.connect();
  };
  const startupStatus = issue && (
    <div className="fq-agent-startup" role="status">
      <strong>{startupMessages[issue][githubChinese ? 1 : 0]}</strong>
      {!configure && (
        <button type="button" className="link" onClick={onDiagnostics}>
          {githubChinese ? "运行环境诊断" : "Check setup"}
        </button>
      )}
      {agent.error && (
        <details>
          <summary>{githubChinese ? "技术详情" : "Technical details"}</summary>
          <span>{agent.error}</span>
        </details>
      )}
    </div>
  );
  const followUp = useMemo(() => agentFollowUp(agent.view), [agent.view]);
  const followUpKey = `${agent.session?.id}:${followUp?.key}`;
  const resumable = editable && ready && !running && !agent.busy && !agent.pendingDelivery &&
    !attachments.length && !experiment.enabled && !agent.view.stopQueued && !agent.compacting && !agent.view.context?.compaction &&
    !agent.changes.loading && !(agent.changes.live && agent.changes.live === agent.view.task?.messageId) &&
    !roster.some(child => child.pending || child.status === "running") && interruptedTask(agent.view);
  const canContinue = resumable && !draft;
  const pauseTurn = editable && ready && agent.view.working && !agent.busy && !pending &&
    !agent.sending && !agent.stopping && !agent.pendingDelivery && !experiment.enabled &&
    !agent.view.steering && !agent.view.task?.outcome && agent.view.stop !== "stopping" ? agent.view.task?.turn : undefined;
  const instruction = !resumeKey && draft.trim() && !draft.trimStart().startsWith("/") && !attachments.length;
  const guidance = instruction && resumable
    ? continuationDraft(agent.view, agent.changes.turns, agent.isolated, githubChinese) : undefined;
  const steer = pauseTurn !== undefined && instruction && agent.session?.backendId === "dsh" &&
    !includeContext && !useRelated && !reading && !agent.compacting && !agent.view.context?.compaction;
  const prepareRetry = teamAvailable && !running && !agent.busy && !agent.pendingDelivery &&
    !draft && !attachments.length && !agent.changes.live && !agent.changes.loading &&
    !pending && !children.some(childRunning) ? (id: string) => {
    const next = "/team retry " + id;
    if (!checkpoint) return;
    retryBinding.current = { draft: next, revision: checkpoint.revision };
    setDraft(next);
    setCaret(next.length);
    input.current?.focus();
  } : undefined;
  function continueTask() {
    if (!canContinue) return;
    const prompt = continuationDraft(agent.view, agent.changes.turns, agent.isolated, githubChinese);
    if (!prompt) return;
    if (checkpoint && !checkpoint.active && checkpoint.tasks.some(t => t.status === "pending" || t.status === "interrupted")) {
      prompt.draft = "/team resume";
      retryBinding.current = { draft: prompt.draft, revision: checkpoint.revision };
    }
    prepareContinuation(prompt);
    setCaret(prompt.draft.length);
    input.current?.focus();
  }
  useEffect(() => {
    // The stream can replay earlier turns and reconcile a delivery receipt
    // before the saved turn and its controls arrive.
    if (!resumeTask || !ready || agent.busy || agent.pendingDelivery ||
        (project?.id ?? "") !== resumeTask.project.id || !agent.view.task ||
        agent.view.task.turn < (resumeTask.activity.task?.turn ?? 0)) return;
    if (!canContinue && !draft && !attachments.length && !experiment.enabled &&
        (!agent.view.task.outcome || agent.changes.loading ||
          (agent.changes.live && agent.changes.live === agent.view.task.messageId))) return;
    if (resumeTask.retryWorker && !checkpoint && !draft && !attachments.length &&
        agent.view.task.messageId === resumeTask.activity.task?.messageId && agent.session?.id === resumeTask.activity.session.id) return;
    const previous = resumeTask.activity;
    if (resumeTask.retryWorker) {
      if (previous.team && agent.session?.sessionId === previous.session.sessionId &&
          agent.session?.backendId === previous.session.backendId && agent.session?.cwd === previous.session.cwd &&
          previous.task?.messageId === agent.view.task.messageId && previous.task?.turn === agent.view.task.turn &&
          previous.team.revision === checkpoint?.revision && !checkpoint.active)
        prepareRetry?.(resumeTask.retryWorker);
    } else if (canContinue &&
        agent.session?.sessionId === previous.session.sessionId &&
        agent.session?.backendId === previous.session.backendId &&
        agent.session?.cwd === previous.session.cwd &&
        continuationKey(agent.view.task) === continuationKey(previous.task)) continueTask();
    onResumeHandled?.();
  }, [resumeTask, ready, agent.busy, agent.pendingDelivery, agent.session, agent.view.task, canContinue, project?.id, checkpoint, agent.changes.loading, agent.changes.live]);
  const openingHistory = useRef<HistoryTarget | undefined>(undefined);
  useEffect(() => {
    if (!historyTarget || historyTarget.project?.id !== project?.id || agent.busy ||
        !agent.cwd || (!ready && agent.phase !== "ready")) return;
    const {session, task, action} = historyTarget;
    if (!agent.session || conversationKey(agent.session) !== conversationKey(session)) {
      if (openingHistory.current === historyTarget) return;
      openingHistory.current = historyTarget;
      void agent.choose(session).then(ok => { if (!ok) clearHistoryTask(); });
      return;
    }
    if (!ready || agent.changes.loading) return;
    clearHistoryTask();
    if (action === "fork") {
      if (!supportsFork || !task.anchor || running || agent.pendingDelivery || agent.compacting)
        agent.historyError(githubChinese ? "当前会话暂时无法派生" : "Cannot fork this conversation right now.");
      else void agent.fork(task.anchor);
      return;
    }
    if (!draft && !attachments.length && !running && !agent.pendingDelivery) {
      if (canContinue && agent.view.task?.messageId === task.messageId) continueTask();
      else if (agent.view.task?.messageId !== task.messageId) {
        const next = githubChinese ? "接着第 " + task.turn + " 轮任务，" : "Continuing the task from turn " + task.turn + ", ";
        setDraft(next);
        setCaret(next.length);
      }
    }
    input.current?.focus();
  }, [historyTarget, project?.id, agent.busy, agent.session, agent.phase, ready, agent.changes.loading]);
  const suggestedPrompt = !canContinue &&
    editable &&
    ready &&
    !running &&
    !agent.busy &&
    !agent.pendingDelivery &&
    !agent.error &&
    !draft &&
    !attachments.length &&
    dismissedFollowUp !== followUpKey
      ? followUp?.prompt
      : undefined;
  const placeholder = suggestedPrompt ||
    (mode === "ask"
      ? tr("Ask a question or attach code with @…")
      : mode === "plan"
        ? tr("What should the plan cover?")
        : tr("Ask FlagQAI…"));
  useAutoGrowTextarea(input, draft || placeholder);
  const showSource = contextItem && (agent.session || selectionRef);
  const compactRelated = !showSource && !agent.session;
  const relatedLabel = githubChinese ? "关联文件" : "Related files";
  const relatedState = githubChinese ? (useRelated ? "开" : "关") : (useRelated ? "On" : "Off");
  const relatedToggle = allowRelated && (
    <button
      className="fq-related-toggle"
      aria-pressed={useRelated}
      aria-label={relatedLabel + " · " + relatedState}
      title={githubChinese
        ? "关联文件 · 发送前预览最多两个代码片段和相关路径"
        : "Related files · Preview up to two snippets and matching paths before sending"}
      onClick={() => {
        setRelatedScope(useRelated ? "" : scope);
        setExcluded(new Set());
      }}
    >
      {compactRelated ? <UIIcon name="folder" size={15} /> : relatedLabel}
    </button>
  );
  return (
    <section className="fq-agent-panel" aria-label="FlagQAI Agent workspace">
      {repairOffer && (
        <Modal
          className="fq-attachment-preview"
          label="Add Python repair request"
          onClose={() => {
            setRepairOffer(null);
            onRepairConsumed?.();
          }}
        >
          <header>
            <h2>Add Python repair request</h2>
            <CloseButton
              label="Close repair request"
              onClick={() => {
                setRepairOffer(null);
                onRepairConsumed?.();
              }}
            />
          </header>
          <p>
            Your chat draft is already filled. Keep it and append the repair
            instructions with the failed source and logs, or cancel without
            changing it.
          </p>
          <p>{repairOffer.attachment.failure?.summary}</p>
          <footer>
            <button
              onClick={() => {
                setRepairOffer(null);
                onRepairConsumed?.();
              }}
            >
              {tr("Cancel")}
            </button>
            <button
              className="primary"
              onClick={() => applyRepair(repairOffer)}
            >
              Append repair request
            </button>
          </footer>
        </Modal>
      )}
      {autoCompactionOpen && (
        <AgentAutoCompaction
          key={agent.session?.id}
          agent={agent}
          onClose={() => setAutoCompactionOpen(false)}
        />
      )}
      {historyOpen && (
        <AgentHistory projects={projects} onTask={openHistoryTask}
          key={agent.cwd}
          agent={agent}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {inventory && agent.session && (
        <AgentInventory key={agent.session.id} session={agent.session.id} kind={inventory}
          locked={!ready || running || agent.busy || agent.compacting || !!agent.pendingDelivery}
          onClose={() => setInventory(undefined)} />
      )}
      {settingsTab && (
        <AgentSettings
          parallel={parallel}
          agent={agent}
          initialTab={settingsTab}
          onHistory={() => {
            setSettingsTab(null);
            setHistoryOpen(true);
          }}
          onClose={() => setSettingsTab(null)}
        />
      )}
      <div
        className="fq-agent-session-controls fq-agent-header"
        aria-label="Agent controls"
      >
        <div className="fq-agent-identity">
          <span>FlagQAI</span>
          <div className="fq-github-host" ref={setGithubHost} />
        </div>
        <button
          data-connecting={connecting || undefined}
          className={"fq-agent-connection-status " + (ready ? "available" : "")}
          disabled={agent.busy && agent.phase !== "connected"}
          aria-label={
            agent.phase === "connected"
              ? tr("Agent connection details")
              : tr("Connect Agent")
          }
          aria-expanded={agent.phase === "connected" ? !!details?.connection : undefined}
          title={
            statusLabel +
            (agent.phase === "connected"
              ? tr(" · Connection details")
              : tr(" · Click to connect"))
          }
          aria-haspopup={agent.phase === "connected" ? "dialog" : undefined}
          onClick={(event) =>
            agent.phase === "connected"
              ? setDetails(details?.connection ? undefined : { anchor: event.currentTarget, connection: true })
              : start()
          }
        >
          <span role="status" aria-label={statusLabel}>
            <i
              className={ready && (agent.stopping || running) ? "active" : ""}
            />
          </span>
        </button>
        <button
          aria-label={tr("Models and providers")}
          className="fq-agent-settings-control"
          title="Models and providers · /model · /provider"
          onClick={() => setSettingsTab("providers")}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            aria-hidden="true"
          >
            <path d="m8 2-.5 2-2 .9-1.9-.5-2 3.4 1.4 1.5v2l-1.4 1.5 2 3.4 1.9-.5 2 .9.5 2h4l.5-2 2-.9 1.9.5 2-3.4-1.4-1.5v-2L18 7.9l-2-3.4-1.9.5-2-.9-.5-2Z" />
            <circle cx="10" cy="10" r="3" />
          </svg>
        </button>
        <button
          className="fq-agent-new-chat"
          aria-label={tr("New chat")}
          title={parallel ? (githubChinese ? "新建并行会话 · Git 项目从 HEAD 隔离" :
            "New parallel chat · Git projects start from HEAD") : tr("New chat") + " · /new"}
          disabled={!agent.cwd || agent.busy || agent.sending || agent.stopping || !!agent.answering || agent.compacting || experiment.studies.locked || progress?.busy}
          onClick={() => !agent.session && issue ? start() : void agent.newChat(parallel)}
        >
          <UIIcon name="plus" size={14} />
          <span className="fq-new-chat-label">{tr("New chat")}</span>
        </button>
        <button
          type="button"
          ref={taskHeader}
          className="fq-task-toggle"
          aria-label={taskTitle}
          aria-description={activeTasks ? taskCount : undefined}
          aria-expanded={!!taskAnchor}
          aria-controls={taskAnchor ? "fq-task-center" : undefined}
          title={[taskTitle, activeTasks && taskCount, "/tasks"].filter(Boolean).join(" · ")}
          onClick={event => setTaskAnchor(taskAnchor ? undefined : event.currentTarget)}
        >
          <UIIcon name="tasks" size={16} />
          {activeTasks > 0 && <span aria-hidden="true">{activeTasks > 99 ? "99+" : activeTasks}</span>}
        </button>
        <button
          aria-label="Resume Agent session"
          title="History · /resume"
          onClick={() => {
            agent.clearError();
            setHistoryOpen(true);
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 9a7 7 0 1 1 2 6M3 4v5h5m2-3v4l3 2" />
          </svg>
        </button>
        {layoutTools}
        <button
          className="fq-agent-models"
          aria-label="Show model library"
          title={
            contextLabel === "CURRENT PROGRAM"
              ? "Show quantum programs"
              : "Show model library"
          }
          onClick={onClose}
        >
          <UIIcon name="workspace" size={14} />
        </button>
      </div>
      {project && (
        <div className="fq-agent-project" aria-label={githubChinese ? "项目上下文" : "Project context"}>
          <UIIcon name="folder" size={13} />
          <strong title={repository ? project.path + " · " + repository.branch : project.path}>
            {project.name}
          </strong>
          {agent.isolated && <span className="fq-project-branch" title={agent.session?.cwd}>
            {githubChinese ? "独立工作区" : "Worktree"} {agent.session?.cwd.split("/").pop()?.slice(0, 8)}
          </span>}
          {!agent.isolated && repository && <span className="fq-project-branch" title={repository.repo + " · " + repository.branch}>{repository.branch}</span>}
          {target && <span title={target.name}>{target.name}</span>}
        </div>
      )}
      {!issue && !connecting && !["Connected", "Working", "Not connected"].includes(runStatus) && (
        <div className="fq-agent-state-note">{statusLabel}</div>
      )}
      {hasThread && startupStatus}
      {!issue && agent.error && (
        <div className="fq-agent-error" role="alert">
          <span>{tr(agent.error)}</span>
          <button aria-label={tr("Dismiss Agent error")} title={tr("Dismiss Agent error")} onClick={agent.clearError}>
            <UIIcon name="close" size={14} />
          </button>
        </div>
      )}
      {hasThread ? (
        <AgentTranscript
          agent={agent}
          roster={roster}
          bridge={bridge}
          jobs={jobs}
          deliveryReady={
            ready && !agent.busy && !agent.view.context?.compaction &&
            (agent.pendingDelivery?.expectedTurn === undefined ? !running :
              agent.view.working && agent.view.task?.turn === agent.pendingDelivery.expectedTurn && !pending && !agent.stopping)
          }
          onPrepare={(prompt) => {
            const next = draft.trim() ? draft + "\n\n" + prompt : prompt;
            if (next.length > 6000)
              throw Error(
                "The chat draft is too long to append an iteration request. Save or shorten it first; nothing has been replaced.",
              );
            setDraft(next);
            setCaret(next.length);
            input.current?.focus();
          }}
        />
      ) : issue ? (
        <div className="fq-agent-body" role="log" aria-label="Agent conversation">
          <div className="fq-agent-empty-thread">{startupStatus}</div>
        </div>
      ) : (
        <div
          className="fq-agent-body"
          role="log"
          aria-label="Agent conversation"
        >
          <div className="fq-agent-empty-thread">
            <div className="fq-agent-welcome">
              <h2>
                {restoring ? tr("Restoring your conversation…") : tr("How can I help?")}
              </h2>
            </div>
            {!restoring && (
              <div
                className="fq-agent-suggestions"
                role="group"
                aria-label={tr("Suggested questions")}
              >
                {suggestions.map((task) => (
                  <button
                    key={task.title}
                    onClick={() => {
                      setDraft((previous) =>
                        previous.trim()
                          ? previous + "\n\n" + task.prompt
                          : task.prompt,
                      );
                      input.current?.focus();
                    }}
                  >
                    <span className="fq-agent-task-icon">
                      <TaskIcon name={task.icon} />
                    </span>
                    <span>{tr(task.title)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {preview && (
        <Modal
          className="fq-attachment-preview"
          label="Attachment preview"
          onClose={() => setPreview(null)}
        >
          <header>
            <h2 title={preview.workspaceFile}>{preview.name}</h2>
            <CloseButton
              label="Close attachment preview"
              onClick={() => setPreview(null)}
            />
          </header>
          {preview.workspaceFile && preview.workspaceFile !== preview.name && (
            <bdi>{preview.workspaceFile}</bdi>
          )}
          {preview.references?.map((r) => (
            <div key={r.path + ":" + r.line}>
              {r.role} · {r.path}:{r.line}
            </div>
          ))}
          <CodeExample
            title={preview.name}
            code={preview.source}
            language={
              preview.documentFormat || preview.kind === "folder" || preview.kind === "result"
                ? "plain"
                : preview.language || "qasm"
            }
          />
          {preview.diagnostics?.map((d, i) => (
            <div className={"fq-diagnostic " + d.severity} key={i}>
              {d.line}:{d.column} · {d.message}
            </div>
          ))}
          {preview.failure && (
            <>
              <p>
                Failed run {preview.failure.runId} ·{" "}
                {preview.failure.sourceHash} · {preview.failure.summary}
              </p>
              <CodeExample
                title={
                  "Failure logs" +
                  (preview.failure.logsTruncated ? " (tail, truncated)" : "")
                }
                code={preview.failure.logs}
                language="plain"
              />
            </>
          )}
        </Modal>
      )}
      <div className="fq-task-host" ref={taskHost} />
      <div className="fq-agent-composer">
        {project?.id ? (
          <GitHubIdentity
            key={githubScope}
            toolbarHost={githubHost}
            intent={githubIntent}
            pr={githubIntent ? githubIntent.pr : prNumber}
            onChange={setGithubName}
            onRepository={setRepository}
            project={project.id}
            session={agent.session?.id ?? ""}
            start={() =>
              showGithub({
                ...prIntent,
                title: prIntent?.title ?? "",
                pr: prNumber,
                prompt: prIntent ? draft : undefined,
              })
            }
            close={(created) => {
              showGithub(undefined);
              if (created && draft === githubIntent?.prompt) setDraft("");
            }}
          />
        ) : (
          <>
            <GitHubIdentity project="" toolbarHost={githubHost} />
            {githubIntent && (
              <div className="fq-gh-hint" role="status">
                {githubChinese
                  ? "请先打开 GitHub 仓库。"
                  : "Open a GitHub repository first."}
                <button onClick={() => showGithub(undefined)}>×</button>
              </div>
            )}
          </>
        )}
        {(progress || experiment.enabled) && (
          <div
            className="fq-experiment"
            role={progress?.failed ? "alert" : "status"}
          >
            <div>
              <strong>{progress?.label ? tr(progress.label) : "Circuit experiment"}</strong>
              {progress && !progress.busy && (
                <button
                  aria-label="Dismiss experiment"
                  onClick={experiment.dismiss}
                >
                  ×
                </button>
              )}
            </div>
            {progress?.summary && <small>{progress.summary}</small>}
            {progress?.plot && <ResultsStudio plot={progress.plot} />}
            {progress?.search && (
              <div className="fq-sweep">
                <table>
                  <thead>
                    <tr>
                      <th>p</th>
                      <th>Exact</th>
                      <th>Sampled</th>
                    </tr>
                  </thead>
                  <tbody>
                    {progress.search.rows.map((r) => (
                      <tr
                        key={r.depth}
                        data-best={r.depth === progress.search?.best.depth}
                      >
                        <td>{r.depth}</td>
                        <td>
                          <span
                            style={{
                              width:
                                (100 * Math.abs(r.score)) /
                                  Math.max(
                                    ...progress.search!.rows.map((x) =>
                                      Math.abs(x.score),
                                    ),
                                    1e-9,
                                  ) +
                                "%",
                            }}
                          />
                          {r.score.toFixed(4)}
                        </td>
                        <td>{r.sampled.toFixed(4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <details>
                  <summary>
                    Best angles · p={progress.search.best.depth}
                  </summary>
                  {progress.search.best.angles.map(([g, b], i) => (
                    <small key={i}>
                      Layer {i + 1} · γ {g.toFixed(4)} · β {b.toFixed(4)}
                    </small>
                  ))}
                </details>
                <button onClick={() => experiment.compare()}>Compare</button>
                <button onClick={() => experiment.compare(true)}>
                  Replay check
                </button>
              </div>
            )}
            {progress?.job && !progress.program && (
              <button onClick={experiment.results}>{tr("Results")}</button>
            )}
            {progress?.program && (
              <div>
                <span>
                  {progress.program.compiled.qubits} qubits · depth{" "}
                  {progress.program.compiled.depth}
                </span>
                <button onClick={experiment.circuit}>{tr("Circuit")}</button>
                {progress.job && (
                  <button onClick={experiment.results}>{tr("Results")}</button>
                )}
              </div>
            )}
            {experiment.enabled && !progress?.busy && (
              <>
                <div className="fq-run-mode">
                  <button
                    aria-pressed={!experiment.research && !experiment.python}
                    onClick={() => {
                      experiment.setResearch(false);
                      experiment.setPython(false);
                    }}
                  >
                    OpenQASM
                  </button>
                  <button
                    aria-pressed={!experiment.research && experiment.python}
                    onClick={() => {
                      experiment.setResearch(false);
                      experiment.setPython(true);
                    }}
                  >
                    Python SDK
                  </button>
                  <button
                    aria-pressed={experiment.research}
                    title="Runs restricted Python and sends results to the Agent"
                    onClick={() => experiment.setResearch(true)}
                  >
                    {tr("Research")}
                  </button>
                </div>
                {!experiment.research && experiment.python && (
                  <label className="fq-auto-iterate">
                    <input
                      type="checkbox"
                      checked={experiment.auto}
                      onChange={(e) => experiment.setAuto(e.target.checked)}
                    />{" "}
                    Auto iterate · ≤3 runs per graph
                  </label>
                )}
                {experiment.research ? (
                  <section className="fq-study">
                    <div>
                      {(["rounds", "minutes", "tokens"] as const).map((k) => (
                        <label key={k}>
                          {k === "tokens"
                            ? "Est. tokens"
                            : k === "rounds"
                              ? "Rounds"
                              : "Minutes"}
                          <select
                            value={experiment.limits[k]}
                            onChange={(e) =>
                              experiment.setLimits({
                                ...experiment.limits,
                                [k]: Number(e.target.value),
                              })
                            }
                          >
                            {(k === "tokens"
                              ? [2000, 6000, 12000, 24000, 48000]
                              : k === "minutes"
                                ? [1, 3, 5, 10, 20, 30]
                                : [1, 2, 3, 4, 5, 6, 8, 10]
                            ).map((n) => (
                              <option key={n}>{n}</option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                    <OptimizationControls
                      value={experiment.limits.optimize}
                      change={(optimize) =>
                        experiment.setLimits({ ...experiment.limits, optimize })
                      }
                    />
                  </section>
                ) : (
                  <small>
                    {bridge.experimentShots} shots
                  </small>
                )}
              </>
            )}
          </div>
        )}
        {reading && <small role="status">Loading reference…</small>}
        {attachmentError && (
          <small role="status" className="fq-attachment-warning">
            {attachmentError}
          </small>
        )}
        {referenceOpen && (
          <div className="fq-reference-menu">
            <div
              className="fq-ref-categories"
              role="group"
              aria-label="Reference type"
            >
              {["All", "Files", "Folders", "Functions", "Runs"].map((label) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={scopeFilter === label}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setScopeFilter(label);
                    setReferenceIndex(0);
                    input.current?.focus();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              role="listbox"
              aria-label="Attach code reference"
              id="fq-reference-menu"
            >
              {matches.map((item, index) => (
                <button
                  key={item.id}
                  role="option"
                  aria-selected={index === referenceIndex}
                  id={"fq-reference-option-" + index}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setReferenceIndex(index)}
                  onClick={() => chooseReference(item)}
                >
                  <span>
                    {item.label ??
                      (item.selection
                        ? "Selected code"
                        : item.id === "current"
                          ? "Current " +
                            (item.kind === "program" ? "program" : "model")
                          : item.kind === "result"
                            ? "Experiment result"
                            : item.workspaceFile || item.unopened
                              ? "Project file"
                              : item.kind === "program"
                                ? "Circuit"
                                : "Saved model")}
                  </span>
                  <strong title={item.name}>{item.name}</strong>
                </button>
              ))}
              {!matches.length && (
                <small>
                  {sourceIndex.loading
                    ? "Indexing project…"
                    : "No matching files, folders, functions or results."}
                </small>
              )}
            </div>
          </div>
        )}

        {menuOpen && (
          <AgentCommandMenu
            commands={commands}
            selected={selectedIndex}
            onSelect={(command) => void selectCommand(command)}
            disabledReason={commandDisabled}
            onHover={setCommandIndex}
          />
        )}
        {taskProgress && (
          <div className="fq-task-pulse" role="status">
            <button
              type="button"
              onClick={onShowProgress}
              title={taskProgress.goal}
            >
              <strong>
                {taskProgress.backend === "codex" ? "Codex" : "DSH"} ·{" "}
                {taskProgress.checking
                  ? "Verifying selection"
                  : taskProgress.status === "review"
                    ? "Review changes"
                    : taskProgress.status}
              </strong>
              <span>
                {taskProgress.error ||
                  (taskProgress.stream
                    ? "Writing proposed changes…"
                    : taskProgress.events.at(-1)?.split("\n")[0])}
              </span>
            </button>
          </div>
        )}
        <ProjectAlert report={projectUsage.report} />
        <BudgetNotice reading={agent.view.budget} />
        {agent.changes.shared && !running && (
          <div className="fq-turn-warning" role="alert">
            <span>{githubChinese ? "其他会话正在编辑同一目录，修改可能相互覆盖。" :
              "Another chat is editing this folder. Changes may overwrite each other."}</span>
            <button type="button" onClick={agent.changes.dismissShared}>{tr("Cancel")}</button>
            <button type="button" disabled={!canSend || !!localCommand || !!prIntent || experiment.enabled}
              onClick={() => void submit(true)}>{githubChinese ? "仍然发送" : "Send anyway"}</button>
          </div>
        )}
        {syntax?.error && !running && (
          <div className="fq-turn-warning" role="alert">
            <span>{syntax.path} · {syntax.error}</span>
            {!agent.isolated && editable && onProjectTask && taskProgress?.status !== "running" && taskProgress?.status !== "review" &&
              <button type="button" onClick={() => onProjectTask(
                "Fix the Python syntax error in " + syntax.path + " and run the project tests.", true)}>
                {githubChinese ? "修复并测试" : "Fix & test"}
              </button>}
          </div>
        )}
        {agent.changes.warning && (
          <div className="fq-turn-warning" role="alert">
            <UIIcon name="warning" size={14} />
            {agent.changes.warning.detail ? (
              <details key={agent.changes.warning.title + agent.changes.warning.detail}>
                <summary>{tr(agent.changes.warning.title)}</summary>
                <div>{agent.changes.warning.detail}</div>
              </details>
            ) : (
              tr(agent.changes.warning.title)
            )}
          </div>
        )}
        {project && agent.changes.turns.length > 0 && (
          <button
            type="button"
            className="fq-task-launch"
            onClick={() => {
              agent.changes.setOpen(agent.changes.turns[0].message);
              onChanges?.();
            }}
          >
            {githubChinese ? "更改" : "Changes"} · {agent.changes.turns.length}{" "}
            {githubChinese ? "轮" : agent.changes.turns.length === 1 ? "turn" : "turns"} →
          </button>
        )}
        {agent.view.steering && <span role="status" className="fq-access-notice">
          {githubChinese ? "追加指令等待接收" : "Instructions queued"}
        </span>}
        {steer && !exhausted && (
          <button type="button" className="fq-task-launch" onClick={async () => {
            const submitted = draft;
            if (await agent.send(submitted, submitted, undefined, undefined, pauseTurn))
              setDraft(current => current === submitted ? "" : current);
          }}>{githubChinese ? "追加到当前任务" : "Add instructions"}</button>
        )}
        {pauseTurn !== undefined && (
          <button type="button" className="fq-task-launch"
            title={githubChinese ? "中断当前轮次，保留已有修改" : "Interrupt this turn and keep existing edits"}
            onClick={() => void agent.stop(pauseTurn)}>
            {githubChinese ? "暂停任务" : "Pause task"}
          </button>
        )}
        {guidance && guidance.draft.length + draft.length + 2 <= 6000 && (
          <button type="button" className="fq-task-launch" onClick={() => {
            const next = guidance.draft + "\n\n" + draft;
            prepareContinuation({...guidance, draft: next}, draft);
            setCaret(next.length);
            input.current?.focus();
          }}>{githubChinese ? "带上补充指令继续" : "Resume with instructions"}</button>
        )}
        {canContinue && (
          <button type="button" className="fq-task-launch" onClick={continueTask}>{tr("Continue task")}</button>
        )}
        <label className="fq-sr-only" htmlFor="fq-agent-request">
          {tr("Message FlagQAI")}
        </label>
        {editable &&
          !agent.isolated &&
          project &&
          onProjectTask &&
          taskProgress?.status !== "running" &&
          taskProgress?.status !== "review" &&
          draft.trim() &&
          !experiment.enabled &&
          !running &&
          !draft.startsWith("/") && (
            <div className="fq-task-options">
              <button
                type="button"
                className="fq-task-launch"
                title="Discover project tests, verify proposed edits and repair failures before review."
                onClick={() => onProjectTask(draft.trim(), true)}
              >
                Fix &amp; test
              </button>
              <button
                className="fq-task-launch"
                title="Use this prompt to propose changes to the saved project. Chat attachments are excluded."
                onClick={() => onProjectTask(draft.trim())}
              >
                Review as project task →
              </button>
            </div>
          )}
        {hasModes(agent.view.controls) && (
          lastPlan && !draft.trim() && !attachments.length ? (
            <button
              className="fq-use-plan"
              title="Switch to Agent and prepare a message for review"
              disabled={
                !ready || running || agent.busy || !!agent.pendingDelivery
              }
              onClick={async () => {
                if (await agent.setChatMode("agent")) {
                  const instruction = githubChinese
                    ? "执行以下确认后的计划并验证修改。以此版本为准。"
                    : "Implement the plan below and verify the changes. This version supersedes the earlier plan.";
                  const next = instruction + "\n\n" + lastPlan;
                  setDraft(value => value.trim() ? value : next.length <= 6000 ? next :
                    (githubChinese ? "执行上面的计划并验证修改，以下修订优先。\n" :
                      "Implement the plan above and verify the changes, with these amendments taking priority.\n"));
                  input.current?.focus();
                }
              }}
            >
              {githubChinese ? "编辑计划 →" : "Edit plan →"}
            </button>
          ) : accessNotice ? (
            <span className="fq-access-notice">{accessNotice}</span>
          ) : null
        )}
        <div className="fq-agent-input">
          <div className="fq-composer-context">
            {showSource && (
              <div className="fq-smart-context">
                <button
                  aria-label="Auto context"
                  aria-pressed={contextOn}
                  disabled={!agent.session?.id}
                  title={githubChinese ? "附上当前选区或文件、路径和相关诊断" :
                    "Include selection or file, path and matching diagnostics for this session"}
                  onClick={() =>
                    setContextSession(contextOn ? undefined : agent.session?.id)
                  }
                >
                  <UIIcon name="file" size={13} />{" "}
                  {contextOn ? (githubChinese ? "已附上" : "Included") : (githubChinese ? "附上" : "Include")}
                </button>
                <button
                  className="fq-context-source"
                  title={"Preview context · " + contextItem.name}
                  onClick={() => setPreview(contextItem)}
                >
                  {contextOn && !includeContext ? "Skipped · " : ""}
                  {contextItem.name}
                  {contextItem.failure ? " · Error" : ""}
                  {contextItem.diagnostics?.length ? " · " + contextItem.diagnostics.length +
                    (githubChinese ? " 个问题" : contextItem.diagnostics.length === 1 ? " issue" : " issues") : ""}
                  {contextItem.truncated ? " · Truncated" : ""}
                </button>
              </div>
            )}
            {allowRelated && (!compactRelated || useRelated) && (
              <div className="fq-project-context" data-active={useRelated || undefined}>
                {!compactRelated && relatedToggle}
                {useRelated && (
                  <small>
                    {sourceIndex.loading
                      ? "Indexing…"
                      : pinned.length >= 4
                        ? "Attachment limit"
                        : related.length +
                          " snippets" +
                          (related[0]?.references?.length
                            ? " · " + related[0].references.length + " links"
                            : "")}
                    {sourceIndex.missing ||
                    project?.truncated ||
                    !!project?.errors?.length
                      ? " · Partial index"
                      : ""}
                  </small>
                )}
                {useRelated && !!excluded.size && (
                  <button onClick={() => setExcluded(new Set())}>
                    Reset exclusions
                  </button>
                )}
                {related[0]?.references?.length && (
                  <details className="fq-project-links">
                    <summary>Related files</summary>
                    {related[0].references.map((ref) => {
                      const doc = sourceIndex.index.docs.find(
                        (d) =>
                          d.projectId === project?.id &&
                          (d.path ?? d.file?.path ?? d.name) === ref.path,
                      );
                      return (
                        <div key={ref.path + ":" + ref.line}>
                          <span>
                            {ref.role} · {ref.path}:{ref.line}
                          </span>
                          {doc && (
                            <button
                              aria-label={
                                "Exclude linked file " +
                                ref.path +
                                " line " +
                                ref.line
                              }
                              onClick={() =>
                                setExcluded(new Set([...excluded, doc.id]))
                              }
                            >
                              ×
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </details>
                )}
                {related.map((item) => (
                  <div key={item.id}>
                    <button
                      title={item.reason + " · Preview matching code"}
                      onClick={() => setPreview(item)}
                    >
                      {item.name} <small>{item.reason}</small>
                    </button>
                    <button
                      aria-label={"Exclude " + item.name}
                      onClick={() => setExcluded(new Set([...excluded, item.id]))}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          {attachments.length > 0 && (
            <div
              className="fq-agent-attachment-chips"
              aria-label="Attached code snapshots"
            >
              {attachments.map((item) => (
                <span className="fq-attachment-chip" key={item.id}>
                  <button
                    title={"Preview attached source · " + item.name}
                    onClick={() => setPreview(item)}
                  >
                    <span aria-hidden="true">&lt;/&gt;</span> {item.name}
                    {item.truncated ? " · Truncated" : ""}
                  </button>
                  <button
                    aria-label={"Remove attachment " + item.name}
                    onClick={() =>
                      setAttachments((previous) =>
                        previous.filter((value) => value.id !== item.id),
                      )
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            id="fq-agent-request"
            readOnly={agent.switchingChat}
            ref={input}
            rows={2}
            value={draft}
            maxLength={6000}
            aria-describedby={
              suggestedPrompt ? "fq-agent-follow-up-hint" : undefined
            }
            data-follow-up={suggestedPrompt ? "true" : undefined}
            aria-autocomplete="list"
            aria-controls={
              referenceOpen
                ? "fq-reference-menu"
                : menuOpen
                  ? COMMAND_MENU_ID
                  : undefined
            }
            aria-activedescendant={
              referenceOpen && matches[referenceIndex]
                ? "fq-reference-option-" + referenceIndex
                : menuOpen && commands[selectedIndex]
                  ? COMMAND_MENU_ID + "-" + commands[selectedIndex].name
                  : undefined
            }
            onFocus={() => setInputFocused(true)}
            onSelect={(event) => setCaret(event.currentTarget.selectionEnd)}
            onBlur={() => setInputFocused(false)}
            onChange={(event) => {
              if (!mention) setScopeFilter("All");
              setDraft(event.target.value);
              setCaret(event.target.selectionEnd);
              setReferenceIndex(0);
              setReferenceDismissed(false);
              setCopied(false);
              setCommandDismissed(false);
              setCommandIndex(0);
            }}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || composing.current) return;
              if (suggestedPrompt && event.key === "Escape") {
                setDismissedFollowUp(followUpKey);
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              if (
                suggestedPrompt &&
                event.key === "ArrowRight" &&
                !event.shiftKey &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey
              ) {
                event.preventDefault();
                setDraft(suggestedPrompt);
                setCaret(suggestedPrompt.length);
                return;
              }
              if (referenceOpen) {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setReferenceDismissed(true);
                  return;
                }
                if (["ArrowDown", "ArrowUp"].includes(event.key)) {
                  event.preventDefault();
                  setReferenceIndex((index) =>
                    matches.length
                      ? (index +
                          (event.key === "ArrowDown"
                            ? 1
                            : matches.length - 1)) %
                        matches.length
                      : 0,
                  );
                  return;
                }
                if (
                  (event.key === "Enter" || event.key === "Tab") &&
                  !event.shiftKey
                ) {
                  event.preventDefault();
                  if (matches[referenceIndex])
                    chooseReference(matches[referenceIndex]);
                  return;
                }
              }
              if (menuOpen) {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setCommandDismissed(true);
                  return;
                }
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  setCommandIndex(
                    commands.length
                      ? (selectedIndex +
                          (event.key === "ArrowDown"
                            ? 1
                            : commands.length - 1)) %
                          commands.length
                      : 0,
                  );
                  return;
                }
                if (
                  (event.key === "Enter" && !event.shiftKey) ||
                  (event.key === "Tab" && !event.shiftKey && commands.length)
                ) {
                  event.preventDefault();
                  const selected = commands[selectedIndex];
                  if (selected) {
                    if (event.key === "Tab") {
                      setDraft("/" + selected.name);
                      setCommandDismissed(true);
                    } else selectCommand(selected);
                  }
                  return;
                }
              }
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                !composing.current
              ) {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={placeholder}
          />
          {suggestedPrompt && (
            <small id="fq-agent-follow-up-hint" className="fq-sr-only">
              Suggested follow-up. Press Right Arrow to insert and edit; Escape
              to dismiss.
            </small>
          )}
          <div
            className="fq-agent-composer-actions"
            role="group"
            aria-label="Message actions"
          >
            <button
              className="fq-attach-reference"
              aria-label="Attach code reference"
              title="Attach code, project files, circuits or experiment results · @"
              onClick={() => {
                const position = input.current?.selectionStart ?? draft.length;
                const prefix =
                  position && !/\s/.test(draft[position - 1]) ? " @" : "@";
                const next =
                  draft.slice(0, position) + prefix + draft.slice(position);
                setDraft(next);
                setScopeFilter("All");
                setCaret(position + prefix.length);
                setReferenceDismissed(false);
                setReferenceIndex(0);
                requestAnimationFrame(() => {
                  input.current?.focus();
                  input.current?.setSelectionRange(
                    position + prefix.length,
                    position + prefix.length,
                  );
                });
              }}
            >
              <UIIcon name="plus" size={17} />
            </button>
            {compactRelated && relatedToggle}
            {editable && !agent.isolated &&
              ["codex", "dsh"].includes(agent.session?.backendId || "") && (
                <button
                  type="button"
                  className="fq-experiment-toggle"
                  aria-label="Circuit experiment"
                  aria-pressed={experiment.enabled}
                  disabled={running || !!resumeKey}
                  title="Run a circuit, Python optimization or research study"
                  onClick={() => experiment.setEnabled(!experiment.enabled)}
                >
                  <TaskIcon name="experiment" />
                </button>
              )}
            <label
              className="fq-fast-agent"
              title="Switch Agent · starts a new chat"
            >
              <span>
                {activeBackend === "dsh"
                  ? "DSH"
                  : activeBackend === "claude"
                    ? "Claude"
                    : activeBackend === "codex"
                      ? "Codex"
                      : (agent.backends.find(b => b.id === activeBackend)?.label || activeBackend)}
              </span>
              <UIIcon name="chevron" size={12} />
              <select
                aria-label="Switch Agent and start a new chat"
                value={agent.session?.backendId ?? ""}
                disabled={
                  !agent.cwd ||
                  agent.busy ||
                  agent.sending ||
                  running ||
                  !!pending ||
                  !!agent.pendingDelivery ||
                  agent.stopping
                }
                onChange={(e) =>
                  void agent.newChat(parallel, e.currentTarget.value)
                }
              >
                {!agent.session && (
                  <option disabled value="">
                    {tr("Choose Agent")}
                  </option>
                )}
                {agent.backends.map((b) => (
                    <option
                      key={b.id}
                      disabled={!b.detection.installed}
                      value={b.id}
                    >
                      {b.id === "dsh" ? "DSH" : b.label || b.id}
                      {b.id !== agent.session?.backendId ? " · " + tr("New chat") : ""}
                    </option>
                  ))}
              </select>
            </label>
            {startChat ? (
              <span className="fq-composer-space" />
            ) : (
              <AgentModelSelect
                key={agent.session?.id}
                agent={agent}
                settingsOpen={!!settingsTab}
                disabled={
                  agent.isolated || agent.busy ||
                  agent.sending ||
                  running ||
                  !!pending ||
                  !!agent.pendingDelivery
                }
              />
            )}
            {agent.session && (
              <button
                className="fq-follow-toggle"
                type="button"
                role="switch"
                aria-checked={bridge.follow}
                aria-label="Follow Agent"
                title={
                  bridge.follow
                    ? "Following Agent navigation · click to stop"
                    : "Follow Agent navigation"
                }
                onClick={() => bridge.setFollow(!bridge.follow)}
              >
                <UIIcon name="follow" size={15} />
              </button>
            )}
            {agent.session ? (
              <AgentContextButton
                buttonRef={contextButton}
                view={agent.view}
                compacting={agent.compacting}
                expanded={details?.connection === false}
                onClick={openOptions}
              />
            ) : (
              <button
                type="button"
                className="fq-chat-options"
                aria-label={tr("Conversation options")}
                aria-haspopup="dialog"
                title={tr("Conversation options")}
                aria-expanded={details?.connection === false}
                onClick={openOptions}
              >
                <UIIcon name="more" size={16} />
              </button>
            )}
            {startChat ? (
              <button
                type="button"
                className="primary fq-chat-start"
                disabled={agent.busy}
                onClick={start}
              >
                {agent.busy ? tr("Connecting…") : configure
                  ? (githubChinese ? "配置模型" : "Set up model")
                  : issue ? tr("Retry") : tr("Start chat")}
              </button>
            ) : running ? (
              <button
                className="fq-agent-send"
                disabled={
                  !ready ||
                  agent.busy ||
                  (agent.sending && !agent.view.working) ||
                  agent.stopping ||
                  agent.view.stop === "stopping"
                }
                onClick={() => {
                  input.current?.focus({ preventScroll: true });
                  if (experiment.studies.locked) {
                    void experiment.studies.control("cancel", experiment.studies.sessionTask?.id);
                  } else if (progress?.busy) experiment.stop();
                  else void agent.stop();
                }}
                aria-label={agent.sending && !agent.view.working ? (githubChinese ? "正在发送" : "Sending") : "Stop Agent"}
                title={
                  agent.stopping || agent.view.stop === "stopping"
                    ? "Waiting for native stop confirmation"
                    : !ready
                      ? "Reconnect to check the task before stopping"
                      : tr("Stop Agent; retain existing code and results")
                }
              >
                <svg
                  viewBox="0 0 20 20"
                  width="14"
                  height="14"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <rect x="4" y="4" width="12" height="12" rx="2" />
                </svg>
              </button>
            ) : (
              <button
                className="fq-agent-send"
                disabled={
                  !canSend || reading || (useRelated && sourceIndex.loading)
                }
                onClick={() => void submit()}
                aria-label="Send message"
                title={
                  localCommand
                    ? "Open Agent settings"
                    : !ready
                      ? "Connect to FlagQAI to send"
                      : editable && !agent.isolated && !bridge.controls
                        ? bridge.error || "Connecting workbench controls…"
                        : pending
                          ? "Answer the pending request first"
                          : tr("Send (Enter)")
                }
              >
                <svg
                  viewBox="0 0 20 20"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M10 16V4m-5 5 5-5 5 5" />
                </svg>
              </button>
            )}
          </div>
        </div>
        {ready && teamAvailable && staleRetry && (
          <span className="fq-turn-warning" role="status">
            {githubChinese ? "请在任务中心重新选择任务。" : "Select the task again in Task center."}
          </span>
        )}
        {ready && !teamAvailable && /^\/team(?:\s|$)/.test(draft) && (
          <span className="fq-turn-warning" role="status">
            {githubChinese ? "请在项目中使用 DSH Agent，并关闭实验模式。" : "Use DSH Agent in a project with experiments off."}
          </span>
        )}
        {ready && bridge.error && <small role="alert">{bridge.error}</small>}
        <div
          className="fq-agent-draft-meta"
          role="group"
          aria-label="Conversation controls"
        >
          {(hasTasks || taskAnchor) && (
            <AgentSubagentDock
              projectUsage={project && <ProjectUsage key={project.id} name={project.name} data={projectUsage} />}
              empty={!hasTasks}
              anchor={taskAnchor && !taskAnchor.isConnected ? taskHeader.current ?? taskAnchor : taskAnchor}
              setAnchor={setTaskAnchor}
              host={taskHost}
              lastActivity={lastActivity}
              waiting={pending > 0}
              stopCurrent={ready && agent.view.working && !agent.stopping && !agent.sending &&
                agent.view.stop !== "stopping" ? () => void agent.stop() : undefined}
              continueCurrent={canContinue ? continueTask : undefined}
              background={backgroundTasks}
              editOverlaps={editOverlaps}
              view={ready ? agent.view : undefined}
              checkpoint={checkpoint}
              retryTeam={prepareRetry}
              currentUsage={ready && agent.view.task ? {
                task: agent.view.task, running: agent.view.working, budget: agent.view.budget,
                usage: agent.view.metrics?.turns.find(item => item.turn === agent.view.task?.turn),
                sessionUsage: agent.view.metrics?.session,
              } : undefined}
              currentChat={ready && project && agent.session ? {
                project: project.id, session: agent.session, message: agent.view.task?.messageId,
                status: agent.changes.turns[0]?.status, live: agent.changes.live,
              } : undefined}
              reviewCurrent={openBackground && ((message, path) => {
                agent.changes.setOpen(message, path);
                onChanges?.();
              })}
              restoreCurrent={openBackground && (message => {
                agent.changes.setOpen(message, undefined, true);
                onChanges?.();
              })}
              openProject={openBackground}
              key={agent.session?.id}
              buttonRef={taskButton}
              todos={todos}
              children={children}
              sessionId={agent.session?.id}
            />
          )}
          {saved && !agent.sending && !copied && (
            <small className="fq-sr-only">Draft saved locally</small>
          )}
          {(copied || agent.sending || !saved) && (
            <small role="status">
              {copied
                ? "Draft copied"
                : agent.sending
                  ? "Sending…"
                  : "Draft kept in this panel"}
            </small>
          )}
        </div>
        {agent.sessionNotice && (
          <small className="fq-agent-compact-notice" role="status">
            {tr(agent.sessionNotice)}
          </small>
        )}
        {details && (
          <AgentPopover
            anchor={details.anchor}
            label={tr(details.connection ? "Agent connection" : "Conversation options")}
            onClose={closeOptions}
          >
            {details.connection || !agent.session ? (
              <>
                <div className="fq-agent-connection-summary">
                  <p role="status">{statusLabel}</p>
                  <button
                    disabled={agent.busy}
                    onClick={() => void agent.connect()}
                  >
                    {ready ? tr("Reconnect Agent") : tr("Connect Agent")}
                  </button>
                </div>
                <div className="fq-agent-connection-workspace" title={agent.cwd}>
                  <UIIcon name="folder" size={14} />
                  <span dir="rtl"><bdi>{agent.cwd || tr("Workspace configuration unavailable")}</bdi></span>
                </div>
              </>
            ) : (
              <>
                {project && <button className="fq-agent-compact"
                  disabled={agent.busy || agent.sending || agent.stopping || !!agent.pendingDelivery || !!progress?.busy}
                  title={githubChinese ? "从最近一次提交创建，未提交更改保留在主目录" : "Start at HEAD and leave uncommitted changes in the main checkout"}
                  onClick={() => { closeOptions(); void agent.newWorktree(); }}>
                  {githubChinese ? "在独立工作区新建会话" : "New chat in Git worktree"}
                </button>}
                <AgentContextUsage
                  key={agent.session?.id}
                  budget={agent.budget}
                  saveBudget={agent.saveBudget}
                  view={agent.view}
                  onCompact={() => {
                    closeOptions();
                    input.current?.focus();
                    void agent.compact();
                  }}
                  onConfigure={() => {
                    closeOptions();
                    setAutoCompactionOpen(true);
                  }}
                  compacting={agent.compacting}
                  disabled={
                    !ready ||
                    agent.busy ||
                    agent.sending ||
                    running ||
                    !!pending ||
                    !!agent.view.context?.compaction
                  }
                />
                {hasModes(agent.view.controls) && (
                  <label className="fq-chat-mode">
                    {tr("Chat mode")}
                    <select
                      value={mode}
                      disabled={
                        !ready ||
                        running ||
                        agent.busy ||
                        !!agent.pendingDelivery ||
                        !!agent.view.context?.compaction
                      }
                      onChange={(event) =>
                        void agent.setChatMode(event.currentTarget.value as ChatMode)
                      }
                    >
                      <option value="ask">Ask · {tr("Read only")}</option>
                      {agent.view.controls?.plan?.available && (
                        <option value="plan">Plan · {tr("Plan only")}</option>
                      )}
                      <option value="agent">
                        Agent · {fullAccess ? tr("Full access") : tr("Workspace edits")}
                      </option>
                    </select>
                  </label>
                )}
              </>
            )}
            {draft.trim() && !details.connection && (
              <div className="fq-draft-actions">
                <button onClick={() => void copy()} aria-label={tr("Copy agent request")}>
                  <UIIcon name="copy" size={14} />
                  {copied ? tr("Copied") + " ✓" : tr("Copy draft")}
                </button>
                <button onClick={() => {
                  setDraft("");
                  closeOptions();
                  input.current?.focus();
                }}>
                  <UIIcon name="trash" size={14} />
                  {tr("Clear draft")}
                </button>
              </div>
            )}
          </AgentPopover>
        )}
      </div>
    </section>
  );
}
