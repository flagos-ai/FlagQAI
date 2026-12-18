import { circuitProject } from "./project-session.ts";
import type { PythonRun } from "../api/python-runs";
import type { WorkspaceState } from "../contracts/quantum-workspace";
import { pythonResultFreshness } from "./python-feedback.ts";

// Names provide related history, never proof that a circuit matches new code.
export function compilationResults(state: WorkspaceState, run?: PythonRun) {
  if (state.language === "python") {
    if (state.pythonRunId) {
      if (!run || run.id !== state.pythonRunId) return [];
      return state.programs.filter(
        (program) =>
          program.origin?.run_id === run.id &&
          program.origin.source === run.source &&
          (!run.source_hash ||
            program.origin.source_hash === run.source_hash) &&
          run.experiments?.some(
            (file) =>
              file.id === program.id &&
              file.sha256 === program.experiment?.sha256,
          ),
      );
    }
    return state.programs.filter(
      (program) =>
        circuitProject(state, program) === state.project?.id &&
        program.origin?.language === "python" &&
        program.origin.source === state.source,
    );
  }
  return state.programs.filter(
    (program) =>
      circuitProject(state, program) === state.project?.id &&
      program.origin?.language !== "python" &&
      (program.source === state.source || program.name === state.name),
  );
}

export function circuitMatchesSource(
  state: WorkspaceState,
  program: WorkspaceState["programs"][number],
) {
  if (circuitProject(state, program) !== state.project?.id) return false;
  return state.language === "python"
    ? program.origin?.language === "python" &&
        program.origin.project?.id === state.editorLink?.project?.id &&
        pythonResultFreshness(program.origin, state) === "current"
    : program.origin?.language !== "python" && program.source === state.source;
}

// The editor and editor-linked Synthesis must agree on the runnable snapshot.
// A matching name can surface history, but cannot authorize a handoff.
export function editorCircuits(state: WorkspaceState, run?: PythonRun) {
  const project = state.editorLink?.project;
  const python = state.language === "python";
  const related = state.programs.filter((program) => {
    if (circuitProject(state, program) !== state.project?.id) return false;
    const origin = program.origin;
    if (!python)
      return (
        origin?.language !== "python" &&
        (program.source === state.source ||
          (!program.experiment && program.name === state.name))
      );
    return (
      origin?.language === "python" &&
      origin.project?.id === project?.id &&
      (project
        ? origin.project?.entry === project.path
        : origin.source === state.source ||
          (!!state.pythonRunId && origin.run_id === state.pythonRunId))
    );
  });
  const matches = related.filter((program) =>
    circuitMatchesSource(state, program),
  );
  const currentRun =
    python &&
    run &&
    run.project?.id === project?.id &&
    pythonResultFreshness(run, state) === "current"
      ? run
      : undefined;
  const fresh =
    currentRun && matches.find((p) => p.origin?.run_id === currentRun.id);
  const current = fresh ?? matches[0];
  const previous = current ? undefined : related[0];
  const unverified =
    previous?.origin?.language === "python" &&
    pythonResultFreshness(previous.origin, state) === "unknown";
  return { run: currentRun, current, fresh, previous, unverified };
}
