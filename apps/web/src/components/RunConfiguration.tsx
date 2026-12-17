import { QuafuExecution, bellSource } from "./QuafuExecution";
import type { useComputeBackend } from "../hooks/useComputeBackend";
import { ExecutionBackend } from "./ExecutionBackend";
import "./run-configuration.css";
import { useLocale } from "./Locale";
import { ExecutionCircuit } from "./ExecutionCircuit";
import { executionSourceBlockedReason } from "../state/execution-source";
import { useEffect, useMemo, useState } from "react";
import { UIIcon } from "./UIIcon";
import { programSynthesis } from "../state/synthesis-evidence";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
export function RunConfiguration({
  state,
  dispatch,
  run,
  close,
  backend,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  run: () => void;
  close: () => void;
  backend: ReturnType<typeof useComputeBackend>;
}) {
  const { t: tr, chinese } = useLocale();
  const hardware =
    backend.targetPreview === "hardware" ? backend.hardware.vendor : undefined;
  const [busy, setBusy] = useState(false);
  const sourceBlockedReason = executionSourceBlockedReason(state);
  const blockedReason = sourceBlockedReason || backend.runBlockedReason;
  const savedCircuit = state.execution;
  // A rerun from Jobs always starts on the simulator.
  const rerunId = savedCircuit?.id.startsWith("job-circuit:")
    ? savedCircuit.id
    : undefined;
  const { setTargetPreview } = backend;
  useEffect(() => {
    if (rerunId) setTargetPreview("simulator");
  }, [rerunId, setTargetPreview]);
  const synthesis = useMemo(
    () => savedCircuit && programSynthesis(savedCircuit),
    [savedCircuit],
  );
  const [emptySeed, setEmptySeed] = useState(false);
  const [emptyShots, setEmptyShots] = useState(false);
  const validSeed =
    !emptySeed &&
    Number.isInteger(state.seed) &&
    state.seed >= 0 &&
    state.seed <= 2147483647;
  const validShots =
    !emptyShots &&
    Number.isInteger(state.shots) &&
    state.shots >= 1 &&
    state.shots <= 100000;
  const valid = validShots && validSeed;
  const [advanced, setAdvanced] = useState(() => {
    try {
      return (
        !validSeed || localStorage.getItem("fq-execution-advanced-v1") === "on"
      );
    } catch {
      return !validSeed;
    }
  });
  useEffect(() => {
    if (!validSeed) setAdvanced(true);
  }, [validSeed]);
  const source = state.pendingCircuitId
    ? ""
    : (savedCircuit?.source ??
      (state.language === "python" ? "" : state.source));
  return (
    <section
      className="ex-inspector"
      aria-label={tr("Execution configuration")}
    >
      <header className="ex-heading">
        <strong>{chinese ? "运行配置" : "Run configuration"}</strong>
        <button
          className="fq-control-icon"
          aria-label={chinese ? "关闭运行配置" : "Close run configuration"}
          onClick={close}
        >
          <UIIcon name="close" size={15} />
        </button>
      </header>
      <div role="group" aria-label="Execution target" className="ex-modes">
        {(["simulator", "hardware"] as const).map((mode) => (
          <button
            key={mode}
            disabled={busy}
            aria-pressed={backend.targetPreview === mode}
            onClick={() => {
              backend.setTargetPreview(mode);
            }}
          >
            <UIIcon
              name={mode === "hardware" ? "circuit" : "server"}
              size={15}
            />
            {mode === "hardware" ? "Real QPU" : "Simulator"}
          </button>
        ))}
      </div>

      <div className="ex-scroll">
        <div className="ex-source">
          <ExecutionCircuit state={state} dispatch={dispatch} />
          {savedCircuit && (
            <section
              className="fq-execution-source"
              aria-label={tr("Execution source")}
            >
              <p>
                {hardware
                  ? "Review uses this saved circuit, independent of the editor draft."
                  : "Run creates a new job from this circuit’s OpenQASM with the current backend and run settings."}
              </p>
              {synthesis && (
                <p>
                  To change synthesis constraints, synthesize again from the
                  original Python source.
                </p>
              )}
              <details>
                <summary>
                  {chinese ? "查看电路源码" : "View circuit source"} ·{" "}
                  {savedCircuit.compiled.qubits} qubits
                </summary>
                <pre>{source}</pre>
              </details>
            </section>
          )}
          {sourceBlockedReason && (
            <p className="fq-run-guidance" role="status">
              {hardware && !state.pendingCircuitId
                ? chinese
                  ? "切换到 OpenQASM 或选择已保存的电路。"
                  : "Switch to OpenQASM or choose a saved circuit."
                : sourceBlockedReason}
            </p>
          )}
          {!savedCircuit &&
            !state.pendingCircuitId &&
            state.language !== "python" &&
            !source && (
              <button
                className="link"
                onClick={() => dispatch({ type: "edit", source: bellSource })}
              >
                {chinese ? "加载贝尔态示例" : "Load Bell example"}
              </button>
            )}
        </div>
        <fieldset className="ex-backend" disabled={!!hardware && busy}>
          <ExecutionBackend backend={backend} busy={busy} setBusy={setBusy} />
        </fieldset>
        {hardware &&
          (hardware.id === "quafu" ? (
            <QuafuExecution setWorking={setBusy} qasm={source} />
          ) : (
            <p className="ex-unavailable" role="status">
              {hardware.label} ·{" "}
              {chinese ? "暂不支持真机提交" : "Hardware submission unavailable"}
            </p>
          ))}
        {!hardware && !sourceBlockedReason && blockedReason && (
          <p role="status" className="ex-unavailable">
            {blockedReason}
          </p>
        )}
        {state.error && savedCircuit && (
          <p role="alert" className="ex-unavailable">
            {state.error.message}
          </p>
        )}
        {!hardware && (
          <section
            className="fq-panel fq-execution-settings"
            aria-label={tr("Run settings")}
          >
            <div className="fq-form-grid fq-execution-common">
              <label>
                {tr("Num Shots")}
                <input
                  type="number"
                  min={1}
                  max={100000}
                  aria-invalid={!validShots}
                  value={emptyShots ? "" : state.shots}
                  onChange={(e) => {
                    const value = e.currentTarget.valueAsNumber;
                    setEmptyShots(!Number.isFinite(value));
                    if (Number.isFinite(value))
                      dispatch({ type: "preferences", shots: value });
                  }}
                />
              </label>
              <div
                className="fq-shot-presets"
                role="group"
                aria-label="Shot presets"
              >
                {[128, 1024, 2048, 8192].map((n) => (
                  <button
                    key={n}
                    aria-pressed={!emptyShots && state.shots === n}
                    onClick={() => {
                      setEmptyShots(false);
                      dispatch({ type: "preferences", shots: n });
                    }}
                  >
                    {n.toLocaleString("en-US")}
                  </button>
                ))}
              </div>
              <label>
                {tr("Job Name")}
                <input
                  value={state.jobName}
                  placeholder={savedCircuit?.name || state.name}
                  onChange={(e) =>
                    dispatch({
                      type: "preferences",
                      jobName: e.target.value,
                    })
                  }
                />
              </label>
            </div>
            <details className="fq-execution-advanced" open={advanced}>
              <summary
                onClick={(event) => {
                  event.preventDefault();
                  const open = !advanced || !validSeed;
                  setAdvanced(open);
                  try {
                    localStorage.setItem(
                      "fq-execution-advanced-v1",
                      open ? "on" : "off",
                    );
                  } catch {
                    /* Keep local controls usable without storage. */
                  }
                }}
              >
                {tr("Advanced options")}{" "}
                <span>
                  {tr("Seed")} {emptySeed ? "—" : state.seed}
                </span>
              </summary>
              <div className="fq-execution-advanced-fields">
                <label>
                  {tr("Random Seed")}
                  <input
                    type="number"
                    min={0}
                    max={2147483647}
                    aria-invalid={!validSeed}
                    value={emptySeed ? "" : state.seed}
                    onChange={(e) => {
                      const value = e.currentTarget.valueAsNumber;
                      setEmptySeed(!Number.isFinite(value));
                      if (Number.isFinite(value))
                        dispatch({ type: "preferences", seed: value });
                    }}
                  />
                </label>
                <p>
                  Use the same seed and settings to reproduce a sampled run.
                </p>
              </div>
            </details>
            {!valid && (
              <p role="alert">
                {!validShots && "Enter whole-number shots (1–100,000). "}
                {!validSeed && "Enter a whole-number seed (0–2,147,483,647)."}
              </p>
            )}
          </section>
        )}
      </div>
      {!hardware && (
        <footer>
          <span>{backend.label}</span>{" "}
          <button
            className="primary"
            disabled={state.busy || !valid || !!blockedReason || !source.trim()}
            title={
              blockedReason || (!valid ? tr("Check shots and seed") : undefined)
            }
            onClick={run}
          >
            <UIIcon
              name={state.busy ? "refresh" : "play"}
              className={state.busy ? "fq-ui-busy" : ""}
              size={14}
            />
            {state.busy ? tr("Submitting…") : tr("Run")}
          </button>
        </footer>
      )}
    </section>
  );
}
