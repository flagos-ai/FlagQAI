import type { ProgramSnapshot } from "../contracts/quantum-workspace";

// A layout search can compile many candidates in one run. Only the explicit
// winner belongs to its reported placement. Editor scripts may use auto-capture.
export function matchesStudioOutput(
  program: ProgramSnapshot,
  outputFile?: string,
) {
  if (!outputFile) return true;
  const info = program.experiment;
  return (
    info?.filename === outputFile &&
    info.python_run?.capture_method !== "automatic" &&
    (!info.python_run?.task_path || info.python_run.task_path === outputFile)
  );
}
