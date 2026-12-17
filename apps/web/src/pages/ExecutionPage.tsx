import { QuafuExecution } from "../components/QuafuExecution";
import type { useComputeBackend } from "../hooks/useComputeBackend";
import { ExecutionBackend } from "../components/ExecutionBackend";
import { Separator } from "../components/Separator";
import { usePanelSize } from "../hooks/usePanelSize";
import { ExecutionSource } from "../components/ExecutionSource";
import "./execution.css";
import { useLocale } from "../components/Locale";
import { ExecutionCircuit } from "../components/ExecutionCircuit";
import { executionSourceBlockedReason } from "../state/execution-source";
import { useEffect, useMemo, useState } from "react";
import { UIIcon } from "../components/UIIcon";
import { programSynthesis } from "../state/synthesis-evidence";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
export function ExecutionPage({
  state,
  dispatch,
  run,
  runBlockedReason,
  backend,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  run: () => void;
  runBlockedReason?: string;
  backend: ReturnType<typeof useComputeBackend>;
}) {
  const { t: tr, chinese } = useLocale();
  const hardware =
    backend.targetPreview === "hardware" ? backend.hardware.vendor : undefined;
  const [width, resize] = usePanelSize("execution", 320, 288, 480);
  const [hidden, collapse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const sourceBlockedReason = executionSourceBlockedReason(state);
  const blockedReason = sourceBlockedReason || runBlockedReason;
  const savedCircuit = state.execution;
  const synthesis = useMemo(
    () => savedCircuit && programSynthesis(savedCircuit),
    [savedCircuit],
  );
  const [hardwareDraft, setHardwareDraft] = useState<string>();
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
  return (
    <section
      className="fq-execution fq-execution-compact"
      aria-label={tr("Execution configuration")}
    >
      <div className="ex-bar">
        <div role="group" aria-label="Execution target" className="ex-modes">
          {(["simulator", "hardware"] as const).map((mode) => (
            <button
              key={mode}
              disabled={busy}
              aria-pressed={backend.targetPreview === mode}
              onClick={() => {
                backend.setTargetPreview(mode);
                collapse(false);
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
        {!hardware && (
          <button
            className="ex-jobs"
            onClick={() => dispatch({ type: "navigate", page: "jobs" })}
          >
            {chinese ? "模拟任务" : "Simulator jobs"} ↗
          </button>
        )}
        <button
          className="ex-configuration-toggle"
          aria-expanded={!hidden}
          aria-label={tr("Toggle configuration")}
          title={tr("Toggle configuration")}
          onClick={() => collapse(!hidden)}
        >
          <UIIcon name="settings" size={16} />
          {chinese ? "配置" : "Configuration"}
        </button>
      </div>
      <div
        className="ex-layout"
        role="region"
        aria-label={hardware?.id === "quafu" ? "QUAFU" : "Execution workspace"}
        data-hidden={hidden}
        style={{ "--inspector": width + "px" } as React.CSSProperties}
      >
        <div className="ex-work">
          {hardware ? (
            hardware.id === "quafu" ? (
              <QuafuExecution
                slot={slot}
                setWorking={setBusy}
                draft={hardwareDraft}
                edit={setHardwareDraft}
                initialQasm={state.language === "qasm" ? state.source : ""}
                compiled={savedCircuit}
              />
            ) : (
              <div className="ex-unavailable">
                <h2>{hardware.label}</h2>
                <p>{hardware.workload}</p>
                <p role="status">
                  {chinese
                    ? "暂不支持向该平台提交真机任务"
                    : "Hardware submission unavailable"}
                </p>
              </div>
            )
          ) : (
            <>
              <div className="ex-title">
                <ExecutionCircuit state={state} dispatch={dispatch} />
              </div>
              {blockedReason && (
                <p role="status" className="fq-run-guidance">
                  <UIIcon name="info" size={16} />
                  <span>{blockedReason}</span>
                  {sourceBlockedReason && (
                    <button
                      className="link"
                      onClick={() =>
                        dispatch({ type: "navigate", page: "model" })
                      }
                    >
                      {tr("Open Model")}
                    </button>
                  )}
                </p>
              )}
              {savedCircuit && (
                <section
                  className="fq-execution-source"
                  aria-label={tr("Execution source")}
                >
                  <p>
                    Run creates a new job from this circuit’s OpenQASM with the
                    current backend and run settings.
                  </p>
                  {synthesis && (
                    <p>
                      To change synthesis constraints, synthesize again from the
                      original Python source.
                    </p>
                  )}
                </section>
              )}

              <ExecutionSource
                source={savedCircuit?.source ?? state.source}
                program={savedCircuit}
                language={savedCircuit ? "qasm" : (state.language ?? "qasm")}
              />
              {state.error && (
                <p className="fq-diagnostic error" role="alert">
                  {state.error.message}
                </p>
              )}
            </>
          )}
        </div>
        <Separator
          reverse
          label="Resize configuration"
          value={width}
          onChange={resize}
          min={288}
          max={480}
          initial={320}
        />
        <aside className="ex-inspector" aria-label={tr("Configuration")}>
          <div className="ex-scroll">
            <fieldset className="ex-backend" disabled={!!hardware && busy}>
              <ExecutionBackend
                backend={backend}
                busy={busy}
                setBusy={setBusy}
              />
            </fieldset>
            <div ref={setSlot} />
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
                    {!validSeed &&
                      "Enter a whole-number seed (0–2,147,483,647)."}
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
                disabled={state.busy || !valid || !!blockedReason}
                title={
                  blockedReason ||
                  (!valid ? tr("Check shots and seed") : undefined)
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
        </aside>
      </div>
    </section>
  );
}
