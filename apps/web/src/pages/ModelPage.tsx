import { RunConfiguration } from "../components/RunConfiguration";
import type { useComputeBackend } from "../hooks/useComputeBackend";
import { useLocale } from "../components/Locale";
import { repairGoal } from "../state/repair-loop";
import { usePythonTools } from "../hooks/usePythonTools";
import {
  WorkspaceSearch,
  type SearchRequest,
  type SearchDoc,
} from "../components/WorkspaceSearch";
import { analyze, wordAt } from "../state/source-tools";
import { nextEdits, completionContext } from "../state/next-edit";
import { nextWord, suggestCode } from "../state/ai-tab";
import { harnessClient, workspaceAgentConfig } from "../api/harness";
import { Checkpoints } from "../components/Checkpoints";
import { editFiles } from "../state/edit-batch";
import { EditorSettings } from "../components/EditorOptions";
import {
  readOptions,
  fonts,
  optionsKey,
  suggestions,
} from "../state/editor-assist";
import { modelFilename } from "../state/model-filename";
import { InlineEdit, type EditTarget } from "../components/InlineEdit";
import type { AgentConversation } from "../hooks/useAgentConversation";
import { pythonAPI } from "../api/python-runs";
import { MonacoSource, type EditorHandle } from "../components/MonacoSource";
import { Terminal } from "../components/Terminal";
import { pythonFailure } from "../state/python-failure";
type BottomPanel = "Output" | "Terminal" | "Problems";
import { ToolbarMenu } from "../components/ToolbarMenu";
import type { NotebookContext } from "../state/notebook-context";
import { NotebookWorkspace } from "../components/NotebookWorkspace";
import {
  CompilationResults,
  EditorResultsTabs,
} from "../components/CompilationResults";
import { NotebookPicker } from "../components/NotebookPicker";
import { notebookExamples } from "../state/notebooks";
import {
  detectedPythonStyle,
  pythonStyleLabels,
  pythonStyleOverride,
  validPythonStyle,
} from "../state/python-style";
import { reviewActionValid, type ReviewAction } from "../state/agent-review";
import { workspaceReducer } from "../state/reducer";
import { LivePythonPreview } from "../components/LivePythonPreview";
import type { AgentCodePreview } from "../state/agent-code-preview";
import { UIIcon } from "../components/UIIcon";
import { EditorFind } from "../components/EditorFind";
import { markCodeMatch, type CodeMatch } from "../state/editor-find";
import { CloseButton } from "../components/CloseButton";
import { useEditorPosition } from "../hooks/useEditorPosition";
import { workspaceShortcut } from "../state/workspace-continuity";
import { projectDirty } from "../state/project-workspace";
import { ProjectTabs } from "../components/ProjectTabs";
import type { ProjectWorkspace } from "../hooks/useProjectWorkspace";
import { pythonExample } from "../state/python-workspace";
import { indentSelection, isIndentShortcut } from "../state/editor-indent";
import {
  toggleLineComments,
  isCommentShortcut,
} from "../state/editor-comments";
import { changedLines } from "../state/code-diff";
import { PythonConsole } from "../components/PythonConsole";
import type { PythonWorkspace } from "../hooks/usePythonWorkspace";
import { codeTokens, codeTokenLines } from "../state/code-tokens";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { lintOpenQASM } from "../../../../packages/quantum-workspace/domain/model-lint.mjs";
import { EditorSyncBar } from "../components/EditorSyncBar";
import type { EditorSync } from "../hooks/useEditorSync";
import { Separator } from "../components/Separator";
import { useStackedPanels } from "../hooks/useStackedPanels";
import { usePanelSize } from "../hooks/usePanelSize";
import type {
  WorkspaceAction,
  WorkspaceState,
  Diagnostic,
} from "../contracts/quantum-workspace";
import { download } from "../state/exports";
import type { PythonRun } from "../api/python-runs";

import type { PlatformBridge } from "../hooks/usePlatformBridge";
import type { ResearchTurn } from "../state/research-record";
export function ModelPage({
  backend,
  runCircuit,
  sourceIndex,
  agent,
  focus,
  setFocus,
  monaco,
  setMonaco,
  bottom,
  panelCollapsed,
  collapsePanel,
  setBottom,
  codePreview,
  notebookEditor,
  onEnvironment,
  onNotebookEditorChange,
  onNotebookContextChange,
  state,
  dispatch,
  compile,
  editorSync,
  python,
  projectWorkspace,
  onOpenProject,
  onFindFile,
  onAttachSelection,
  onSelection,
  onReferenceDocument,
  onRepairPython,
  onRepairProject,
  backendLabel = "Configured CPU backend",
  research,
  compilingSource,
}: {
  backend: ReturnType<typeof useComputeBackend>;
  runCircuit: (prepare?: () => Promise<void>) => void;
  sourceIndex: import("../hooks/useProjectIndex").SourceIndex;
  agent: AgentConversation;
  focus: boolean;
  setFocus: (v: boolean) => void;
  monaco: boolean;
  setMonaco: (v: boolean) => void;
  bottom: BottomPanel;
  panelCollapsed: boolean;
  collapsePanel: (value: boolean) => void;
  setBottom: (v: BottomPanel) => void;
  notebookEditor: { active: boolean; id?: string };
  onNotebookContextChange: (value: NotebookContext) => void;
  onEnvironment: () => void;
  onNotebookEditorChange: (value: { active: boolean; id?: string }) => void;
  projectWorkspace: ProjectWorkspace;
  onOpenProject: () => void;
  onFindFile: () => void;
  editorSync: EditorSync;
  python: PythonWorkspace;
  backendLabel?: string;
  research?: { turns: ResearchTurn[]; bridge: PlatformBridge };
  onRepairProject: (goal: string, entry: string) => void;

  compilingSource: string | null;
  onRepairPython: (run: PythonRun) => Promise<void>;
  onReferenceDocument: () => void;
  onSelection: (range?: { start: number; end: number }) => void;
  onAttachSelection: (
    source: string,
    startLine: number,
    endLine: number,
  ) => void;
  state: WorkspaceState;
  codePreview?: AgentCodePreview;
  dispatch: React.Dispatch<WorkspaceAction>;
  compile: (source?: string, name?: string) => Promise<void>;
}) {
  const { t: tr, chinese } = useLocale();
  const notebookId =
    (/^import:[a-f0-9]{32}$/.test(notebookEditor.id || "")
      ? notebookEditor.id
      : undefined) ||
    notebookExamples.find((item) => item.id === notebookEditor.id)?.id ||
    notebookExamples.find(
      (item) => item.path === "community/basic_examples/superposition",
    )!.id;
  const [reviewRequest, setReviewRequest] = useState<{
    id: string;
    sequence: number;
  }>();
  const [options, setOptions] = useState(readOptions);
  const [pointsOpen, setPointsOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [hint, setHint] = useState<{
    source: string;
    end: number;
    index: number;
    x: number;
    y: number;
    above: boolean;
    match: NonNullable<ReturnType<typeof suggestions>>;
  }>();
  const advanced = useRef<EditorHandle | null>(null);
  const [editorError, setEditorError] = useState(false);
  const [terminalLoaded, setTerminalLoaded] = useState(false);
  useEffect(() => {
    if (bottom === "Terminal") setTerminalLoaded(true);
  }, [bottom]);
  useLayoutEffect(() => {
    setSelection({ start: 0, end: 0 });
    setHint(undefined);
    setFindRequest(null);
    setFindMatch(null);
  }, [monaco, state.language, state.activeProjectTab, state.name]);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [findRequest, setFindRequest] = useState<{
    sequence: number;
    seed: string;
    anchor: number;
  } | null>(null);
  const [findMatch, setFindMatch] = useState<
    (CodeMatch & { source: string }) | null
  >(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [target, setTarget] = useState<EditTarget | null>(null);
  const identity = JSON.stringify([
    state.editorLink?.id,
    state.activeProjectTab,
    state.activeLibraryTab,
    state.project?.id,
    state.language,
    state.name,
  ]);
  useEffect(() => {
    onSelection(
      !codePreview && !notebookEditor.active && selection.end > selection.start
        ? selection
        : undefined,
    );
  }, [selection, codePreview, notebookEditor.active, onSelection]);
  useEffect(() => () => onSelection(undefined), [onSelection]);
  useLayoutEffect(() => {
    const field = editor.current;
    if (!field || state.activeProjectTab || state.editorLink) return;
    field.setSelectionRange(0, 0);
    field.scrollTo(0, 0);
    setScroll({ top: 0, left: 0 });
  }, [
    state.name,
    state.language,
    state.activeProjectTab,
    state.editorLink?.id,
  ]);
  const startEdit = (start = selection.start, end = selection.end) => {
    if (codePreview || notebookEditor.active || target || !state.source.trim())
      return;
    if (start >= end) {
      start = 0;
      end = state.source.length;
    }
    setContextMenu(null);
    setFindRequest(null);
    setFindMatch(null);
    setHint(undefined);
    setTarget({
      identity,
      source: state.source,
      start,
      end,
      language: state.language === "python" ? "python" : "qasm",
    });
  };
  const sendSelection = () => {
    if (selection.end <= selection.start) return;
    onAttachSelection(
      state.source.slice(selection.start, selection.end),
      state.source.slice(0, selection.start).split("\n").length,
      state.source.slice(0, selection.end).replace(/\n$/, "").split("\n")
        .length,
    );
    setContextMenu(null);
  };
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [contextMenu]);
  const stacked = useStackedPanels();
  const runOpen = state.page === "execution";
  const [runWidth, resizeRun] = usePanelSize("execution", 320, 288, 480);
  const setRunOpen = (open: boolean) => {
    if (open) setConfiguration(false);
    dispatch({ type: "navigate", page: open ? "execution" : "model" });
  };
  const editor = useRef<HTMLTextAreaElement>(null),
    highlight = useRef<HTMLPreElement>(null),
    [scroll, setScroll] = useState({ top: 0, left: 0 }),
    [configuration, setConfiguration] = useState(() => {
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
  const [errorsHeight, setErrorsHeight] = usePanelSize("errors", 180, 80, 500),
    [compilationHeight, setCompilationHeight] = usePanelSize(
      "compilation-results",
      260,
      120,
      500,
    ),
    [settingsWidth, setSettingsWidth] = usePanelSize("settings", 300, 230, 500),
    [constraintsHeight, setConstraintsHeight] = usePanelSize(
      "constraints",
      195,
      110,
      500,
    );
  const [compactOutput, setCompactOutput] = useState(() => {
    try {
      return localStorage.getItem("fq-python-output-compact-v1") === "on";
    } catch {
      return false;
    }
  });
  const changeOutputMode = (compact: boolean) => {
    setCompactOutput(compact);
    try {
      localStorage.setItem(
        "fq-python-output-compact-v1",
        compact ? "on" : "off",
      );
    } catch {
      /* Keep the current tab usable without storage. */
    }
  };
  const researchOpen = !!research?.bridge.experiment.studies.open;
  const folded = panelCollapsed && !researchOpen;
  const resultPanel = state.modelPanel || "output";
  const chooseResultPanel = (panel: "output" | "compilation") =>
    dispatch({ type: "model-panel", panel });
  const resultTabs = (
    <EditorResultsTabs
      value={bottom === "Output" && !folded && !researchOpen ? resultPanel : undefined}
      onChange={(panel) => {
        research?.bridge.experiment.studies.setOpen(false);
        setBottom("Output");
        chooseResultPanel(panel);
      }}
      outputLabel={tr(state.language === "python" ? "Output" : "Diagnostics")}
    />
  );
  const compilation = (
    <CompilationResults
      key={`${state.language}:${state.name}:${state.pythonRunId || "source"}`}
      state={state}
      dispatch={dispatch}
      run={python.run}
      compilingSource={compilingSource}
      onOutput={() => chooseResultPanel("output")}
    />
  );
  const resizingCompilation = bottom === "Output" && resultPanel === "compilation";
  const outputHeight =
    resizingCompilation
      ? compilationHeight
      : state.language === "python" && compactOutput && bottom === "Output"
        ? 112
        : errorsHeight;
  const capturePosition = useEditorPosition(
    state.activeLibraryTab ||
      state.editorLink?.id ||
      `${state.project?.id || "models"}:${state.language}:${state.name}`,
    editor,
    (view) => {
      setScroll({ top: view.top, left: view.left });
      setSelection({ start: view.start, end: view.end });
    },
  );
  const pendingEditView = useRef<{
    source: string;
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
    top: number;
    left: number;
  } | null>(null);
  useLayoutEffect(() => {
    const view = pendingEditView.current;
    pendingEditView.current = null;
    const textarea = editor.current;
    if (
      !view ||
      !textarea ||
      document.activeElement !== textarea ||
      textarea.value !== view.source
    )
      return;
    // Restore before another key event can observe React's end-of-value caret.
    textarea.setSelectionRange(view.start, view.end, view.direction);
    textarea.scrollTop = view.top;
    textarea.scrollLeft = view.left;
    capturePosition(textarea);
    setSelection({ start: view.start, end: view.end });
    setScroll({ top: textarea.scrollTop, left: textarea.scrollLeft });
  }, [state.source]);
  const isPython = state.language === "python";
  const detectedStyle = useMemo(
    () => (isPython ? detectedPythonStyle(state.source) : undefined),
    [isPython, state.source],
  );
  const needsProjectSave =
    !!state.editorLink?.project &&
    state.projectTabs?.some(
      (tab) =>
        tab.project.id === state.editorLink?.project?.id && projectDirty(tab),
    );
  const analysis = useMemo(
    () => analyze(state.source, isPython),
    [state.source, isPython],
  );
  const tools = usePythonTools(
    isPython && !codePreview && !notebookEditor.active && !target,
    state.source,
    identity,
    (after) => {
      const file = editFiles(state)[0];
      dispatch({
        type: "replace-drafts",
        changes: [{ id: file.id, source: file.source, after }],
      });
    },
  );
  const diagnostics = useMemo(
    () =>
      isPython
        ? [
            ...analysis.issues,
            ...(tools.issues ?? []).filter(
              (d) => !analysis.issues.some((a) => a.start === d.start),
            ),
          ]
        : (lintOpenQASM(state.source) as Diagnostic[]),
    [state.source, isPython, tools.issues],
  );
  const [syntax, setSyntax] = useState<{
    source: string;
    issue?: Diagnostic;
    error?: string;
  }>();
  const checkSyntax =
    isPython && !notebookEditor.active && !codePreview && !!state.source;
  useEffect(() => {
    if (!checkSyntax) return;
    const controller = new AbortController();
    const source = state.source;
    const timer = setTimeout(
      () =>
        pythonAPI
          .check(source, controller.signal)
          .then(({ diagnostic: d }) => {
            if (controller.signal.aborted) return;
            if (!d) {
              setSyntax({ source });
              return;
            }
            const rows = source.split("\n");
            const start =
              rows
                .slice(0, d.line - 1)
                .reduce((n, row) => n + row.length + 1, 0) +
              Array.from(rows[d.line - 1] || "")
                .slice(0, Math.max(0, d.column - 1))
                .join("").length;
            setSyntax({
              source,
              issue: { ...d, start, length: 1, severity: "error" },
            });
          })
          .catch((e) => {
            if (!controller.signal.aborted)
              setSyntax({ source, error: String(e) });
          }),
      450,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [state.source, checkSyntax]);
  const issues = useMemo(() => {
    if (isPython && syntax?.source === state.source && syntax.issue)
      return [
        syntax.issue,
        ...diagnostics.filter((d) => d.line !== syntax.issue!.line),
      ];
    const run = python.run;
    const failure =
      isPython && run?.source === state.source ? pythonFailure(run) : null;
    if (!failure) return diagnostics;
    const line = failure.line ?? 1;
    const rows = state.source.split("\n");
    return [
      {
        message: failure.summary,
        line,
        column: 1,
        start: rows.slice(0, line - 1).reduce((n, t) => n + t.length + 1, 0),
        length: rows[line - 1]?.length || 1,
        severity: "error" as const,
      },
    ];
  }, [isPython, python.run, state.source, diagnostics, syntax]);
  const issueLines = new Map<number, Diagnostic>();
  for (const d of issues)
    if (!issueLines.has(d.line) || d.severity === "error")
      issueLines.set(d.line, d);
  const fixIssue = (d: Diagnostic) => {
    if (target || codePreview || notebookEditor.active) return;
    locate(d.start, 0, false);
    setFindRequest(null);
    setFindMatch(null);
    const first = Math.max(0, d.line - 4);
    let start = lines.slice(0, first).reduce((n, t) => n + t.length + 1, 0);
    let end = start + lines.slice(first, d.line + 3).join("\n").length;
    if (end - start > 16000) {
      start = Math.max(0, d.start - 8000);
      end = Math.min(state.source.length, start + 16000);
    }
    setTarget({
      identity,
      source: state.source,
      start,
      end,
      language: isPython ? "python" : "qasm",
      instruction:
        "Fix the error at line " +
        d.line +
        " (column " +
        d.column +
        "): " +
        d.message.slice(0, 3000) +
        ". Preserve all other behavior.",
    });
  };
  const errors = diagnostics.filter((d) => d.severity === "error"),
    lines = state.source.split("\n");
  const highlightedLines = useMemo(
    () =>
      codeTokenLines(codeTokens(state.source, isPython ? "python" : "qasm")),
    [state.source, isPython],
  );
  const lineStarts = useMemo(() => {
    let offset = 0;
    return state.source.split("\n").map((line) => {
      const start = offset;
      offset += line.length + 1;
      return start;
    });
  }, [state.source]);
  const cursorLine = useMemo(() => {
    let low = 0,
      high = lineStarts.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (lineStarts[mid] <= selection.end) low = mid;
      else high = mid;
    }
    return low;
  }, [lineStarts, selection.end]);
  useEffect(() => {
    if (focus || notebookEditor.active) return;
    function toggle(e: KeyboardEvent) {
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.shiftKey ||
        e.altKey ||
        e.key.toLowerCase() !== "j" ||
        e.isComposing ||
        document.querySelector("dialog[open],.fq-app.ssh-active,.fq-task-editor")
      )
        return;
      e.preventDefault();
      if (e.repeat) return;
      research?.bridge.experiment.studies.setOpen(false);
      collapsePanel(!folded);
    }
    window.addEventListener("keydown", toggle, true);
    return () => window.removeEventListener("keydown", toggle, true);
  }, [focus, notebookEditor.active, folded, research, collapsePanel]);
  const loadingRun =
    !!python.selectedRunId &&
    python.run?.id !== python.selectedRunId &&
    !python.error;
  const canRun = isPython
    ? !projectWorkspace.busy &&
      !python.submitting &&
      !loadingRun &&
      !["queued", "running"].includes(python.run?.status || "")
    : errors.length === 0 && !state.busy;
  const runCurrent = () => {
    if (!canRun || codePreview) return;
    setBottom("Output");
    research?.bridge.experiment.studies.setOpen(false);
    if (isPython) void python.start(!!needsProjectSave);
    else compile();
  };
  const remoteError =
    state.error?.source === state.source ? state.error.message : null;
  const compiled = state.programs.find((p) => p.source === state.source);
  const agentLines = useMemo(() => {
    const latest = state.checkpoints?.[0];
    if (latest?.label === "AI edit") {
      const id = editFiles(state)[0].id;
      const file = latest.files.find(
        (f) => f.id === id && f.after === state.source,
      );
      if (file) return changedLines(file.source, file.after);
    }
    const change = state.editorLink?.change;
    return change &&
      state.source === change.after &&
      ["pending", "accepted"].includes(change.outcome)
      ? changedLines(change.before, change.after)
      : { added: new Set<number>(), removedAt: new Set<number>() };
  }, [state.source, state.editorLink?.change, state.checkpoints, identity]);
  const changeLines = useMemo(
    () =>
      Array.from(new Set([...agentLines.added, ...agentLines.removedAt])).sort(
        (a, b) => a - b,
      ),
    [agentLines],
  );
  const changeStarts = useMemo(
    () =>
      changeLines.filter((line, i) => !i || changeLines[i - 1] + 1 !== line),
    [changeLines],
  );
  const suggest = (field: HTMLTextAreaElement) => {
    const end = field.selectionEnd,
      source = field.value;
    const before = source.slice(0, end);
    const match = suggestions(before, isPython ? "python" : "qasm");
    if (!match || field.selectionStart !== end) return setHint(undefined);
    const css = getComputedStyle(field),
      lh = parseFloat(css.lineHeight);
    const line = before.split("\n");
    const top =
      parseFloat(css.paddingTop) + (line.length - 1) * lh - field.scrollTop;
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = css.fontSize + " " + css.fontFamily;
    const left =
      parseFloat(css.paddingLeft) +
      context.measureText(
        line.at(-1)!.replaceAll("\t", " ".repeat(options.indent)),
      ).width -
      field.scrollLeft;
    const above = top > field.clientHeight / 2;
    setHint({
      match,
      source,
      end,
      index: 0,
      x: Math.max(2, Math.min(field.clientWidth - 352, left)),
      y: above ? field.clientHeight - top : top + lh,
      above,
    });
  };
  const [search, setSearch] = useState<SearchRequest>();
  const [destination, setDestination] = useState<{
    doc: SearchDoc;
    start: number;
    length: number;
  }>();
  const [ghost, setGhost] = useState<{
    source: string;
    offset: number;
    text: string;
    line: number;
  }>();
  const [tabStatus, setTabStatus] = useState("");
  const pendingTab = useRef<AbortController | null>(null);
  function cancelTab() {
    pendingTab.current?.abort();
    pendingTab.current = null;
    setGhost(undefined);
    setTabStatus("");
  }
  useEffect(() => {
    cancelTab();
    return () => pendingTab.current?.abort();
  }, [identity, options, monaco, target, codePreview, search]);
  const [nextIndex, setNextIndex] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const [calls, setCalls] = useState<ReturnType<typeof nextEdits>>([]);
  useEffect(() => {
    const project = state.project?.id;
    if (
      !project ||
      !isPython ||
      !state.activeProjectTab ||
      sourceIndex.loading
    ) {
      setCalls([]);
      return;
    }
    const timer = setTimeout(
      () =>
        setCalls(
          nextEdits(sourceIndex.index.docs, state.projectTabs ?? [], project),
        ),
      320,
    );
    return () => clearTimeout(timer);
  }, [
    sourceIndex.index,
    sourceIndex.loading,
    state.project?.id,
    state.activeProjectTab,
    state.projectTabs,
    isPython,
  ]);
  const candidate = calls[nextIndex % calls.length];
  const currentCall =
    candidate &&
    !sourceIndex.loading &&
    [candidate.doc, candidate.origin].every(
      (doc) =>
        doc.projectId === state.project?.id &&
        sourceIndex.index.docs.some(
          (d) => d.id === doc.id && d.source === doc.source,
        ) &&
        (state.activeProjectTab !== doc.id || state.source === doc.source) &&
        !state.projectTabs?.some(
          (t) => t.id === doc.id && !!t.editorLink.incoming,
        ),
    )
      ? candidate
      : undefined;
  const callKey = JSON.stringify(
    calls.map((c) => [c.doc.id, c.signature, c.start, c.replacement]),
  );
  const askTab = async (
    source: string,
    offset: number,
    signal: AbortSignal,
  ) => {
    const cwd = agent.cwd || (await workspaceAgentConfig(signal)).cwd;
    return suggestCode(
      harnessClient,
      options,
      cwd,
      source,
      offset,
      state.language || "qasm",
      signal,
      options.projectContext
        ? completionContext(
            sourceIndex.index,
            sourceIndex.activeId,
            state.project?.id,
            source.slice(0, offset),
          )
        : undefined,
    );
  };
  function queueTab(field: HTMLTextAreaElement) {
    cancelTab();
    const offset = field.selectionEnd,
      source = field.value;
    if (
      !options.aiBackend ||
      target ||
      codePreview ||
      offset !== field.selectionStart ||
      (offset !== source.length && source[offset] !== "\n") ||
      suggestions(source.slice(0, offset), isPython ? "python" : "qasm")
    )
      return;
    const c = new AbortController();
    pendingTab.current = c;
    const valid = () =>
      !c.signal.aborted &&
      field === editor.current &&
      document.activeElement === field &&
      field.value === source &&
      field.selectionStart === offset &&
      field.selectionEnd === offset;
    const timer = setTimeout(async () => {
      if (!valid()) return;
      setTabStatus("AI Tab…");
      try {
        const text = await askTab(source, offset, c.signal);
        if (valid() && text)
          setGhost({
            source,
            offset,
            text,
            line: source.slice(0, offset).split("\n").length,
          });
        if (!c.signal.aborted) setTabStatus("");
      } catch {
        if (!c.signal.aborted) setTabStatus("AI Tab unavailable");
      }
    }, 900);
    c.signal.addEventListener("abort", () => clearTimeout(timer), {
      once: true,
    });
  }
  const showHint = hint?.source === state.source ? hint : undefined;
  const complete = (i: number) => {
    const field = editor.current;
    if (!showHint || !field || field.selectionEnd !== showHint.end)
      return setHint(undefined);
    const { match, end, source } = showHint;
    const item = match.items[i],
      text = source[end] === "(" ? item.name : item.text;
    const next = source.slice(0, match.start) + text + source.slice(end);
    const arg = /\d+|\bcircuit\b/.exec(text);
    const start = match.start + (arg?.index ?? text.length);
    pendingEditView.current = {
      source: next,
      start,
      end: start + (arg?.[0].length ?? 0),
      direction: "none",
      top: field.scrollTop,
      left: field.scrollLeft,
    };
    setHint(undefined);
    dispatch({ type: "edit", source: next });
  };
  const openFind = () => {
    if (advanced.current) return advanced.current.find();
    const e = editor.current;
    const selected = e
      ? state.source.slice(e.selectionStart, e.selectionEnd)
      : "";
    setFindRequest((previous) => ({
      sequence: (previous?.sequence || 0) + 1,
      seed: selected.length <= 256 && !selected.includes("\n") ? selected : "",
      anchor: e?.selectionStart || 0,
    }));
  };
  const locate = (start: number, length: number, focusEditor = true) => {
    if (advanced.current) return advanced.current.locate(start, length);
    const e = editor.current;
    if (!e) return;
    start = Math.max(0, Math.min(state.source.length, start));
    const end = Math.min(state.source.length, start + Math.max(0, length));
    const before = state.source.slice(0, start);
    const line = before.split("\n").length;
    const column = start - (before.lastIndexOf("\n") + 1);
    const target = highlight.current?.querySelector<HTMLElement>(
      `[data-editor-line="${line}"]`,
    );
    const style = getComputedStyle(e);
    const lineHeight = parseFloat(style.lineHeight) || 22;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    let top = paddingTop + (line - 1) * lineHeight;
    let left = paddingLeft;
    if (target) {
      // Measure the rendered glyph at the source column, including tabs and Unicode.
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      let offset = column;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (offset <= (node.textContent?.length || 0)) {
          const range = document.createRange();
          range.setStart(node, offset);
          range.setEnd(
            node,
            Math.min(offset + 1, node.textContent?.length || 0),
          );
          const bounds = range.getBoundingClientRect();
          const viewport = e.getBoundingClientRect();
          if (bounds.height) {
            top = bounds.top - viewport.top + e.scrollTop;
            left = bounds.left - viewport.left + e.scrollLeft;
          }
          break;
        }
        offset -= node.textContent?.length || 0;
      }
    }
    if (focusEditor) e.focus({ preventScroll: true });
    e.setSelectionRange(start, end);
    e.scrollTop = Math.max(0, top - e.clientHeight / 2 + lineHeight / 2);
    e.scrollLeft = Math.max(0, left - paddingLeft - 32);
    capturePosition(e);
    setSelection({ start, end });
    setScroll({ top: e.scrollTop, left: e.scrollLeft });
  };
  function openSearch(mode: SearchRequest["mode"], rename = false) {
    if (target || codePreview || notebookEditor.active) return;
    const field = editor.current;
    const start = field?.selectionStart ?? selection.start,
      end = field?.selectionEnd ?? selection.end;
    const query =
      mode === "Text"
        ? state.source.slice(start, end).split("\n")[0].slice(0, 200)
        : wordAt(state.source, start);
    setContextMenu(null);
    setHint(undefined);
    setFindRequest(null);
    setSearch({
      query,
      mode,
      rename,
      direct: mode === "Definitions" && !!query,
    });
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        document.querySelector("dialog[open],.fq-app.ssh-active") ||
        target ||
        codePreview ||
        notebookEditor.active
      )
        return;
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "f"
      ) {
        e.preventDefault();
        e.stopPropagation();
        openSearch("Text");
        return;
      }
      if (
        !(e.target instanceof Element) ||
        !e.target.closest(".fq-editor,.fq-monaco")
      )
        return;
      if (e.key === "F12" || e.key === "F2") {
        e.preventDefault();
        e.stopPropagation();
        openSearch(
          e.shiftKey || e.key === "F2" ? "References" : "Definitions",
          e.key === "F2",
        );
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  });
  function jump(doc: SearchDoc, start: number, length: number) {
    if (doc.id !== editFiles(state)[0].id) {
      if (doc.file && state.project)
        dispatch({
          type: "project-open-file",
          project: state.project,
          file: doc.file,
        });
      else dispatch({ type: "project-tab", id: doc.id });
    }
    setSearch(undefined);
    setDestination({ doc, start, length });
  }
  useEffect(() => {
    if (!destination) return;
    const { doc, start, length } = destination;
    let timer = 0,
      attempt = 0;
    function reveal() {
      if (monaco && !advanced.current && attempt++ < 150) {
        timer = requestAnimationFrame(reveal);
        return;
      }
      if (editFiles(state)[0].id === doc.id && state.source === doc.source)
        locate(start, length);
      setDestination(undefined);
    }
    timer = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(timer);
  }, [destination, identity, monaco, state.source]);
  const visibleCall =
    currentCall &&
    dismissed !== callKey &&
    !target &&
    !codePreview &&
    !notebookEditor.active &&
    !search &&
    !findRequest;
  const atCall =
    currentCall &&
    state.activeProjectTab === currentCall.doc.id &&
    selection.start === currentCall.start &&
    selection.end === currentCall.start + currentCall.length;
  const acceptCall = () => {
    if (!currentCall || !visibleCall) return;
    const { doc, start, length, replacement } = currentCall;
    cancelTab();
    if (!atCall || replacement === undefined) return jump(doc, start, length);
    const source =
      doc.source.slice(0, start) +
      replacement +
      doc.source.slice(start + length);
    dispatch({ type: "edit", source });
    setDestination({
      doc: { ...doc, source },
      start: start + replacement.length,
      length: 0,
    });
    setCalls([]);
    setNextIndex(0);
  };
  useEffect(() => {
    if (!visibleCall || !currentCall) return;
    const handler = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        !(e.target instanceof HTMLElement) ||
        !(e.target === editor.current || e.target.closest(".fq-monaco")) ||
        showHint ||
        ghost ||
        contextMenu ||
        document.querySelector(
          "dialog[open],.fq-app.ssh-active,.fq-monaco .suggest-widget.visible,.fq-monaco .ghost-text-decoration",
        )
      )
        return;
      if (e.key === "Escape") {
        setDismissed(callKey);
        return;
      }
      if (
        e.key !== "Tab" ||
        currentCall.replacement === undefined ||
        destination
      )
        return;
      const start = editor.current?.selectionStart ?? selection.start;
      const end = editor.current?.selectionEnd ?? selection.end;
      if (
        atCall
          ? start !== currentCall.start || end !== start + currentCall.length
          : state.activeProjectTab !== currentCall.origin.id ||
            start !== end ||
            !state.source.slice(0, start).split("\n").at(-1)?.trim() ||
            state.source.slice(start).split("\n")[0].trim()
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) acceptCall();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  });
  const [changeIndex, setChangeIndex] = useState(0);
  const showChange = (i: number) => {
    if (!changeStarts.length) return;
    const next = (i + changeStarts.length) % changeStarts.length;
    setChangeIndex(next);
    locate(lineStarts[changeStarts[next] - 1] ?? 0, 0, false);
  };
  useLayoutEffect(() => {
    if (
      !changeStarts.length ||
      target ||
      codePreview ||
      notebookEditor.active ||
      monaco
    )
      return;
    showChange(0);
  }, [changeStarts, target, codePreview, notebookEditor.active, monaco]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") setFocus(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  return (
    <div
      data-run-panel={runOpen || undefined}
      className={"fq-model-workspace " + (focus ? "focused" : "")}
      style={{
        gridTemplateColumns:
          runOpen ? `minmax(0,1fr) 6px ${runWidth}px` : configuration && !focus && !notebookEditor.active
            ? `minmax(0,1fr) 6px ${settingsWidth}px`
            : "minmax(0,1fr)",
      }}
    >
      <section
        className="fq-model-center"
        data-notebook={notebookEditor.active}
      >
        <div
          className={
            notebookEditor.active
              ? "fq-pane-title"
              : "fq-toolbar fq-model-toolbar fq-source-bar"
          }
        >
          <span className="fq-editor-mode-label">
            {notebookEditor.active ? "NOTEBOOK" : tr("MODEL EDITOR")}
          </span>
          <div
            className="fq-language-tabs"
            role="group"
            aria-label={tr("Source language")}
          >
            <button
              disabled={!!state.activeProjectTab && !isPython}
              aria-pressed={!notebookEditor.active && isPython}
              onClick={() => {
                onNotebookEditorChange({ ...notebookEditor, active: false });
                if (runOpen && !isPython && !state.execution && backend.targetPreview === "simulator") setRunOpen(false);
                dispatch({ type: "language", language: "python" });
              }}
            >
              Python
            </button>{" "}
            <button
              disabled={!!state.activeProjectTab && isPython}
              aria-pressed={!notebookEditor.active && !isPython}
              onClick={() => {
                onNotebookEditorChange({ ...notebookEditor, active: false });
                dispatch({ type: "language", language: "qasm" });
              }}
            >
              OpenQASM
            </button>
            <button
              aria-pressed={notebookEditor.active}
              onClick={() => {
                if (runOpen) setRunOpen(false);
                onNotebookEditorChange({ active: true, id: notebookId });
              }}
            >
              {tr("Notebook")}
            </button>
          </div>
          {notebookEditor.active && (
            <NotebookPicker
              value={notebookId}
              onChange={(id) => onNotebookEditorChange({ active: true, id })}
            />
          )}
          {!notebookEditor.active && (
            <div
              className="fq-model-commands"
              role="toolbar"
              inert={!!codePreview}
              aria-label="Model commands"
            >
              <div className="fq-model-command-group">
                <button
                  className="fq-control-icon"
                  aria-label={tr("Undo")}
                  title="Undo last edit"
                  onClick={() => dispatch({ type: "undo" })}
                  disabled={!state.undo.length}
                >
                  <UIIcon name="undo" size={14} />
                </button>
                <button
                  disabled={projectWorkspace.busy || python.submitting}
                  title="Save current file (⌘S / Ctrl+S)"
                  onClick={() => void projectWorkspace.save()}
                >
                  <UIIcon name="save" size={14} /> {tr("Save")}
                </button>
                {state.project && needsProjectSave && (
                  <button
                    disabled={projectWorkspace.busy || python.submitting}
                    onClick={() => void projectWorkspace.saveAll()}
                  >
                    {tr("Save all")}
                  </button>
                )}
                <button
                  className="fq-control-icon"
                  title={tr("Download model")}
                  aria-label={tr("Download model")}
                  onClick={() =>
                    download(
                      modelFilename(state.name, state.language),
                      state.source,
                    )
                  }
                >
                  <UIIcon name="download" />
                </button>
              </div>
              <div className="fq-model-command-group">
                <button
                  className="fq-model-reference"
                  aria-label={tr("Reference in chat ↗")}
                  title="Reference in chat · Attach a snapshot to your next message without sending it"
                  onClick={onReferenceDocument}
                >
                  <UIIcon name="arrow" size={14} />
                  <span className="fq-model-command-label">{tr("Reference")}</span>
                </button>
                <button
                  aria-label={tr("Configuration")}
                  title={
                    isPython ? tr("Python environment") : tr("Synthesis configuration")
                  }
                  aria-expanded={configuration && !runOpen}
                  onClick={() => {
                    if (runOpen) setRunOpen(false);
                    setConfiguration(runOpen || !configuration);
                  }}
                >
                  <UIIcon name="settings" size={14} />
                  <span className="fq-model-command-label">
                    {isPython ? tr("Environment") : tr("Configuration")}
                  </span>
                </button>
              </div>
              <button
                className="primary fq-run-primary"
                aria-label={
                  isPython
                    ? needsProjectSave
                      ? tr("Save & run")
                      : tr("Run Python")
                    : tr("Compile")
                }
                disabled={!canRun}
                aria-keyshortcuts="Meta+Enter Control+Enter"
                title={
                  needsProjectSave
                    ? "Save changed project files, then run this Python entry"
                    : tr("Run the current code")
                }
                onClick={runCurrent}
              >
                <UIIcon
                  name={
                    !canRun &&
                    (python.submitting ||
                      loadingRun ||
                      ["queued", "running"].includes(
                        python.run?.status || "",
                      ) ||
                      state.busy)
                      ? "refresh"
                      : isPython
                        ? "play"
                        : "circuit"
                  }
                  className={
                    !canRun &&
                    (python.submitting ||
                      loadingRun ||
                      ["queued", "running"].includes(
                        python.run?.status || "",
                      ) ||
                      state.busy)
                      ? "fq-ui-busy"
                      : ""
                  }
                  size={14}
                />
                {isPython
                  ? python.submitting
                    ? tr("Starting…")
                    : loadingRun
                      ? tr("Loading run…")
                      : python.run?.status === "queued"
                        ? tr("Queued…")
                        : python.run?.status === "running"
                          ? tr("Running…")
                          : needsProjectSave
                            ? tr("Save & run")
                            : tr("Run Python")
                  : state.busy
                    ? tr("Compiling…")
                    : tr("Compile")}
              </button>
              <button
                className="fq-run-config-toggle"
                aria-label={chinese ? "运行配置" : "Run configuration"}
                aria-expanded={runOpen}
                title={chinese ? "运行配置 · 模拟器与真机" : "Run configuration · Simulator and Real QPU"}
                onClick={() => setRunOpen(!runOpen)}
              >
                <UIIcon name="server" size={15} />
                <span className="fq-model-command-label">{chinese ? "运行配置" : "Run setup"}</span>
              </button>
            </div>
          )}
          <button
            title={focus ? tr("Exit focus mode") : tr("Focus model editor")}
            className="fq-control-icon"
            aria-pressed={focus}
            aria-label={tr("Focus model editor")}
            onClick={() => setFocus(!focus)}
          >
            <UIIcon name={focus ? "restore" : "expand"} />
          </button>
          {!notebookEditor.active && !target && (
            <button
              className="fq-open-edit"
              disabled={!state.source.trim() || !!codePreview}
              onClick={() => startEdit()}
              title="Edit code or multiple open files (⌘I / Ctrl+I)"
            >
              {tr("AI Edit")}
            </button>
          )}
          <ToolbarMenu
            label={tr("Editor tools")}
            className="fq-editor-tools"
            closeOnSelect
          >
            {!notebookEditor.active && (
              <button
                onClick={() => {
                  setEditorError(false);
                  setMonaco(!monaco);
                }}
              >
                <UIIcon name="code" />
                {monaco ? tr("Use basic editor") : tr("Use Monaco Editor")}
              </button>
            )}
            {!notebookEditor.active && (
              <>
                {isPython && (
                  <button
                    disabled={
                      !!target || !!codePreview || !!state.editorLink?.incoming
                    }
                    onClick={tools.format}
                  >
                    Format Python · Ruff
                  </button>
                )}
                <button
                  onClick={() => setSearch({ mode: "Semantic", query: "" })}
                >
                  {tr("Semantic search")}
                </button>
                <button onClick={() => openSearch("Text")}>
                  Search workspace · ⇧⌘F
                </button>
                <button onClick={() => openSearch("Definitions")}>
                  Go to definition · F12
                </button>
                <button onClick={() => openSearch("References")}>
                  Find references · ⇧F12
                </button>
                <button onClick={() => openSearch("References", true)}>
                  Rename by name · F2
                </button>
                <button onClick={() => setPointsOpen(true)}>
                  Checkpoints ({state.checkpoints?.length ?? 0})
                </button>
                <button onClick={() => setSettings(true)}>
                  {tr("Editor settings")}
                </button>
              </>
            )}
            {!notebookEditor.active && (
              <button
                aria-label={tr("Find in code")}
                title="Find in code (⌘F / Ctrl+F)"
                disabled={notebookEditor.active}
                onClick={openFind}
              >
                <UIIcon name="code" size={14} /> {tr("Find in code")}
              </button>
            )}
            <button
              className="fq-project-open"
              aria-label={tr("Open project workspace")}
              onClick={onOpenProject}
            >
              <UIIcon name="folder" />
              {tr("Project")}{state.project ? " · " + state.project.name : ""}
            </button>
            <button
              aria-keyshortcuts="Meta+P Control+P"
              aria-label={tr("Find file")}
              title="Find file (⌘P / Ctrl+P)"
              onClick={onFindFile}
            >
              <UIIcon name="search" /> {tr("Find file")}
            </button>
            {isPython && !notebookEditor.active && (
              <label>
                Python authoring style
                <select
                  className="fq-python-style"
                  aria-label="Python authoring style"
                  title="Code classification"
                  value={pythonStyleOverride(state) || "auto"}
                  onChange={(event) =>
                    dispatch({
                      type: "python-style",
                      style: validPythonStyle(event.target.value),
                    })
                  }
                >
                  <option value="auto">
                    {detectedStyle
                      ? `Auto · ${pythonStyleLabels[detectedStyle]}`
                      : tr("Auto · Python")}
                  </option>
                  <option value="gates">{pythonStyleLabels.gates}</option>
                  <option value="synthesis">
                    {pythonStyleLabels.synthesis}
                  </option>
                </select>
              </label>
            )}
          </ToolbarMenu>
        </div>
        {notebookEditor.active && (
          <NotebookWorkspace
            onEnvironment={onEnvironment}
            key={notebookId}
            notebookId={notebookId}
            onContextChange={onNotebookContextChange}
            onReference={onReferenceDocument}
            onImport={(id) => onNotebookEditorChange({ active: true, id })}
          />
        )}
        {pointsOpen && (
          <Checkpoints
            state={state}
            close={() => setPointsOpen(false)}
            restore={(id) => {
              dispatch({ type: "restore-checkpoint", id });
              setPointsOpen(false);
            }}
          />
        )}
        {search && (
          <WorkspaceSearch
            sourceIndex={sourceIndex}
            state={state}
            request={search}
            close={() => setSearch(undefined)}
            jump={jump}
            dispatch={dispatch}
          />
        )}
        {settings && (
          <EditorSettings
            value={{ ...options, wrap: options.wrap && monaco }}
            close={() => setSettings(false)}
            apply={(o) => {
              setOptions(o);
              try {
                localStorage.setItem(optionsKey, JSON.stringify(o));
              } catch {}
              if (o.wrap) setMonaco(true);
              setSettings(false);
            }}
          />
        )}
        {!notebookEditor.active && (
          <ProjectTabs
            state={state}
            dispatch={dispatch}
            onReview={(id) => {
              dispatch({ type: "project-tab", id });
              setReviewRequest((previous) => ({
                id,
                sequence: (previous?.sequence || 0) + 1,
              }));
            }}
          />
        )}
        {currentCall && visibleCall && (
          <div className="fq-next-call">
            <strong>{tr("Next edit")}</strong>
            <button
              title={"Review call to " + currentCall.signature}
              onClick={() => {
                const doc = sourceIndex.index.docs.find(
                  (d) =>
                    d.id === currentCall.doc.id &&
                    d.source === currentCall.doc.source,
                );
                if (doc) jump(doc, currentCall.start, currentCall.length);
              }}
            >
              {currentCall.signature} → {currentCall.doc.name}:
              {currentCall.line}
            </button>
            {currentCall.replacement !== undefined && (
              <>
                <code title={currentCall.replacement}>
                  {currentCall.replacement}
                </code>
                <button className="fq-predict" onClick={acceptCall}>
                  {atCall ? tr("Accept") : tr("Jump")} <kbd>Tab</kbd>
                </button>
              </>
            )}
            {calls.length > 1 && (
              <button
                aria-label="Next call site"
                onClick={() => setNextIndex((nextIndex + 1) % calls.length)}
              >
                {1 + (nextIndex % calls.length)}/{calls.length} ›
              </button>
            )}
            <CloseButton
              label="Dismiss next edit"
              onClick={() => setDismissed(callKey)}
            />
          </div>
        )}
        {target && !notebookEditor.active && (
          <InlineEdit
            target={target}
            files={editFiles(state)}
            agent={agent}
            stale={
              target.source !== state.source ||
              target.identity !== identity ||
              !!codePreview ||
              notebookEditor.active
            }
            close={() => setTarget(null)}
            verify={
              isPython && canRun
                ? async (file) => {
                    await python.startDraft(file);
                    setTarget(null);
                    setBottom("Output");
                    research?.bridge.experiment.studies.setOpen(false);
                  }
                : undefined
            }
            apply={(files) => {
              dispatch({ type: "edit-batch", files });
              setTarget(null);
            }}
          />
        )}
        {contextMenu && (
          <div
            className="fq-editor-context-menu"
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button role="menuitem" onClick={() => startEdit()}>
              {tr("Edit with Agent")}
            </button>
            <button role="menuitem" onClick={sendSelection}>
              {tr("Send selection to Agent")}
            </button>
          </div>
        )}

        {projectWorkspace.error &&
          projectWorkspace.error !== editorSync.error && (
            <p className="fq-project-error" role="alert">
              {projectWorkspace.error}
            </p>
          )}
        {findRequest && (
          <EditorFind
            source={state.source}
            {...findRequest}
            onMatch={(source, match) =>
              setFindMatch(match ? { ...match, source } : null)
            }
            onReveal={(start, length) => locate(start, length, false)}
            onClose={() => {
              setFindRequest(null);
              setFindMatch(null);
              editor.current?.focus({ preventScroll: true });
            }}
          />
        )}
        {editorError && !monaco && (
          <small role="alert">
            Monaco could not load. Using the basic editor.
          </small>
        )}
        {monaco && !codePreview && !notebookEditor.active ? (
          <MonacoSource
            options={options}
            key={JSON.stringify([
              state.language,
              state.name,
              state.activeProjectTab,
            ])}
            askTab={askTab}
            symbols={analysis.symbols}
            changed={changeLines}
            reviewing={!!target}
            edit={startEdit}
            handle={advanced}
            fallback={() => {
              setEditorError(true);
              setMonaco(false);
            }}
            source={state.source}
            language={isPython ? "python" : "qasm"}
            issues={issues}
            change={(source) => dispatch({ type: "edit", source })}
            select={(start, end) => setSelection({ start, end })}
            run={runCurrent}
            save={() => {
              if (!projectWorkspace.busy && !python.submitting)
                void projectWorkspace.save();
            }}
          />
        ) : (
          <div
            className="fq-editor"
            style={
              {
                fontSize: options.size || undefined,
                fontFamily: fonts[options.font],
                lineHeight: options.height + "px",
                "--fq-indent": options.indent,
              } as React.CSSProperties
            }
          >
            {showHint && (
              <div
                role="listbox"
                aria-label="Code suggestions"
                className="fq-code-hints"
                style={{
                  left: showHint.x,
                  [showHint.above ? "bottom" : "top"]: showHint.y,
                }}
              >
                {showHint.match.items.map((item, i) => (
                  <button
                    key={item.name}
                    role="option"
                    aria-selected={showHint.index === i}
                    onMouseEnter={() => setHint({ ...showHint, index: i })}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => complete(i)}
                  >
                    {item.signature}
                  </button>
                ))}
                <small>{showHint.match.items[showHint.index].help}</small>
              </div>
            )}
            <div
              className="fq-line-numbers"
              style={{
                lineHeight: "inherit",
                transform: `translateY(${-scroll.top}px)`,
              }}
            >
              {lines.map((_, i) => (
                <div
                  key={i}
                  className={[
                    issueLines.get(i + 1)?.severity === "error"
                      ? "invalid"
                      : "",
                    issueLines.get(i + 1)?.severity === "warning"
                      ? "fq-line-warning"
                      : "",
                    agentLines.added.has(i + 1) ? "fq-line-added" : "",
                    agentLines.removedAt.has(i + 1) ? "fq-line-removed" : "",
                  ].join(" ")}
                >
                  {issueLines.has(i + 1) ? (
                    <button
                      className="fq-line-error"
                      title={
                        issueLines.get(i + 1)!.message + " · Show problems"
                      }
                      onClick={() => {
                        setFocus(false);
                        setBottom("Problems");
                        locate(issueLines.get(i + 1)!.start, 1);
                      }}
                    >
                      {i + 1}
                    </button>
                  ) : (
                    i + 1
                  )}
                </div>
              ))}
            </div>
            <pre
              ref={highlight}
              aria-hidden="true"
              className="fq-highlight"
              style={{
                transform: `translate(${-scroll.left}px,${-scroll.top}px)`,
              }}
            >
              {highlightedLines.map((tokens, i) => (
                <span
                  data-editor-line={i + 1}
                  key={(state.editorLink?.updated || 0) + ":" + i}
                  className={[
                    issueLines.get(i + 1)?.severity === "error"
                      ? "code-error"
                      : "",
                    agentLines.added.has(i + 1) ||
                    agentLines.removedAt.has(i + 1)
                      ? "fq-agent-changed-line"
                      : "",
                  ].join(" ")}
                >
                  {markCodeMatch(
                    tokens.length ? tokens : [{ text: " ", kind: "plain" }],
                    findMatch?.source === state.source
                      ? findMatch.start - lineStarts[i]
                      : -1,
                    findMatch?.source === state.source
                      ? findMatch.end - lineStarts[i]
                      : -1,
                  ).map((token, j) => (
                    <span key={j} className={"fq-token-" + token.kind}>
                      {token.matched ? (
                        <mark className="fq-code-search-match">
                          {token.text}
                        </mark>
                      ) : (
                        token.text
                      )}
                    </span>
                  ))}
                  {ghost &&
                    ghost.source === state.source &&
                    ghost.line === i + 1 && (
                      <span className="fq-ghost">
                        {ghost.text.split("\n")[0]}
                        {ghost.text.includes("\n") && (
                          <span
                            className="fq-ghost-lines"
                            style={{ top: options.height * ghost.line }}
                          >
                            {ghost.text.slice(ghost.text.indexOf("\n") + 1)}
                          </span>
                        )}
                      </span>
                    )}
                  <br />
                </span>
              ))}
            </pre>
            <textarea
              ref={editor}
              inert={!!codePreview}
              aria-hidden={codePreview ? true : undefined}
              onSelect={(event) => {
                capturePosition(event.currentTarget);
                setSelection({
                  start: event.currentTarget.selectionStart,
                  end: event.currentTarget.selectionEnd,
                });
              }}
              onContextMenu={(event) => {
                if (
                  event.currentTarget.selectionEnd <=
                  event.currentTarget.selectionStart
                )
                  return;
                event.preventDefault();
                setSelection({
                  start: event.currentTarget.selectionStart,
                  end: event.currentTarget.selectionEnd,
                });
                setContextMenu({
                  x: Math.min(event.clientX, window.innerWidth - 220),
                  y: Math.min(event.clientY, window.innerHeight - 48),
                });
              }}
              value={state.source}
              aria-label={tr("Quantum model code editor")}
              aria-keyshortcuts="Meta+i Control+i Meta+/ Control+/ Meta+Enter Control+Enter Meta+p Control+p Meta+f Control+f Meta+s Control+s"
              onMouseMove={(e) => {
                const field = e.currentTarget,
                  css = getComputedStyle(field);
                const line =
                  1 +
                  Math.floor(
                    (e.clientY -
                      field.getBoundingClientRect().top +
                      field.scrollTop -
                      parseFloat(css.paddingTop)) /
                      parseFloat(css.lineHeight),
                  );
                const col = Math.floor(
                  (e.clientX -
                    field.getBoundingClientRect().left +
                    field.scrollLeft -
                    parseFloat(css.paddingLeft)) /
                    (parseFloat(css.fontSize) * 0.6),
                );
                const word = wordAt(lines[line - 1] ?? "", Math.max(0, col));
                field.title =
                  issueLines.get(line)?.message ??
                  analysis.symbols.find((s) => s.definition && s.name === word)
                    ?.info ??
                  "Toggle line comment: ⌘/ or Ctrl+/";
              }}
              spellCheck={false}
              onChange={(e) => {
                setSelection({
                  start: e.currentTarget.selectionStart,
                  end: e.currentTarget.selectionEnd,
                });
                capturePosition(e.currentTarget);
                if (!(e.nativeEvent as InputEvent).isComposing) {
                  suggest(e.currentTarget);
                  queueTab(e.currentTarget);
                } else cancelTab();
                dispatch({ type: "edit", source: e.target.value });
              }}
              onPointerDown={() => {
                cancelTab();
                setHint(undefined);
              }}
              onBlur={(e) => {
                cancelTab();
                setHint(undefined);
                capturePosition(e.currentTarget);
                setSelection({
                  start: e.currentTarget.selectionStart,
                  end: e.currentTarget.selectionEnd,
                });
              }}
              onKeyUp={(e) => capturePosition(e.currentTarget)}
              onScroll={(e) => {
                capturePosition(e.currentTarget);
                setScroll({
                  top: e.currentTarget.scrollTop,
                  left: e.currentTarget.scrollLeft,
                });
              }}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing) {
                  if (pendingTab.current) {
                    const field = e.currentTarget;
                    if (["Meta", "Control", "Shift", "Alt"].includes(e.key))
                      return;
                    const word =
                      e.key === "ArrowRight" &&
                      (e.ctrlKey || e.metaKey) &&
                      !e.altKey &&
                      !e.shiftKey;
                    cancelTab();
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    if (
                      ghost &&
                      !showHint &&
                      (word ||
                        (e.key === "Tab" &&
                          !e.shiftKey &&
                          !e.ctrlKey &&
                          !e.metaKey &&
                          !e.altKey)) &&
                      field.value === ghost.source &&
                      field.selectionStart === ghost.offset &&
                      field.selectionEnd === ghost.offset
                    ) {
                      e.preventDefault();
                      const insert = word ? nextWord(ghost.text) : ghost.text;
                      const next =
                        ghost.source.slice(0, ghost.offset) +
                        insert +
                        ghost.source.slice(ghost.offset);
                      const end = ghost.offset + insert.length;
                      if (insert.length < ghost.text.length) {
                        pendingTab.current = new AbortController();
                        setGhost({
                          source: next,
                          offset: end,
                          text: ghost.text.slice(insert.length),
                          line: next.slice(0, end).split("\n").length,
                        });
                      }
                      pendingEditView.current = {
                        source: next,
                        start: end,
                        end,
                        direction: "none",
                        top: field.scrollTop,
                        left: field.scrollLeft,
                      };
                      dispatch({ type: "edit", source: next });
                      return;
                    }
                  }
                  if (e.ctrlKey && e.key === " ") {
                    e.preventDefault();
                    suggest(e.currentTarget);
                    return;
                  }
                  if (showHint) {
                    if (["ArrowUp", "ArrowDown"].includes(e.key)) {
                      e.preventDefault();
                      const n = showHint.match.items.length;
                      setHint({
                        ...showHint,
                        index:
                          (showHint.index +
                            n +
                            (e.key === "ArrowUp" ? -1 : 1)) %
                          n,
                      });
                      return;
                    }
                    if (
                      (e.key === "Enter" || e.key === "Tab") &&
                      !e.shiftKey &&
                      !e.metaKey &&
                      !e.ctrlKey
                    ) {
                      e.preventDefault();
                      complete(showHint.index);
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setHint(undefined);
                      return;
                    }
                    setHint(undefined);
                  }
                }
                if (
                  e.key === "Escape" &&
                  findRequest &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  setFindRequest(null);
                  setFindMatch(null);
                  return;
                }
                if (
                  (e.metaKey || e.ctrlKey) &&
                  !e.altKey &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  e.key.toLowerCase() === "f"
                ) {
                  e.preventDefault();
                  openFind();
                  return;
                }
                if (
                  (e.metaKey || e.ctrlKey) &&
                  !e.shiftKey &&
                  !e.altKey &&
                  !e.nativeEvent.isComposing &&
                  e.key.toLowerCase() === "i"
                ) {
                  e.preventDefault();
                  startEdit(
                    e.currentTarget.selectionStart,
                    e.currentTarget.selectionEnd,
                  );
                  return;
                }
                const shortcut = workspaceShortcut({
                  ...e,
                  isComposing: e.nativeEvent.isComposing,
                });
                if (shortcut === "run") {
                  e.preventDefault();
                  if (!e.repeat) runCurrent();
                  return;
                }
                if (shortcut === "save") {
                  e.preventDefault();
                  if (!e.repeat && !projectWorkspace.busy && !python.submitting)
                    void projectWorkspace.save();
                  return;
                }
                const shortcutEvent = {
                  ...e,
                  isComposing: e.nativeEvent.isComposing,
                };
                const comment = isCommentShortcut(shortcutEvent);
                if (comment || isIndentShortcut(shortcutEvent)) {
                  e.preventDefault();
                  const textarea = e.currentTarget,
                    direction = textarea.selectionDirection,
                    top = textarea.scrollTop,
                    left = textarea.scrollLeft;
                  const edit = comment
                    ? toggleLineComments(
                        state.source,
                        textarea.selectionStart,
                        textarea.selectionEnd,
                        isPython ? "python" : "qasm",
                      )
                    : indentSelection(
                        state.source,
                        textarea.selectionStart,
                        textarea.selectionEnd,
                        e.shiftKey,
                        options.indent,
                      );
                  if (edit.source !== state.source) {
                    pendingEditView.current = { ...edit, direction, top, left };
                    dispatch({ type: "edit", source: edit.source });
                  }
                  return;
                }
                if (e.key === "Escape" && !e.nativeEvent.isComposing)
                  setFocus(false);
              }}
            />
            {codePreview && (
              <LivePythonPreview
                key={codePreview.id}
                preview={codePreview}
                base={state.language === "python" ? state.source : ""}
              />
            )}
          </div>
        )}
        <div className="fq-editor-status" inert={!!codePreview}>
          {isPython && tools.status && (
            <small role="status">{tools.status}</small>
          )}
          {options.aiBackend && (
            <button
              className="fq-selection-action"
              title="AI completion settings"
              onClick={() => setSettings(true)}
            >
              {tabStatus || "AI Tab"}
            </button>
          )}
          {!!changeStarts.length && !target && !notebookEditor.active && (
            <button
              className="fq-selection-action"
              title="Jump to next changed region"
              onClick={() => showChange(changeIndex + 1)}
            >
              {tr("Changes")} {Math.min(changeIndex + 1, changeStarts.length)}/
              {changeStarts.length} ↓
            </button>
          )}
          <div className="fq-model-document">
            <span
              className="fq-filename"
              title={modelFilename(state.name, state.language)}
            >
              <UIIcon name="file" size={14} />
              <span>{modelFilename(state.name, state.language)}</span>
            </span>
            <EditorSyncBar
              state={state}
              dispatch={dispatch}
              sync={editorSync}
              reviewRequest={reviewRequest}
              runDisabled={isPython ? !canRun : state.busy}
              runLabel={isPython ? "Accept & run" : "Accept & compile"}
              onRunReview={async (action: ReviewAction) => {
                if (isPython) {
                  await python.startReviewed(action);
                  return;
                }
                if (!reviewActionValid(state, action))
                  throw Error("The review is stale. Refresh before compiling.");
                const snapshot = workspaceReducer(state, action);
                const problem = (
                  lintOpenQASM(snapshot.source) as Diagnostic[]
                ).find((d) => d.severity === "error");
                if (problem)
                  throw Error(
                    `Syntax error at line ${problem.line}, column ${problem.column}: ${problem.message}`,
                  );
                dispatch(action);
                await compile(snapshot.source, snapshot.name);
              }}
            />
          </div>
          {!target &&
            !notebookEditor.active &&
            selection.end > selection.start && (
              <>
                <button
                  className="fq-selection-action"
                  title="Edit selection (⌘I / Ctrl+I)"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => startEdit()}
                >
                  {tr("Edit with Agent")}
                </button>
                <button
                  className="fq-selection-action"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={sendSelection}
                >
                  Send selection to Agent ↗
                </button>
              </>
            )}
          <span className="fq-caret-position" title="Line and column">
            Ln {cursorLine + 1}, Col{" "}
            {selection.end - lineStarts[cursorLine] + 1}
          </span>
          <span className="fq-run-state">
            ●{" "}
            {isPython
              ? syntax?.source === state.source && syntax.issue
                ? tr("Python · Syntax error")
                : python.run?.source === state.source
                  ? "Python · " + python.run.status
                  : tr("Python · Ready to run")
              : errors.length
                ? `${errors.length} errors`
                : remoteError
                  ? tr("Compilation failed")
                  : compiled
                    ? tr("Compiled")
                    : tr("Local checks passed · Not compiled")}
          </span>
        </div>
        {!focus && (
          <>
            {!folded && !researchOpen && (
              <Separator
                label={resizingCompilation ? "Resize compilation results" : "Resize model errors panel"}
                orientation="horizontal"
                reverse
                value={outputHeight}
                onChange={(height) => {
                  if (resizingCompilation) return setCompilationHeight(height);
                  changeOutputMode(false);
                  setErrorsHeight(height);
                }}
                min={resizingCompilation ? 120 : 80}
                max={500}
                initial={resizingCompilation ? 260 : 180}
              />
            )}
            <section
              className="fq-errors"
              data-folded={folded || researchOpen}
              style={{ height: folded || researchOpen ? "auto" : outputHeight }}
            >
              <div
                className="fq-panel-tabs"
                role="group"
                aria-label={tr("Bottom panel")}
              >
                {resultTabs}
                {(["Terminal", "Problems"] as const).map((name) => (
                  <button
                    key={name}
                    aria-pressed={
                      !folded &&
                      bottom === name &&
                      !research?.bridge.experiment.studies.open
                    }
                    onClick={() => {
                      research?.bridge.experiment.studies.setOpen(false);
                      setBottom(name);
                    }}
                  >
                    <UIIcon
                      name={
                        name === "Terminal"
                            ? "code"
                            : "info"
                      }
                      size={14}
                    />
                    {tr(name)}
                    {name === "Problems" && issues.length > 0
                      ? " · " + issues.length
                      : ""}
                  </button>
                ))}
                {research && (
                  <button
                    aria-pressed={research.bridge.experiment.studies.open}
                    onClick={() =>
                      research.bridge.experiment.studies.setOpen(
                        !research.bridge.experiment.studies.open,
                      )
                    }
                  >
                    <UIIcon name="book" size={14} />
                    {tr("Research")}
                  </button>
                )}
                <button
                  className="fq-fold-panel"
                  aria-label={
                    folded ? tr("Expand bottom panel") : tr("Collapse bottom panel")
                  }
                  aria-expanded={!folded}
                  title={
                    (folded ? "Expand" : "Collapse") + " panel (⌘J / Ctrl+J)"
                  }
                  aria-keyshortcuts="Meta+J Control+J"
                  onClick={() => {
                    research?.bridge.experiment.studies.setOpen(false);
                    collapsePanel(!folded);
                  }}
                >
                  <UIIcon name="chevron" size={16} />
                </button>
              </div>
              {(terminalLoaded || bottom === "Terminal") && (
                <div hidden={bottom !== "Terminal"} className="fq-term-wrap">
                  <Terminal />
                </div>
              )}
              {bottom === "Problems" && (
                <div className="fq-error-list" role="status">
                  {issues.map((d, i) => (
                    <div key={i} className="fq-problem-row">
                      <button
                        className={"fq-diagnostic " + d.severity}
                        onClick={() => locate(d.start, d.length)}
                      >
                        {d.message} · Line {d.line}
                      </button>
                      {d.severity === "error" && (
                        <button
                          title="Send the error and nearby lines to the selected Agent for a reviewable fix"
                          className="fq-fix-problem"
                          onClick={() => fixIssue(d)}
                        >
                          {tr("Fix with Agent")}
                        </button>
                      )}
                    </div>
                  ))}
                  {remoteError && <pre>{remoteError}</pre>}
                  {!issues.length && !remoteError && (
                    <p>
                      {isPython
                        ? !state.source
                          ? tr("Empty draft")
                          : syntax?.source !== state.source
                            ? tr("Checking syntax…")
                            : syntax.error || "No syntax errors found."
                        : tr("No local errors found.")}
                    </p>
                  )}
                </div>
              )}
              {bottom === "Output" &&
                (isPython ? (
                  <PythonConsole
                    showCompilation={resultPanel==="compilation"}
                    compilation={compilation}
                    compact={compactOutput}
                    onCompactChange={changeOutputMode}
                    python={python}
                    research={research}
                    state={state}
                    source={state.source}
                    dispatch={dispatch}
                    onLocate={(line) =>
                      locate(
                        lines.slice(0, line - 1).join("\n").length +
                          (line > 1 ? 1 : 0),
                        lines[line - 1]?.length || 1,
                      )
                    }
                    onQuickFix={
                      !target && !codePreview && state.source.trim()
                        ? (line, message) => {
                            const index = Math.max(
                              0,
                              Math.min(lines.length - 1, line - 1),
                            );
                            fixIssue({
                              line: index + 1,
                              column: 1,
                              start: lineStarts[index],
                              length: lines[index].length,
                              severity: "error",
                              message,
                            });
                          }
                        : undefined
                    }
                    onAutoRepair={
                      !target && !codePreview && isPython && state.source.trim()
                        ? (run) => {
                            const instruction = repairGoal(run);
                            if (run.project)
                              return onRepairProject(
                                instruction,
                                run.project.entry,
                              );
                            setTarget({
                              identity,
                              source: state.source,
                              start: 0,
                              end: state.source.length,
                              language: "python",
                              instruction,
                              autoRepair: true,
                            });
                          }
                        : undefined
                    }
                    onRepair={onRepairPython}
                  />
                ) : resultPanel==="compilation" ? compilation : (
                  <>
                    <div className="fq-pane-title">
                      <span className="fq-model-output-title">{tr("Diagnostics")}</span>{" "}
                      <span>
                        {errors.length ? `${errors.length} errors` : ""}
                      </span>
                    </div>
                    <div className="fq-error-list" role="status">
                      {diagnostics.map((d, i) => (
                        <button
                          className={"fq-diagnostic " + d.severity}
                          key={i}
                          onClick={() => locate(d.start, d.length)}
                        >
                          <b>{d.message}</b>
                          <small>
                            {tr("Line")} {d.line}, Column {d.column} · Local{" "}
                            {d.severity}
                          </small>
                        </button>
                      ))}
                      {remoteError && (
                        <div className="fq-diagnostic error">
                          <b>{tr("Compilation failed")}</b>
                          <pre>{remoteError}</pre>
                          {/line\D*(\d+)/i.test(remoteError) && (
                            <button
                              onClick={() => {
                                const line = Number(
                                  remoteError.match(/line\D*(\d+)/i)![1],
                                );
                                locate(
                                  lines.slice(0, line - 1).join("\n").length +
                                    (line > 1 ? 1 : 0),
                                  lines[line - 1]?.length || 1,
                                );
                              }}
                            >
                              Go to source line ↗
                            </button>
                          )}
                        </div>
                      )}
                      {!diagnostics.length && !remoteError && (
                        <div className="fq-diagnostic">
                          <b>
                            {state.busy
                              ? "Compiling on remote CPU…"
                              : compiled
                                ? "No errors found"
                                : "No local errors found"}
                          </b>
                          <p>
                            {compiled
                              ? `${compiled.compiled.qubits} qubits · depth ${compiled.compiled.depth}`
                              : "Local checks passed. Compile to validate full backend support."}
                          </p>
                        </div>
                      )}
                    </div>
                  </>
                ))}
            </section>
          </>
        )}
      </section>
      {runOpen && (
        <>
          <Separator label="Resize configuration" reverse value={runWidth} onChange={resizeRun} min={288} max={480} initial={320} />
          <RunConfiguration
            python={{
              transport: python.environment?.transport,
              openEnvironment: () => {
                setRunOpen(false);
                setConfiguration(true);
              },
            }}
            backend={backend} state={state} dispatch={dispatch} run={runCircuit} close={() => setRunOpen(false)} />
        </>
      )}
      {!runOpen && configuration && !focus && !notebookEditor.active && (
        <>
          <Separator
            label="Resize synthesis configuration"
            reverse
            orientation={stacked ? "horizontal" : "vertical"}
            value={settingsWidth}
            onChange={setSettingsWidth}
            min={230}
            max={500}
            initial={300}
          />
          <aside
            className="fq-settings"
            style={stacked ? { height: settingsWidth } : undefined}
          >
            <div className="fq-pane-title">
              {isPython ? tr("PYTHON ENVIRONMENT") : tr("SYNTHESIS CONFIGURATION")}
              <CloseButton
                label="Collapse configuration"
                title={
                  isPython ? "Hide environment panel" : "Hide configuration"
                }
                onClick={() => setConfiguration(false)}
              />
            </div>
            <section style={{ height: constraintsHeight, overflow: "auto" }}>
              <h3>{isPython ? tr("Execution") : "⌄ Constraints"}</h3>
              {isPython ? (
                <>
                  {detectedStyle === "synthesis" && (
                    <p>
                      Synthesis constraints are defined in this Python source.
                      Edit the synth.synthesize call to change limits and
                      objectives, then Run Python.
                    </p>
                  )}
                  <p>
                    {state.editorLink?.project
                      ? "Frozen project snapshot in a temporary working directory"
                      : python.environment?.scope || "Single-file task"}
                  </p>
                  <p>
                    Backend:{" "}
                    {python.environment?.transport || "Configured environment"}
                  </p>
                  <p>90-second limit · stdout / stderr</p>
                </>
              ) : (
                <>
                  <label>
                    Max Width (qubits)
                    <span className="fq-readonly-value">16</span>
                  </label>
                  <p>Current CPU backend limit.</p>
                </>
              )}
            </section>
            <Separator
              label="Resize constraints and preferences"
              orientation="horizontal"
              value={constraintsHeight}
              onChange={setConstraintsHeight}
              min={110}
              max={500}
              initial={195}
            />
            {isPython ? (
              <section className="fq-preferences">
                <h3>{tr("Runtime")}</h3>
                <label>
                  {tr("Interpreter")}
                  <span className="fq-readonly-value">
                    {python.environment?.python || "Configured Python"}
                  </span>
                </label>
                <label>
                  {tr("Python version")}
                  <span className="fq-readonly-value">
                    {python.run?.runtime?.python || "Detected when running"}
                  </span>
                </label>
                <p>Uses the packages installed in this Python environment.</p>
                <details className="fq-settings-help">
                  <summary>{tr("Save experiments")}</summary>
                  <button
                    onClick={() =>
                      dispatch({
                        type: "model",
                        model: {
                          name: "Python Bell experiment",
                          source: pythonExample,
                          language: "python",
                        },
                        preserveDraft: true,
                      })
                    }
                  >
                    Load save/load example
                  </button>
                  <p>
                    <code>fq.save("bell.fqx", result.plan, result=result)</code>
                  </p>

                  <p>
                    Saves the actual circuit and returned measurements. Relative
                    .fqx files are automatically collected from this run. Set
                    shots, seed and device in your Python code.
                  </p>
                  <p>
                    Saved .fqx experiments are retained.{" "}
                    {state.editorLink?.project
                      ? "Project sources stay on disk; runs use an isolated frozen copy."
                      : "Other working files are temporary and removed after each run."}
                  </p>
                </details>
              </section>
            ) : (
              <section className="fq-preferences">
                <h3>⌄ Preferences</h3>
                {[
                  ["Backend service provider", "FlagQuantum"],
                  [
                    "Backend name",
                    isPython
                      ? python.environment?.python || "Python"
                      : backendLabel,
                  ],
                  ["Source format", isPython ? "Python" : "OpenQASM 2 / 3"],
                  ["Optimization", "FlagQuantum default"],
                ].map(([name, value]) => (
                  <label key={name}>
                    {name}
                    <span className="fq-readonly-value">{value}</span>
                  </label>
                ))}
                <label>
                  {tr("Default shots")}
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={state.shots}
                    onChange={(e) =>
                      dispatch({
                        type: "preferences",
                        shots: Number(e.target.value),
                      })
                    }
                  />
                </label>
                <label>
                  {tr("Random seed")}
                  <input
                    type="number"
                    min={0}
                    max={2147483647}
                    value={state.seed}
                    onChange={(e) =>
                      dispatch({
                        type: "preferences",
                        seed: Number(e.target.value),
                      })
                    }
                  />
                </label>
                <label>
                  Remote process timeout
                  <span className="fq-readonly-value">90 seconds</span>
                </label>
              </section>
            )}
          </aside>
        </>
      )}
    </div>
  );
}
