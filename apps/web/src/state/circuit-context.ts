import type {
  ProgramSnapshot,
  QuantumJob,
  WorkspaceState,
} from "../contracts/quantum-workspace";

// Different Python scripts (or two synthesis settings) can emit identical QASM.
// Only an explicit submission link or the archive's own ID establishes origin.
export function linkedCircuit(state: WorkspaceState, job: QuantumJob) {
  const id = state.jobCircuits?.find((link) => link.job === job.id)?.circuit;
  return state.programs.find((program) =>
    job.experiment
      ? program.experiment?.id === job.experiment.id
      : program.id === id && program.source === job.request.source,
  );
}

export function jobCircuit(
  state: WorkspaceState,
  job: QuantumJob,
  created: number,
): ProgramSnapshot | undefined {
  if (!job.result) return;
  return {
    id: "job-circuit:" + job.id,
    name: job.name,
    source: job.request.source,
    compiled: job.result,
    created: job.experiment?.imported_at ?? created,
    origin: job.origin ?? linkedCircuit(state, job)?.origin,
    experiment: job.experiment,
  };
}

export function selectCircuit(state: WorkspaceState, program: ProgramSnapshot) {
  const programs = state.programs.includes(program)
    ? state.programs
    : [program, ...state.programs.filter((p) => p.id !== program.id)].slice(0, 8);
  return { programs, selectedProgramId: program.id };
}
