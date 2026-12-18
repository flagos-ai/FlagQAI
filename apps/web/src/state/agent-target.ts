import type {
  ProgramSnapshot,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import { circuitProject, jobProject } from "./project-session.ts";

// Describe the visible object without silently attaching code, logs or counts.
export function agentTarget(
  state: WorkspaceState,
  synthesis?: ProgramSnapshot,
) {
  const circuit = (p?: ProgramSnapshot | null) =>
    p && {
      kind: "circuit" as const,
      id: p.id,
      name: p.name,
      qubits: p.compiled.qubits,
      depth: p.compiled.depth,
      projectId: circuitProject(state, p),
    };
  if (state.pendingCircuitId) return undefined;
  if (state.execution) return circuit(state.execution);
  if (state.page === "synthesis") return circuit(synthesis);
  if (state.page === "program")
    return circuit(
      state.programs.find((p) => p.id === state.selectedProgramId),
    );
  if (state.page === "jobs") {
    if (
      state.comparison ||
      state.selectedResearchRunId ||
      (state.jobSource && state.jobSource !== "circuits")
    )
      return undefined;
    const job = state.jobs.find((item) => item.id === state.selectedJobId);
    if (job)
      return {
        kind: "job" as const,
        id: job.id,
        name: job.name,
        status: job.status,
        projectId: jobProject(state, job),
      };
    return undefined;
  }
  return {
    kind: "editor" as const,
    name: state.editorLink?.project?.path ?? state.name,
    language: state.language,
    projectId: state.project?.id,
    pythonRunId: state.language === "python" ? state.pythonRunId : undefined,
  };
}
