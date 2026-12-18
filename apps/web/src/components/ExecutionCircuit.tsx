import { useLocale } from "./Locale";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";

export function ExecutionCircuit({
  state,
  dispatch,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const { chinese } = useLocale();
  if (state.runHost && state.execution) {
    const { name, id } = state.execution;
    return (
      <div className="fq-execution-circuit">
        <span>{chinese ? "来源" : "Source"}</span>
        <strong title={name} data-circuit-id={id} className="ex-snapshot-name">
          {name}
        </strong>
      </div>
    );
  }
  const programs =
    state.execution &&
    !state.programs.some((program) => program.id === state.execution!.id)
      ? [state.execution, ...state.programs]
      : state.programs;
  return (
    <label className="fq-execution-circuit">
      {chinese ? "来源" : "Source"}
      <select
        aria-label="Execution circuit"
        value={state.pendingCircuitId || state.execution?.id || ""}
        disabled={state.busy || !!state.runHost}
        onChange={(event) =>
          dispatch({
            type: "execution-circuit",
            id: event.target.value || null,
          })
        }
      >
        {state.pendingCircuitId && (
          <option disabled value={state.pendingCircuitId}>
            Previous circuit unavailable
          </option>
        )}
        {!state.runHost && (
          <optgroup label="Current draft">
            <option value="">
              {chinese ? "当前编辑器" : "Current editor"} · {state.name} ·{" "}
              {state.language === "python" ? "Python" : "OpenQASM"}
            </option>
          </optgroup>
        )}
        {!!programs.length && (
          <optgroup label="Saved circuits">
            {programs.map((program) => (
              <option key={program.id} value={program.id}>
                {program.name} · {program.compiled.qubits} qubits ·{" "}
                {program.id.startsWith("job-circuit:")
                  ? "Job " + program.id.slice(-8)
                  : new Date(program.created).toLocaleString()}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}
