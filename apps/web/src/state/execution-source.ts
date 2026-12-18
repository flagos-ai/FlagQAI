import type { WorkspaceState } from "../contracts/quantum-workspace";

export function executionSourceBlockedReason(
  state: Pick<WorkspaceState, "execution" | "language" | "pendingCircuitId">,
) {
  if (state.pendingCircuitId)
    return "The previous circuit is unavailable. Wait for it to load or choose another circuit.";
  return !state.execution && state.language === "python"
    ? "Choose a saved circuit to run here, or use Run Python in Editor for the current draft."
    : "";
}
