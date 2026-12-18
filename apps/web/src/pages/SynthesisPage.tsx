import { editorCircuits } from "../state/compilation-results";
import { RunContext, type RunBackend } from "../components/RunContext";
import { circuitProject } from "../state/project-session";
import { SynthesisRunSetup } from "../components/SynthesisRunSetup";
import { matchesStudioOutput } from "../state/studio-output";
import { useEffect, useRef } from "react";
import { CircuitPreview } from "../components/ExperimentComparison";
import { CodeExample } from "../components/CodeExample";
import type { PythonWorkspace } from "../hooks/usePythonWorkspace";
import type { Studio } from "../hooks/useSynthesisStudio";
import { useLocale } from "../components/Locale";
import { CircuitResources } from "../components/CircuitResources";
import { SynthesisEvidenceCard } from "../components/SynthesisEvidence";
import { SynthesisStudio } from "../components/SynthesisStudio";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import { UIIcon } from "../components/UIIcon";

export function synthesisSelection(
  state: WorkspaceState,
  studio: Studio,
  py: PythonWorkspace,
) {
  const { input } = studio;
  if (!input.recipe) return editorCircuits(state, py.run);
  const run = py.run?.source === input.source && !py.run.project ? py.run : undefined;
  const matches = state.programs.filter((program) =>
    circuitProject(state, program) === state.project?.id &&
    program.origin?.language === "python" &&
    !program.origin.project &&
    program.origin.source === input.source &&
    matchesStudioOutput(program, input.outputFile),
  );
  const fresh = run && matches.find((p) => p.origin?.run_id === run.id);
  const current = fresh || studio.restoredProgram || matches[0];
  return { run, fresh, current, previous: undefined, unverified: false };
}

export function SynthesisPage({
  backend,
  library,
  state,
  dispatch,
  compile,
  compilingSource,
  inspectGate,
  studio,
  pythonWorkspace: py,
  projectBusy,
}: {
  backend: RunBackend;
  library: React.ReactNode;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  compile: () => void;
  compilingSource: string | null;
  studio: Studio;
  pythonWorkspace: PythonWorkspace;
  projectBusy: boolean;
  inspectGate: (id: string, index: number) => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const menu = useRef<HTMLDivElement>(null);
  const chooser = (
    <>
      <button
        className="fq-program-picker"
        aria-haspopup="dialog"
        popoverTarget="fq-synth-programs"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (menu.current) {
            menu.current.style.left =
              Math.min(rect.left, Math.max(8, window.innerWidth - 388)) + "px";
            menu.current.style.top = rect.bottom + 6 + "px";
          }
        }}
      >
        <UIIcon name="folder" size={15} />
        {cn ? "程序库" : "Programs"}
        <UIIcon name="chevron" size={12} />
      </button>
      <div
        popover="auto"
        id="fq-synth-programs"
        role="dialog"
        aria-label={cn ? "程序库" : "Program library"}
        ref={menu}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest("button"))
            menu.current?.hidePopover();
        }}
      >
        {library}
      </div>
    </>
  );
  const { input } = studio;
  const { python, source, highLevel } = input;
  const { run, fresh, current, previous, unverified } = synthesisSelection(state, studio, py);
  // An edited recipe must not silently run the previous synthesis output.
  const previousInput = useRef(input);
  useEffect(() => {
    const previous = previousInput.current;
    previousInput.current = input;
    if (state.runHost === "synthesis" &&
        (previous.source !== input.source || previous.outputFile !== input.outputFile ||
          (!input.recipe && state.execution?.id !== current?.id))) {
      dispatch({ type: "close-run" });
    }
  }, [input, state.runHost, state.execution, current, dispatch]);
  const active = ["queued", "running"].includes(py.run?.status || "");
  const pending = python && (py.submitting || (active && !!run));
  const failed =
    run && ["failed", "timed_out", "cancelled"].includes(run.status);
  const blocked =
    state.busy ||
    projectBusy ||
    py.submitting ||
    active ||
    (!!py.selectedRunId && py.run?.id !== py.selectedRunId && !py.error);
  const result = current || previous;
  if (input.recipe)
    return (
      <SynthesisStudio
        backend={backend}
        chooser={chooser}
        studio={studio}
        state={state}
        dispatch={dispatch}
        py={py}
        run={run}
        result={current}
        blocked={blocked}
        inspectGate={inspectGate}
      />
    );
  const error = state.error?.source === state.source ? state.error : null;
  const compiling = compilingSource !== null;
  const status = compiling
    ? compilingSource === state.source
      ? "Compiling…"
      : "Compiling another source…"
    : python
      ? pending
        ? run?.status === "queued"
          ? "Queued…"
          : "Running Python…"
        : failed
          ? "Run " + run.status.replace("_", " ")
          : active
            ? "Another Python task is running"
            : run?.status === "completed" && !fresh
              ? "Script completed"
              : current
                ? "Saved circuit available"
                : "Ready to run Python"
      : error
        ? "Compilation failed"
        : current
          ? current.experiment
            ? "Saved circuit available"
            : "Compiled"
          : state.busy
            ? "Another operation is in progress"
            : "Ready to compile";
  const openCircuit = () => {
    if (!result) return;
    dispatch({ type: "open-circuit", program: result });
  };
  const openModel = () => dispatch({ type: "navigate", page: "model" });
  return (
    <section
      className="fq-synthesis fq-synthesis-compact fq-linked-synthesis"
      aria-label="Synthesis workspace"
    >
      <div className="fq-toolbar fq-synthesis-toolbar">
        {chooser}
        <span className="fq-synthesis-identity">
          <strong title={input.name}>{input.name}</strong>
          <small>
            {highLevel ? "FlagQuantum Synth" : python ? "Python" : "OpenQASM"}
          </small>
        </span>
        <button onClick={openModel}>
          {tr(python ? "Open Python in Editor" : "Open Editor")}
        </button>
        {pending && run && active ? (
          <button disabled={py.stopping} onClick={() => void py.cancel()}>
            <UIIcon name="stop" size={14} />
            {py.stopping ? tr("Stopping…") : tr("Stop")}
          </button>
        ) : (
          <button
            className="primary"
            disabled={python ? blocked || !source.trim() : state.busy}
            onClick={() => {
              if (!python) compile();
              else void py.start(false);
            }}
          >
            <UIIcon
              name={compiling || pending ? "refresh" : "play"}
              className={compiling || pending ? "fq-ui-busy" : ""}
              size={14}
            />
            {python
              ? cn
                ? "运行完整脚本"
                : "Run full script"
              : compiling
                ? tr("Compiling…")
                : tr("Compile model →")}
          </button>
        )}
        <SynthesisRunSetup program={current} blocked={blocked} dispatch={dispatch} />
      </div>
      <div className="fq-synthesis-content">
        <div className="fq-synth-state">
          <div
            role="status"
            aria-label={tr("Compilation status")}
            className={
              "fq-synthesis-status " +
              (compiling || pending
                ? "working"
                : failed || (!python && error)
                  ? "failed"
                  : current
                    ? "completed"
                    : "ready")
            }
          >
            <UIIcon
              name={
                compiling || pending
                  ? "refresh"
                  : failed || (!python && error)
                    ? "info"
                    : current
                      ? "check"
                      : "circuit"
              }
              size={15}
            />
            <strong>{tr(status)}</strong>
          </div>
          <RunContext
            backend={backend}
            previous={!!previous}
            unverified={unverified}
            script={python && !state.runHost ? py.environment?.transport ?? "" : undefined}
          >
            {state.runHost && state.execution && <span>{state.execution.name}</span>}
          </RunContext>
          {fresh && !pending && (
            <span>
              {run?.experiments?.map((e) => e.filename).join(" · ")}
              {run?.elapsed_seconds !== undefined &&
                " · " + run.elapsed_seconds.toFixed(2) + " s"}
            </span>
          )}
          {python && (!fresh || pending) && (
            <span>
              {cn
                ? "执行当前文件的全部代码，包括其中的仿真。"
                : "Executes the entire file, including any simulation calls."}
            </span>
          )}
        </div>
        {error && !python && !compiling && (
          <p className="fq-diagnostic error" role="alert">
            {error.message}{" "}
            <button className="link" onClick={openModel}>{tr("Edit source")}</button>
          </p>
        )}
        {python && py.error && (
          <p role="alert" className="fq-diagnostic error">
            {py.error}
          </p>
        )}
        {run && (run.error || run.collection_errors?.length) ? (
          <p className="fq-diagnostic error" role="alert">
            {run.error ||
              run.collection_errors?.map((e) => e.message).join(" ")}
          </p>
        ) : null}
        {run?.status === "completed" &&
          !fresh &&
          !run.experiments?.length &&
          !run.artifact && (
            <p className="fq-synthesis-hint">
              {tr("No circuit was saved. Use fq.save(\"circuit.fqx\", program.execution) for a synthesized program.")}
            </p>
          )}
        {run && current && !fresh && (
          <p className="fq-synthesis-hint">
            {tr("Showing a previously saved circuit for this source.")}
          </p>
        )}
        {run && !!run.logs?.length && (
          <details
            className="fq-synth-output"
            open={!!failed || (!current && !pending)}
          >
            <summary>{tr("Python output")}</summary>
            <pre>{run.logs.map((l) => l.text).join("")}</pre>
          </details>
        )}
        {result && (
          <section
            className={"fq-synthesis-result " + (previous ? "previous" : "")}
            aria-label={
              previous ? tr("Previous compilation") : tr("Compilation result")
            }
          >
            <header>
              <div>
                <h2>
                  {previous ? tr("Previous compilation") : tr("Circuit resources")}
                </h2>
                <small>
                  {result.name} · {new Date(result.created).toLocaleString()}
                </small>
              </div>
              <button onClick={openCircuit}>
                {previous ? tr("View previous circuit") : tr("Open circuit")}{" "}
                <UIIcon name="arrow" size={14} />
              </button>
            </header>
            {previous && (
              <p className="fq-synthesis-stale">
                {unverified
                  ? cn ? "无法核实项目依赖，请重新运行脚本。" : "Project dependencies could not be verified. Run the script again."
                  : python
                    ? cn ? "源码或依赖已更改，请重新运行脚本。" : "Source or dependencies changed. Run the script again."
                    : cn ? "源码已修改，请重新编译。" : "Source differs from the current model. These resources belong to the previous compilation."}
              </p>
            )}
            {compiling && (
              <p className="fq-synthesis-stale">
                {tr("Showing the saved circuit while compilation is in progress.")}
              </p>
            )}
            {error && !python && !compiling && (
              <p className="fq-synthesis-stale">
                {tr("These are saved resources. The latest compilation failed.")}
              </p>
            )}
            <CircuitResources
              key={result.id}
              result={result}
              inspectGate={inspectGate}
              programs={state.programs}
            >
              {python &&
                result.compiled.qubits <= 32 &&
                result.compiled.instructions.length > 0 && (
                  <CircuitPreview
                    program={result}
                    compact
                    inspect
                    changed={new Set()}
                    onOpen={openCircuit}
                  />
                )}
            </CircuitResources>
            <small>FlagQuantum {result.compiled.version}</small>
          </section>
        )}
        {current && <SynthesisEvidenceCard program={current} />}
        {result ? (
          <details className="fq-synth-output">
            <summary>{cn ? "查看输入源码" : "View input source"}</summary>
            <CodeExample
              title={input.name}
              code={source}
              language={python ? "python" : "qasm"}
              lineNumbers
            />
          </details>
        ) : (
          <div className="fq-synth-source">
            <CodeExample
              title={cn ? "当前源码" : "Current source"}
              code={source}
              language={python ? "python" : "qasm"}
              lineNumbers
            />
          </div>
        )}
      </div>
    </section>
  );
}
