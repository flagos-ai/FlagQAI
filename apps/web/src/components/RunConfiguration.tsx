import { circuitMatchesSource } from "../state/compilation-results";
import { ShotPicker } from "./ShotPicker";
import { useSimulatorProfile } from "../hooks/useSimulatorProfile";
import { ExecutionConfiguration } from "./ExecutionConfiguration";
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
  python,
  close,
  backend,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  run: (prepare?: () => Promise<void>) => void;
  python: {
    transport?: string;
    openEnvironment: () => void;
  };
  close: () => void;
  backend: ReturnType<typeof useComputeBackend>;
}) {
  const { t: tr, chinese } = useLocale();
  const hardware =
    backend.targetPreview === "hardware" ? backend.hardware.vendor : undefined;
  const [busy, setBusy] = useState(false);
  const sourceBlockedReason = executionSourceBlockedReason(state);
  const pythonMode =
    !hardware &&
    !state.execution &&
    !state.pendingCircuitId &&
    state.language === "python";
  const simulator = !hardware && !pythonMode;
  const managed = simulator && !!backend.info?.execution;
  const profile = useSimulatorProfile(
    managed ? "simulator" : hardware ? "hardware" : "off",
    backend.refresh,
  );
  const blockedReason =
    sourceBlockedReason || (managed ? "" : backend.runBlockedReason);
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
  const checking = managed
    ? profile.checking
    : backend.checking && !backend.info;
  const unavailable =
    !backend.info || (managed && (profile.error || !profile.available));
  const phase = state.busy
    ? "Submitting"
    : checking
      ? "Checking"
      : unavailable
        ? "Unavailable"
        : !valid
          ? "Check settings"
          : blockedReason || !source.trim()
            ? "Choose a circuit"
            : "Ready";
  const ready = phase === "Ready";
  const status = chinese
    ? {
        Submitting: "提交中",
        Checking: "检测中",
        Unavailable: "设备不可用",
        "Check settings": "请检查参数",
        "Choose a circuit": "请选择电路",
        Ready: "就绪",
      }[phase]
    : phase;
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
            disabled={busy || state.busy}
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
          {savedCircuit && !state.runHost && !circuitMatchesSource(state, savedCircuit) && (
            <p role="status" className="fq-snapshot-notice">
              {chinese
                ? "所选快照与当前源码不匹配或无法核实。运行将使用此快照，不包含编辑器中的新修改。"
                : "This snapshot could not be matched to the editor. Running it uses the saved circuit without your latest edits."}
            </p>
          )}
          {savedCircuit && (
            <section
              className="fq-execution-source"
              aria-label={tr("Execution source")}
            >
              <strong>
                {rerunId
                  ? chinese
                    ? "历史任务"
                    : "Job snapshot"
                  : synthesis || savedCircuit.compiled.synthesis_logical
                    ? chinese
                      ? "综合结果"
                      : "Synthesis result"
                    : chinese
                      ? "已保存电路"
                      : "Saved circuit"}
              </strong>
              <div>
                {savedCircuit.compiled.qubits} qubits ·{" "}
                {chinese ? "深度" : "Depth"} {savedCircuit.compiled.depth} ·{" "}
                {savedCircuit.compiled.instructions.length}{" "}
                {chinese
                  ? "个操作"
                  : savedCircuit.compiled.instructions.length === 1
                    ? "operation"
                    : "operations"}
              </div>
              <details>
                <summary>
                  {chinese ? "查看电路源码" : "View circuit source"}
                </summary>
                <p>
                  {hardware
                    ? "Review uses this saved circuit, independent of the editor draft."
                    : "Run creates a new job from this circuit’s OpenQASM with the current backend and run settings."}
                </p>
                {synthesis && (
                  <>
                    <p>
                      {synthesis.label} · {synthesis.report.resources.basis}
                    </p>
                    <p>
                      To change synthesis constraints, synthesize again from the
                      original Python source.
                    </p>
                  </>
                )}
                <pre>{source}</pre>
              </details>
            </section>
          )}
          {sourceBlockedReason && (
            <p className="fq-run-guidance" role="status">
              {pythonMode
                ? chinese
                  ? "点击编辑器工具栏中的“运行 Python”。设备和采样次数由代码指定。"
                  : "Use Run Python in the editor toolbar. Your script controls the device and shots."
                : hardware && !state.pendingCircuitId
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
        {pythonMode && (
          <div className="ex-environment">
            <span>
              <UIIcon name="server" size={14} /> {python.transport || "Python"}
            </span>
            <button className="link" onClick={python.openEnvironment}>
              {tr("Python environment")}
            </button>
          </div>
        )}
        {(managed || hardware) && (
          <fieldset className="ex-backend" disabled={busy || state.busy}>
            <ExecutionConfiguration
              profile={profile}
              hardware={backend.hardware}
              target={backend.targetPreview}
              busy={busy || state.busy}
            />
          </fieldset>
        )}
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
        {simulator && (
          <section
            className="fq-execution-settings"
            aria-label={tr("Run settings")}
          >
            <ShotPicker
              value={emptyShots ? null : state.shots}
              valid={validShots}
              onChange={(shots) => {
                setEmptyShots(shots === null);
                if (shots !== null) dispatch({ type: "preferences", shots });
              }}
            />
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
        {simulator && <ExecutionBackend backend={backend} profile={profile} />}
      </div>
      {simulator && (
        <footer>
          <div className="ex-readiness" data-ready={ready || undefined}>
            <span>{status}</span>
            <span>
              {managed
                ? [backend.info?.transport, profile.draft.device.toUpperCase()]
                    .filter(Boolean)
                    .join(" · ")
                : backend.label}
            </span>
          </div>
          <button
            className="primary"
            disabled={!ready}
            title={
              blockedReason || (!valid ? tr("Check shots and seed") : undefined)
            }
            onClick={() => run(managed ? profile.prepare : undefined)}
          >
            <UIIcon
              name={state.busy ? "refresh" : "play"}
              className={state.busy ? "fq-ui-busy" : ""}
              size={14}
            />
            {state.busy
              ? tr("Submitting…")
              : chinese
                ? "运行模拟"
                : "Run simulation"}
          </button>
        </footer>
      )}
    </section>
  );
}
