export type ProjectRun = {
  scope?: "imports";
  id: string;
  name: string;
  path: string;
  entry: string;
  snapshot_hash: string;
  disk_hash: string;
  files: { path: string; sha256: string }[];
};
import type {
  ProjectInfo,
  ProjectTab,
  ProjectDraft,
  ProjectAction,
} from "../state/project-workspace";
export type Page = "model" | "synthesis" | "program" | "execution" | "jobs";
export type Instruction = {
  name: string;
  wires: number[];
  params?: Record<string, unknown>;
  line?: number | null;
  group?: string;
  generated?: "input_preparation" | "routing";
  source_ids?: string[];
};
export type CircuitNode = {
  kind?: "sequence" | "semantic";
  id: string;
  label: string;
  children: CircuitNode[];
  gate_indices: number[];
  wires: number[];
  gate_count: number;
  gate_counts: Record<string, number>;
  depth?: number;
  source_start?: number | null;
  source_end?: number | null;
  source_ids?: string[];
};
export type CircuitExecutionEvidence = {
  target: string;
  backend: string;
  method: string;
  device: string | null;
  scale: string;
  sdk_version?: string;
};
export type CompiledProgram = {
  execution_requested?: CircuitExecutionEvidence;
  execution_actual?: CircuitExecutionEvidence;
  measurement_qubits?: number[];
  backend?: string;
  transport?: string;
  qubits: number;
  depth: number;
  version: string;
  instructions: Instruction[];
  gate_counts: Record<string, number>;
  registers?: { name: string; wires: number[] }[];
  groups?: Record<string, string>;
  logical_instructions?: Instruction[];
  synthesis_logical?: Instruction[];
  synthesis_ports?: number[];
  hierarchy?: CircuitNode;
  synthesis_sources?: {
    id: string;
    label: string;
    operation?: string;
    action?: string;
    column?: number;
    line?: number | null;
  }[];
  source_hash?: string;
  protocol_version?: string;
};
export type SourceOrigin = {
  project?: ProjectRun;
  language: SourceLanguage;
  source: string;
  run_id?: string;
  source_hash?: string;
  execution_status?: string;
};
export type SavedMeasurement = {
  kind: string;
  qubits: number[];
  shots: number | null;
  batches?: {
    state: string;
    key_type: "integer" | "string";
    count: number;
  }[][];
  value?: unknown;
  metadata: Record<string, unknown>;
  statistics: Record<string, unknown>;
};
export type ResearchResult = {
  schema: "flagqai.research-result.v1";
  method: string;
  sha256: string;
  binding: {
    run_id: string;
    source_sha256: string;
    archive_sha256: string;
    program_hash: string;
  };
  problem: {
    kind: string;
    nodes: number;
    edges: number[][];
    sha256: string;
    classical_optimum: number;
    objective_unit: string;
    basis_order: string;
  };
  metrics: {
    key: string;
    label: string;
    value: number;
    unit: string;
    direction: "maximize" | "minimize";
    method: string;
  }[];
  parameters: {
    execution: Record<string, unknown>;
    source_constants?: Record<string, number>;
    rotations: {
      operation: number;
      gate: string;
      qubits: number[];
      values: Record<string, unknown>;
      unit: string;
    }[];
  };
  resources: {
    key: string;
    label: string;
    value: number;
    unit: string;
    scope: string;
  }[];
  execution_status: string;
  limitations: string;
};
export type ExperimentInfo = {
  research_result?: ResearchResult;
  python_run?: {
    project?: ProjectRun;
    id: string;
    source_hash: string;
    execution_status: string;
    transport: string;
    task_path: string;
    capture_method?: "automatic" | "explicit";
    elapsed_seconds?: number;
    sdk_version?: string;
    sdk_code_sha256?: string | null;
  };
  id: string;
  filename: string;
  sha256: string;
  imported_at: number;
  producer_version: string;
  program_hash: string;
  has_result: boolean;
  measurements: SavedMeasurement[];
  sample_histogram_version?: number;
  execution_plan: Record<string, unknown> | null;
  accuracy?: unknown;
  runtime?: unknown;
  provenance?: unknown;
  metrics?: unknown;
  value?: unknown;
  state?: unknown;
  state_distribution?: import("../state/saved-state").StateDistribution | null;
  samples?: unknown;
};
export type ExperimentImport = {
  id: string;
  program: ProgramSnapshot;
  job?: QuantumJob;
};
export type ProgramSnapshot = {
  projectId?: string;
  experiment?: ExperimentInfo;
  origin?: SourceOrigin;
  id: string;
  name: string;
  source: string;
  compiled: CompiledProgram;
  created: number;
};
export type MeasurementResult = CompiledProgram & {
  counts: Record<string, number>;
  shots: number;
  seed: number | null;
  elapsed_seconds: number | null;
  decoded?: { state: string; count: number; values: Record<string, number> }[];
};
export type QuantumJob = {
  experiment?: ExperimentInfo;
  origin?: SourceOrigin;
  id: string;
  name: string;
  status: "queued" | "running" | "completed" | "failed";
  request: { source: string; shots: number; seed: number | null };
  result?: MeasurementResult;
  error?: string;
};
export type Diagnostic = {
  fix?: {
    kind: "import" | "fstring";
    edits: { start: number; end: number; text: string }[];
  };
  message: string;
  line: number;
  column: number;
  start: number;
  length: number;
  severity: "error" | "warning";
};
export type SourceLanguage = "qasm" | "python";
export type PythonStyle = "gates" | "synthesis";
export type Model = {
  pythonStyle?: PythonStyle;
  folder?: string;
  reviewOrigin?: { fileId: string; revision: string };
  name: string;
  source: string;
  description?: string;
  language?: SourceLanguage;
};
export type EditorLink = {
  savedAt?: number;
  project?: { id: string; path: string };
  id: string;
  path: string;
  modelName: string;
  base: string;
  revision: string;
  incoming?: { source: string; revision: string };
  updated?: number;
  previous?: string;
  change?: {
    before: string;
    after: string;
    agentSource?: string;
    revision: string;
    outcome: "pending" | "accepted" | "kept" | "undone";
  };
};
export type AgentDraft = {
  name: string;
  source: string;
  language: SourceLanguage;
  undo: string[];
  editorLink?: EditorLink;
  pythonStyle?: PythonStyle;
  projectTab?: string;
};

export type WorkspaceState = {
 checkpoints?:import("../state/checkpoints").Checkpoint[];
  agentDraft?: AgentDraft;
  project?: ProjectInfo;
  projectSessions?: import("../state/project-session").ProjectSession[];
  projectRuns?: { run: string; project: string }[];
  libraryTabs?: import("../state/editor-tabs").LibraryTab[];
  activeLibraryTab?: string;
  previewTab?: string;
  tabOrder?: string[];
  editorLayout?: import("../state/editor-layout").EditorLayout;
  projectTabs?: ProjectTab[];
  activeProjectTab?: string;
  projectScratch?: ProjectDraft;
  language?: SourceLanguage;
  languageDrafts?: Partial<
    Record<
      SourceLanguage,
      { name: string; source: string; editorLink?: EditorLink; undo: string[] }
    >
  >;
  comparison?: { left: string; right: string };
  pythonRunId?: string;
  editorLink?: EditorLink;
  schema: "flagqai.quantum-workspace.v1";
  page: Page;
  modelPanel?: "output" | "compilation";
  name: string;
  source: string;
  programs: ProgramSnapshot[];
  selectedProgramId: string | null;
  models: Model[];
  modelFolders?: string[];
  pythonStyles?: Record<string, PythonStyle>;
  jobs: QuantumJob[];
  selectedJobId: string | null;
  jobCircuits?: { job: string; circuit?: string; project?: string }[];
  selectedResearchRunId?: string;
  jobSource?: "circuits" | "python" | "hardware";
  runHost?: "synthesis" | "program" | "jobs";
  execution: ProgramSnapshot | null;
  pendingCircuitId?: string;
  shots: number;
  seed: number;
  jobName: string;
  zoom: number;
  agentOpen: boolean;
  busy: boolean;
  error: { source: string; message: string } | null;
  undo: string[];
};
export type WorkspaceAction =
  | {type:"restore-checkpoint";id:number}
  | ProjectAction
  | {
      type: "disk-reviewed";
      move?: boolean;
      files: {
        id: string;
        source: string;
        revision: string;
        expected: string;
      }[];
      time: number;
    }
  | { type: "import-backup-drafts"; models: Model[] }
  | { type: "compare-experiments"; left?: string; right?: string }
  | { type: "import-experiment"; record: ExperimentImport; open?: boolean }
  | { type: "restore-experiments"; records: ExperimentImport[] }
  | {
      type: "review-agent-change";
      id: string;
      revision: string;
      expectedSource: string;
      decision: "accept" | "keep" | "undo";
    }
  | { type: "language"; language: SourceLanguage }
  | { type: "python-style"; style?: PythonStyle }
  | { type: "model-folder-create"; path: string }
  | { type: "model-folder-move"; key: string; path: string }
  | { type: "python-run"; id: string; projectId?: string }
  | { type: "add-agent-model"; model: Model }
  | { type: "return-agent-draft" }
  | {
      type: "open-agent-model";
      automatic?: boolean;
      model: Model;
      file: { id: string; path: string; source: string; revision: string };
    }
  | {
      type: "link-editor";
      name: string;
      expectedSource: string;
      file: { id: string; path: string; source: string; revision: string };
    }
  | {
      type: "file-changed";
      id: string;
      source: string;
      revision: string;
      time: number;
    }
  | {
      type: "resolve-file";
      id: string;
      revision: string;
      expectedSource: string;
      source: string;
    }
  | { type: "unlink-editor" }
  | { type: "navigate"; page: Page }
  | {type:"replace-drafts";changes:import("../state/search-replace").Replacement[]}
  | { type: "edit-batch"; files: import("../state/edit-batch").DraftChange[] }
  | { type: "edit"; source: string }
  | {
      type: "model";
      model: Model;
      tab?: "saved" | "preview" | "pinned";
      preserveDraft?: boolean;
    }
  | { type: "model-panel"; panel: "output" | "compilation" }
  | { type: "compiled"; program: ProgramSnapshot; stayInModel?: boolean }
  | { type: "program"; id: string }
  | { type: "open-circuit"; program: ProgramSnapshot }
  | { type: "submitted"; job: QuantumJob; program: ProgramSnapshot | null }
  | { type: "recover-program"; program: ProgramSnapshot }
  | { type: "import-agent-program"; program: ProgramSnapshot }
  | { type: "jobs"; jobs: QuantumJob[] }
  | { type: "merge-jobs"; jobs: QuantumJob[] }
  | { type: "job-source"; source: NonNullable<WorkspaceState["jobSource"]> }
  | { type: "job"; id: string }
  | { type: "research-run"; id?: string }
  | { type: "busy"; value: boolean }
  | { type: "error"; source: string; message: string }
  | {
      type: "preferences";
      shots?: number;
      seed?: number;
      jobName?: string;
      zoom?: number;
    }
  | { type: "agent"; open: boolean }
  | {
      type: "save-review-version";
      review: import("../state/agent-review").AgentReview;
      source: string;
    }
  | { type: "save" }
  | { type: "undo" }
  | { type: "prepare-rerun"; id: string; created: number; restore?: boolean }
  | { type: "close-run" }
  | { type: "prepare-circuit-run"; program: ProgramSnapshot }
  | { type: "execution-circuit"; id: string | null }
  | { type: "use-draft" };
