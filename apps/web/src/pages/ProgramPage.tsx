import { useLocale } from "../components/Locale";
import { CircuitSources } from "../components/CircuitSources";
import { UIIcon } from "../components/UIIcon";
import { CloseButton } from "../components/CloseButton";
import { ProjectProvenance } from "../components/ProjectProvenance";
import { ExperimentDetails } from "../components/ExperimentDetails";
import { SourceVersion } from "../components/SourceVersion";
import { CodeExample } from "../components/CodeExample";
import { Modal } from "../components/Modal";
import { useEffect, useRef, useState } from "react";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import {
  CircuitCanvas,
  type CircuitSelection,
} from "../components/CircuitCanvas";
import { GateReference } from "../components/GateReference";
import { Separator } from "../components/Separator";
import { useStackedPanels } from "../hooks/useStackedPanels";
import { usePanelSize } from "../hooks/usePanelSize";
import {
  numericParameter,
  parameterValue,
  rawParameter,
} from "../state/circuit-scene";
import { download, exportNotebook } from "../state/exports";

export function ProgramPage({
  state,
  dispatch,
  compile,
  initialGate,
  onUpload,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  compile: () => void;
  initialGate?: number;
  onUpload: () => void;
}) {
  const { t: tr, chinese } = useLocale();
  const emptyHint = chinese ? "请先编译或导入电路" : "Compile or import a circuit first";
  const stacked = useStackedPanels();
  const [selection, setSelection] = useState<CircuitSelection | null>(null),
    [info, setInfo] = useState(() => {
      try {
        return localStorage.getItem("fq-program-info-open-v1") !== "off";
      } catch {
        return true;
      }
    }),
    [focus, setFocus] = useState(false),
    [reference, setReference] = useState<string | null>(null);
  const [sourceView, setSourceView] = useState<"python" | "qasm" | null>(null);
  const changeInfo = (open: boolean) => {
    setInfo(open);
    try {
      localStorage.setItem("fq-program-info-open-v1", open ? "on" : "off");
    } catch {
      /* Keep the current layout usable without storage. */
    }
  };
  const [infoWidth, setInfoWidth] = usePanelSize("programInfo", 300, 230, 500),
    [summaryHeight, setSummaryHeight] = usePanelSize(
      "programSummary",
      290,
      170,
      600,
    );
  const svg = useRef<SVGSVGElement>(null),
    program = state.programs.find((p) => p.id === state.selectedProgramId),
    c = program?.compiled;
  const showInfo = info && !focus && state.runHost !== "program";
  const selectedModule =
    selection && "module" in selection ? selection.module : null;
  const sourceStart = selectedModule?.source_start;
  const sourceEnd = selectedModule?.source_end;
  // App keys this page by program ID so each circuit starts with its own selection.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocus(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  return (
    <div
      className={"fq-program-workspace " + (focus ? "focused" : "")}
      style={{
        gridTemplateColumns:
          showInfo ? `minmax(0,1fr) 6px ${infoWidth}px` : "minmax(0,1fr)",
      }}
    >
      <section className="fq-visualizer">
        <div
          className="fq-toolbar fq-circuit-header"
          aria-label="Circuit actions"
        >
          <span
            className="fq-circuit-name"
            title={program?.name || tr("Quantum Program")}
          >
            {program?.name || tr("Quantum Program")}
          </span>
          {program?.experiment && (
            <small
              className="fq-experiment-time"
              title={`Collected ${new Date(program.experiment.imported_at).toLocaleString()} · ${program.experiment.python_run ? "Python run " + program.experiment.python_run.id : program.id}`}
            >
              {new Date(program.experiment.imported_at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
              {" · "}
              {(program.experiment.python_run?.id || program.id).slice(-8)}
            </small>
          )}
          {program && (
            <button
              onClick={() => dispatch({ type: "navigate", page: "model" })}
              title="Return to your editor draft and reading position"
            >
              {tr("Back to code")}
            </button>
          )}
          <div className="push" />
          <button
            aria-label={tr("Info")}
            aria-pressed={showInfo}
            aria-expanded={showInfo}
            aria-controls="fq-program-info-panel"
            title={
              showInfo ? "Hide program information" : "Show program information"
            }
            onClick={() => {
              setFocus(false);
              if (state.runHost === "program") dispatch({type: "close-run"});
              changeInfo(!showInfo);
            }}
          >
            <UIIcon name="info" size={14} />
            <span className="fq-circuit-action-label">{tr("Info")}</span>
          </button>
          <button aria-label={tr("Gate reference")} title={tr("Gate reference")} onClick={() => setReference("")}>
            <UIIcon name="book" size={14} />
            <span className="fq-circuit-action-label">{tr("Gate reference")}</span>
          </button>
          <button
            disabled={!program}
            className="fq-control-icon"
            title={program ? tr("Download circuit") : emptyHint}
            aria-label={tr("Download circuit")}
            onClick={() =>
              svg.current &&
              download(
                program!.name + ".svg",
                svg.current.outerHTML,
                "image/svg+xml",
              )
            }
          >
            <UIIcon name="download" />
          </button>
          <button
            className="fq-control-icon"
            aria-pressed={focus}
            aria-label="Focus quantum circuit"
            title={focus ? "Restore circuit layout" : "Focus quantum circuit"}
            onClick={() => setFocus(!focus)}
          >
            <UIIcon name={focus ? "restore" : "expand"} />
          </button>
          <button
            className="primary"
            disabled={!program || state.busy}
            title={program ? undefined : emptyHint}
            onClick={() => program && dispatch({ type: "prepare-circuit-run", program })}
          >
            <UIIcon name="play" size={14} />
            {chinese ? "运行配置" : "Run setup"}
          </button>
        </div>
        {c ? (
          <CircuitCanvas
            key={program.id}
            compiled={c}
            initialGate={initialGate}
            zoom={state.zoom}
            onZoom={(zoom) => dispatch({ type: "preferences", zoom })}
            selection={selection}
            onSelect={(next) => {
              setSelection(next);
              // Explicit inspection reveals details without replacing the saved layout choice.
              if (next) setInfo(true);
            }}
            svgRef={svg}
          />
        ) : (
          <div className="fq-empty fq-workspace-empty">
            <svg
              className="fq-circuit-glyph"
              viewBox="0 0 128 54"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              <path d="M3 14h29m24 0h69M3 40h122M85 14v26" />
              <rect x="32" y="2" width="24" height="24" rx="5" />
              <path d="M40 8v12m8-12v12m-8-6h8" />
              <circle cx="85" cy="14" r="3" fill="currentColor" />
              <circle cx="85" cy="40" r="9" />
            </svg>
            <h1>{tr("Quantum Circuit Visualizer")}</h1>
            <p>
              {state.language === "python"
                ? chinese
                  ? "在编辑器运行 Python 并保存电路，或导入 OpenQASM 和 .fqx 文件。"
                  : "Run Python in Editor and save a circuit, or import an OpenQASM or .fqx file."
                : chinese
                  ? "编译当前 OpenQASM 模型，或导入已有电路。"
                  : "Compile the current OpenQASM model or import a saved circuit."}
            </p>
            <div>
              {state.language === "python" ? (
                <button
                  className="primary"
                  onClick={() => dispatch({ type: "navigate", page: "model" })}
                >
                  <UIIcon name="code" size={15} />
                  {tr("Open Python in Editor")}
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={state.busy}
                  onClick={compile}
                >
                  {tr("Compile current model →")}
                </button>
              )}
              <button onClick={onUpload} disabled={state.busy}>
                <UIIcon name="upload" size={15} />
                {chinese ? "导入电路" : "Import circuit"}
              </button>
            </div>
          </div>
        )}
      </section>
      {showInfo && (
        <>
          <Separator
            label="Resize program information"
            reverse
            orientation={stacked ? "horizontal" : "vertical"}
            value={infoWidth}
            onChange={setInfoWidth}
            min={230}
            max={500}
            initial={300}
          />
          <aside
            id="fq-program-info-panel"
            className="fq-program-info"
            style={stacked ? { height: infoWidth + 100 } : undefined}
          >
            <div className="fq-pane-title">
              {tr("Program info")}
              <CloseButton
                label="Collapse program information"
                title="Hide program information"
                onClick={() => changeInfo(false)}
              />
            </div>
            <section
              className="fq-program-summary"
              style={{ height: summaryHeight }}
            >
              {program && c ? (
                <>
                  <h3>{program.name}</h3>
                  <div className="fq-metrics">
                    {[
                      [c.qubits, "QUBITS"],
                      [c.depth, "COMPILED DEPTH"],
                      [c.instructions.length, "COMPILED GATES"],
                    ].map(([value, label]) => (
                      <div key={label}>
                        <b>{value}</b>
                        <small>{label}</small>
                      </div>
                    ))}
                  </div>
                  {program.experiment && (
                    <>
                      {program.experiment.has_result && (
                        <button
                          className="secondary"
                          onClick={() => {
                            dispatch({ type: "job", id: program.id });
                            dispatch({ type: "navigate", page: "jobs" });
                          }}
                        >
                          View saved result →
                        </button>
                      )}
                    </>
                  )}
                  <SourceVersion
                    label={
                      program.origin?.language === "python"
                        ? "Python source snapshot"
                        : program.experiment
                          ? "Saved circuit export"
                          : "Compiled from"
                    }
                    source={program.origin?.source || program.source}
                    language={program.origin?.language || "qasm"}
                    currentSource={state.source}
                    currentLanguage={state.language || "qasm"}
                  />
                  <details className="fq-program-metadata">
                    <summary>Source, files and exports</summary>
                    {program.experiment && (
                      <ExperimentDetails info={program.experiment} />
                    )}
                    <ProjectProvenance
                      project={program.origin?.project}
                      state={state}
                    />
                    <p>
                      {program.experiment ? "Saved with" : tr("Compiler")}{" "}
                      <b>FlagQuantum {c.version}</b>
                    </p>
                    <p>
                      Backend{" "}
                      <b>
                        {c.backend === "test-only"
                          ? "Scripted test adapter"
                          : c.backend === "fqx_archive"
                            ? "Archived experiment"
                            : c.backend === "flagquantum_python"
                              ? "FlagQuantum Python"
                              : "PyTorch CPU"}
                      </b>
                    </p>
                    <button
                      onClick={() =>
                        dispatch({
                          type: "model",
                          model: {
                            name: program.name,
                            source: program.origin?.source || program.source,
                            language: program.origin?.language || "qasm",
                          },
                          preserveDraft: true,
                        })
                      }
                    >
                      {tr("Open source in Editor ↗")}
                    </button>
                    <button
                      className="link"
                      onClick={() =>
                        download(program.name + ".qasm", program.source)
                      }
                    >
                      Download OpenQASM ↓
                    </button>
                    <button
                      className="link"
                      onClick={() =>
                        exportNotebook(program, state.shots, state.seed)
                      }
                    >
                      Export notebook ↓
                    </button>
                  </details>
                </>
              ) : (
                <p>
                  {tr("Program resources and source information appear after compilation.")}
                </p>
              )}
            </section>
            <Separator
              label="Resize program summary and node details"
              orientation="horizontal"
              value={summaryHeight}
              onChange={setSummaryHeight}
              min={170}
              max={600}
              initial={290}
            />
            <section className="fq-node-details">
              <small className="eyebrow">{tr("SELECTED NODE")}</small>
              {selection ? (
                "module" in selection ? (
                  <>
                    <h3>{selection.module.label}</h3>
                    {[
                      ["Gates", selection.module.gate_count],
                      ["Active qubits", selection.module.wires.length],
                      ["Source depth", selection.module.depth],
                      ["Children", selection.module.children.length],
                    ].map(([name, value]) => (
                      <p key={name}>
                        {name}
                        <b>{value}</b>
                      </p>
                    ))}
                    {sourceStart != null && sourceStart > 0 && (
                      <p>
                        Source
                        <b>
                          {sourceEnd != null && sourceEnd > sourceStart
                            ? `Lines ${sourceStart}–${sourceEnd}`
                            : `Line ${sourceStart}`}
                        </b>
                      </p>
                    )}
                    {c && (
                      <CircuitSources
                        compiled={c}
                        ids={selection.module.source_ids}
                      />
                    )}
                    <pre>
                      {JSON.stringify(selection.module.gate_counts, null, 2)}
                    </pre>
                  </>
                ) : "gate" in selection ? (
                  <>
                    <h3>{selection.gate.name.toUpperCase()}</h3>
                    <button
                      className="link"
                      onClick={() =>
                        setReference(selection.gate.name.toLowerCase())
                      }
                    >
                      View gate reference ↗
                    </button>
                    <p>Qubits: {selection.gate.wires.join(", ")}</p>
                    {c && (
                      <CircuitSources
                        compiled={c}
                        ids={selection.gate.source_ids}
                      />
                    )}
                    <p>
                      Source line:{" "}
                      {selection.gate.line || "Not included in this circuit"}
                    </p>
                    {Object.keys(selection.gate.params || {}).length > 0 && (
                      <div className="fq-parameter-details">
                        <h3>Parameters</h3>
                        {Object.entries(selection.gate.params || {}).map(
                          ([name, value]) => (
                            <div key={name}>
                              <p>
                                <b>{name}</b>
                                <span>{parameterValue(value)}</span>
                              </p>
                              <small>
                                Exact
                                {numericParameter(value) !== null
                                  ? " · radians"
                                  : " · expression"}
                              </small>
                              <code>{rawParameter(value)}</code>
                            </div>
                          ),
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <p>Measurement · q{selection.measurement}</p>
                    <button
                      className="link"
                      onClick={() => setReference("measure")}
                    >
                      View measurement reference ↗
                    </button>
                  </>
                )
              ) : (
                <p>
                  {tr("Expand a module with ＋ or select a gate to inspect its operands and source.")}
                </p>
              )}
              {program && (
                <button className="link" onClick={() => setSourceView("qasm")}>
                  View OpenQASM snapshot ↗
                </button>
              )}
              {program?.origin?.language === "python" && (
                <button
                  className="link"
                  onClick={() => setSourceView("python")}
                >
                  View Python snapshot ↗
                </button>
              )}
            </section>
          </aside>
        </>
      )}
      {reference !== null && (
        <GateReference
          initialGate={reference}
          onClose={() => setReference(null)}
        />
      )}
      {sourceView && program && (
        <Modal
          className="fq-attachment-preview"
          label="Circuit source snapshot"
          onClose={() => setSourceView(null)}
        >
          <header>
            <h2>{sourceView === "python" ? "Python" : "OpenQASM"} snapshot</h2>
            <CloseButton
              label="Close source snapshot"
              onClick={() => setSourceView(null)}
            />
          </header>
          <p>
            {program.name} · Read-only snapshot. Your editor draft is unchanged.
          </p>
          <CodeExample
            title={
              sourceView === "python"
                ? "Original Python source"
                : "OpenQASM circuit export"
            }
            code={
              sourceView === "python"
                ? program.origin?.source || ""
                : program.source
            }
            language={sourceView}
            lineNumbers
          />
        </Modal>
      )}
    </div>
  );
}
