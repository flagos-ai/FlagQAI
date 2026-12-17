import { useLocale } from "./Locale";
import { parameterValue } from "../state/circuit-scene";
import { OperationBar } from "./OperationBar";
import { SynthesisCanvas, type TraceBinding } from "./SynthesisCanvas";
import { CircuitSources } from "./CircuitSources";
import { SynthesisComparison } from "./SynthesisEvidence";
import { programSynthesis } from "../state/synthesis-evidence";
import { ComparisonFindings } from "./ComparisonFindings";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  listExperiments,
  readExperiment,
  experimentFileURL,
} from "../api/experiments";
import type {
  ExperimentImport,
  ProgramSnapshot,
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
import {
  compareDistributions,
  comparisonMeasurements,
  measurementCompatibility,
  circuitDifference,
  formatComparisonDelta,
} from "../state/experiment-comparison";
import { GateSymbol, MeasurementSymbol } from "./CircuitSymbols";
import { UIIcon } from "./UIIcon";
import { ResearchMetricComparison } from "./ResearchMetricComparison";

export function CircuitPreview({
  program,
  changed,
  onOpen,
  compact = false,
  inspect = false,
  trace = false,
  binding,
}: {
  compact?: boolean;
  inspect?: boolean;
  trace?: boolean;
  binding?: TraceBinding;
  program: ProgramSnapshot;
  changed: Set<number>;
  onOpen: () => void;
}) {
  const { chinese: cn } = useLocale();
  const [local, setLocal] = useState<number | undefined>(trace ? 0 : undefined);
  const selected = binding ? binding.index : local;
  const setSelected = binding?.select ?? setLocal;
  const [debug, setDebug] = useState(false);
  const [playing, setPlaying] = useState(false);
  const all = program.compiled.instructions;
  const cursor = selected ?? 0;
  // Only the compact comparison cards use a truncated sample.
  const gates = binding ? [] : all.slice(0, 16);
  useEffect(() => {
    if (binding?.line !== undefined) setPlaying(false);
  }, [binding?.line]);
  useEffect(() => {
    if (!playing) return;
    if (cursor >= all.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setSelected(cursor + 1), 720);
    return () => clearTimeout(timer);
  }, [playing, cursor, all.length, binding?.line]);
  const wires = program.compiled.qubits,
    width = Math.max(300, 100 + gates.length * 66),
    rowGap = compact ? 56 : 76,
    height = (compact ? 28 : 32) + wires * rowGap;
  const y = (wire: number) => (compact ? 34 : 42) + wire * rowGap;
  const selectedGate =
    inspect && selected !== undefined ? all[selected] : undefined;
  const select = (index: number) => {
    setPlaying(false);
    if (inspect) setSelected(index);
    else onOpen();
  };
  return (
    <div className={"fq-compare-circuit" + (compact ? " is-compact" : "")}>
      {binding ? (
        <SynthesisCanvas
          compiled={program.compiled}
          debug={debug}
          binding={{
            ...binding,
            select,
            selectOperation: (i) => {
              setPlaying(false);
              binding.selectOperation(i);
            },
          }}
          stop={() => {
            setDebug(false);
            setPlaying(false);
          }}
        />
      ) : (
        <div
          className="fq-preview-viewport"
          role="region"
          tabIndex={0}
          aria-label={program.name + " circuit preview viewport"}
        >
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            role="group"
            aria-label={program.name + " circuit preview"}
          >
            {Array.from({ length: wires }, (_, wire) => (
              <g key={wire}>
                <text x={12} y={y(wire) + 4} fill="#aeb5c0" fontSize={11}>
                  q{wire}
                </text>
                <line
                  x1={40}
                  x2={width - 12}
                  y1={y(wire)}
                  y2={y(wire)}
                  stroke={
                    trace && selectedGate?.wires.includes(wire)
                      ? "var(--mark)"
                      : "#737985"
                  }
                  strokeWidth={1}
                />
              </g>
            ))}
            {gates.map((gate, position) => {
              const index = position;
              if (
                !gate.wires.length ||
                gate.wires.some((wire) => wire >= wires)
              )
                return null;
              const x = 70 + position * 66;
              return (
                <g key={index}>
                  {changed.has(index) && (
                    <rect
                      x={x - 25}
                      y={Math.min(...gate.wires.map(y)) - 27}
                      width={50}
                      height={
                        Math.max(...gate.wires.map(y)) -
                        Math.min(...gate.wires.map(y)) +
                        54
                      }
                      rx={8}
                      fill="none"
                      stroke="#7cc9ff"
                      strokeDasharray="3 3"
                    />
                  )}
                  {gate.name.toLowerCase() === "measure" ? (
                    gate.wires.map((wire) => (
                      <MeasurementSymbol
                        key={wire}
                        x={x}
                        y={y(wire)}
                        label={"q" + wire}
                        wires={[wire]}
                        onSelect={() => select(index)}
                        selected={inspect && selected === index}
                      />
                    ))
                  ) : (
                    <GateSymbol
                      gate={gate}
                      index={index}
                      x={x}
                      width={54}
                      y={y}
                      bus={false}
                      onSelect={() => select(index)}
                      selected={inspect && selected === index}
                    />
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
      {trace && binding && all.length > 0 && (
        <OperationBar
          operations={binding.operations}
          position={binding.position}
          choose={(index) => {
            setPlaying(false);
            binding.selectOperation(index);
          }}
          debug={debug}
          toggle={() => {
            setPlaying(false);
            if (!debug && binding.level === "semantic")
              binding.switchLevel("physical");
            setDebug(!debug);
          }}
        />
      )}
      {trace && debug && all.length > 0 && (
        <div className="fq-trace">
          <button
            disabled={all.length < 2}
            aria-label={playing ? "Pause gate sequence" : "Play gate sequence"}
            onClick={() => {
              if (
                !playing &&
                (cursor === all.length - 1 || selected === undefined)
              )
                setSelected(0);
              setPlaying(!playing);
            }}
          >
            {playing ? "Ⅱ" : <UIIcon name="play" size={15} />}
          </button>
          <button
            disabled={!cursor}
            aria-label="Previous gate"
            onClick={() => select(cursor - 1)}
          >
            <UIIcon name="chevron" size={14} />
          </button>
          <button
            disabled={cursor === all.length - 1}
            aria-label="Next gate"
            onClick={() => select(cursor + 1)}
          >
            <UIIcon name="chevron" size={14} />
          </button>
          <input
            type="range"
            min={1}
            max={all.length}
            value={cursor + 1}
            aria-label="Gate position"
            onChange={(e) => select(+e.target.value - 1)}
          />
          <output>
            {cn ? "门" : "Gate"} {selected === undefined ? "–" : cursor + 1} /{" "}
            {all.length}
          </output>
        </div>
      )}
      {(!trace || debug) && selected !== undefined && selectedGate && (
        <div className="fq-preview-gate-details">
          <p role="status">
            {selectedGate.name.toUpperCase()} · Gate {selected + 1} · Qubits{" "}
            {selectedGate.wires.join(", ")}
            {selectedGate.generated === "routing"
              ? cn
                ? " · 编译器路由"
                : " · Routing"
              : selectedGate.generated === "input_preparation"
                ? cn
                  ? " · 输入态准备"
                  : " · Input preparation"
                : null}
          </p>
          {Object.entries(selectedGate.params || {}).map(([name, value]) => (
            <p key={name}>
              {name} = <code>{parameterValue(value)}</code>
            </p>
          ))}
          <CircuitSources
            compiled={program.compiled}
            ids={selectedGate.source_ids}
            offset={binding?.offset}
          />
        </div>
      )}
      {!trace && (all.length > 16 || wires > 6) && (
        <small className="fq-preview-caption">
          {all.length > 16
            ? `First ${gates.length} of ${all.length} operations`
            : `${all.length} operations`}
          {" · "}all {wires} qubits. Scroll to inspect the preview.
        </small>
      )}
    </div>
  );
}
function ComparisonStates({
  rows,
}: {
  rows: NonNullable<ReturnType<typeof compareDistributions>>["rows"];
}) {
  const { t: tr } = useLocale();
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<"change" | "state">("change");
  const ordered =
    sort === "state"
      ? [...rows].sort(
          (a, b) =>
            a.state.localeCompare(b.state, undefined, { numeric: true }) ||
            a.keyType.localeCompare(b.keyType),
        )
      : rows;
  const lastPage = Math.max(0, Math.ceil(ordered.length / 32) - 1);
  const currentPage = Math.min(page, lastPage);
  const tableViewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (tableViewport.current) tableViewport.current.scrollTop = 0;
  }, [currentPage, sort]);
  const entries = ordered.slice(currentPage * 32, (currentPage + 1) * 32);
  return (
    <>
      {rows.length > 8 && (
        <div className="fq-job-chart-controls">
          <label>
            {tr("Sort")}{" "}
            <select
              aria-label="Sort compared states"
              value={sort}
              onChange={(event) => {
                setSort(event.target.value as typeof sort);
                setPage(0);
              }}
            >
              <option value="change">Largest change</option>
              <option value="state">{tr("State")}</option>
            </select>
          </label>
        </div>
      )}
      <div className="fq-job-table-scroll" ref={tableViewport}>
        <table>
          <caption className="fq-sr-only">Compared state probabilities</caption>
          <thead>
            <tr>
              <th>{tr("State")}</th>
              <th>A</th>
              <th>B</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((row) => (
              <tr key={row.keyType + row.state}>
                <td>
                  {row.state}
                  {row.keyType === "integer" ? " (int)" : ""}
                </td>
                <td>{(row.pa * 100).toFixed(1)}%</td>
                <td>{(row.pb * 100).toFixed(1)}%</td>
                <td>{formatComparisonDelta(row.delta)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="fq-job-chart-footer">
        <span role="status" aria-label="Compared state range">
          {rows.length > 32
            ? `Showing ${currentPage * 32 + 1}–${Math.min((currentPage + 1) * 32, rows.length)} of ${rows.length} compared states`
            : `${rows.length} compared ${rows.length === 1 ? "state" : "states"}`}{" "}
          · {sort === "change" ? "largest change first" : "state order"}
        </span>
        {rows.length > 32 && (
          <div>
            <button
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              {tr("Previous")}
            </button>
            <button
              disabled={currentPage === lastPage}
              onClick={() => setPage(currentPage + 1)}
            >
              {tr("Next")}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

export function ExperimentComparison({
  state,
  dispatch,
}: {
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const pair = state.comparison!;
  const [records, setRecords] = useState<ExperimentImport[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const [expandedPreviews, setExpandedPreviews] = useState(() => {
    try {
      return localStorage.getItem("fq-comparison-previews-v1") === "expanded";
    } catch {
      return false;
    }
  });
  const togglePreviews = () => {
    const next = !expandedPreviews;
    setExpandedPreviews(next);
    try {
      localStorage.setItem(
        "fq-comparison-previews-v1",
        next ? "expanded" : "compact",
      );
    } catch {
      /* Keep the current comparison usable without storage. */
    }
  };
  const [retry, setRetry] = useState(0);
  const [leftMeasure, setLeftMeasure] = useState(0),
    [rightMeasure, setRightMeasure] = useState(0);
  useEffect(() => {
    let live = true;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    setError("");
    setLeftMeasure(0);
    setRightMeasure(0);
    const load = async (attempt = 0) => {
      if (!live) return;
      request = new AbortController();
      try {
        const [list, left, right] = await Promise.all([
          listExperiments(request.signal),
          readExperiment(pair.left, request.signal),
          readExperiment(pair.right, request.signal),
        ]);
        if (!live) return;
        setRecords([
          ...new Map(
            [...list, left, right].map((record) => [record.id, record]),
          ).values(),
        ]);
        dispatch({ type: "import-experiment", record: left });
        dispatch({ type: "import-experiment", record: right });
        setLoading(false);
      } catch (problem) {
        request.abort();
        if (!live) return;
        // Retry only a transient fetch failure, once, and only read saved data.
        if (attempt === 0 && problem instanceof TypeError) {
          timer = setTimeout(() => void load(1), 250);
          return;
        }
        setError(String(problem));
        setLoading(false);
      }
    };
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
      request?.abort();
    };
  }, [pair.left, pair.right, dispatch, retry]);
  const left = records.find((record) => record.id === pair.left),
    right = records.find((record) => record.id === pair.right);
  const lm = left?.job ? comparisonMeasurements(left.job) : [],
    rm = right?.job ? comparisonMeasurements(right.job) : [];
  const leftSynthesis = left ? programSynthesis(left.program) : null;
  const rightSynthesis = right ? programSynthesis(right.program) : null;
  const namedOnly =
    !lm.length && !rm.length && !!leftSynthesis && !!rightSynthesis;
  const a = lm[leftMeasure],
    b = rm[rightMeasure];
  const warning =
    measurementCompatibility(a?.measurement, b?.measurement) ||
    (a &&
    b &&
    JSON.stringify([...new Set(a.rows.map((row) => row.key_type))].sort()) !==
      JSON.stringify([...new Set(b.rows.map((row) => row.key_type))].sort())
      ? "State encodings differ. Distributions are shown independently."
      : null);
  const comparison =
    !warning && a && b ? compareDistributions(a.rows, b.rows) : null;
  const diff = circuitDifference(
    left?.program.compiled.instructions || [],
    right?.program.compiled.instructions || [],
  );
  const choices = records.filter(
    (record) => record.job && record.program.experiment?.has_result,
  );
  const openCircuit = (record: ExperimentImport) => {
    dispatch({ type: "import-experiment", record });
    dispatch({ type: "program", id: record.id });
    dispatch({ type: "navigate", page: "program" });
  };
  return (
    <section
      className="fq-jobs fq-comparison"
      aria-label="Experiment comparison"
    >
      <div className="fq-toolbar fq-comparison-toolbar">
        <strong>Experiment comparison</strong>
        <div className="push" />
        <button
          aria-label="Swap comparison sides"
          onClick={() =>
            dispatch({
              type: "compare-experiments",
              left: pair.right,
              right: pair.left,
            })
          }
        >
          Swap A / B
        </button>
        <button
          aria-label={
            expandedPreviews
              ? "Compact circuit previews"
              : "Expand circuit previews"
          }
          aria-expanded={expandedPreviews}
          onClick={togglePreviews}
        >
          <UIIcon name={expandedPreviews ? "restore" : "expand"} size={14} />
          {expandedPreviews ? "Compact previews" : "Expand previews"}
        </button>
        <button onClick={() => dispatch({ type: "compare-experiments" })}>
          Single result
        </button>
      </div>
      <div className="fq-comparison-body fq-comparison-compact">
        {error && (
          <p role="alert">
            Could not load comparison. {error}{" "}
            <button onClick={() => setRetry((value) => value + 1)}>
              Retry comparison
            </button>
          </p>
        )}
        {loading ? (
          <p role="status">Loading saved experiments…</p>
        ) : (
          <>
            {left && right && (
              <ResearchMetricComparison left={left} right={right} />
            )}
            {left && right && (
              <ComparisonFindings
                left={left}
                right={right}
                diff={diff}
                comparison={comparison}
                warning={warning}
                namedOnly={namedOnly}
              />
            )}
            {left && right && (
              <SynthesisComparison a={leftSynthesis} b={rightSynthesis} />
            )}
            <div className="fq-comparison-grid">
              {[
                {
                  record: left,
                  id: pair.left,
                  other: pair.right,
                  title: "A · Baseline",
                  measures: lm,
                  selected: leftMeasure,
                  select: setLeftMeasure,
                  changed: diff.removed,
                },
                {
                  record: right,
                  id: pair.right,
                  other: pair.left,
                  title: "B · Variant",
                  measures: rm,
                  selected: rightMeasure,
                  select: setRightMeasure,
                  changed: diff.added,
                },
              ].map((side, index) => {
                const record = side.record,
                  measurement = side.measures[side.selected];
                if (!record)
                  return <p key={index}>Saved experiment unavailable.</p>;
                const total =
                  measurement?.rows.reduce((sum, row) => sum + row.count, 0) ||
                  0;
                return (
                  <article
                    className="fq-comparison-card"
                    key={index}
                    aria-label={
                      index ? "Variant experiment" : "Baseline experiment"
                    }
                  >
                    <label>
                      {side.title}
                      <select
                        aria-label={
                          index ? "Variant experiment" : "Baseline experiment"
                        }
                        value={side.id}
                        onChange={(event) =>
                          dispatch({
                            type: "compare-experiments",
                            left: index ? pair.left : event.target.value,
                            right: index ? event.target.value : pair.right,
                          })
                        }
                      >
                        {choices.map((choice) => (
                          <option
                            value={choice.id}
                            key={choice.id}
                            disabled={choice.id === side.other}
                          >
                            {choice.program.name} ·{" "}
                            {choice.program.origin?.run_id?.slice(0, 8) ||
                              choice.id.slice(-8)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="fq-comparison-meta">
                      <span>
                        {record.program.compiled.qubits} qubits ·{" "}
                        {record.program.compiled.instructions.length} gates
                      </span>
                      <button onClick={() => openCircuit(record)}>
                        Open circuit <UIIcon name="arrow" size={12} />
                      </button>
                    </div>
                    {!namedOnly && (
                      <label>
                        Recorded measurement
                        <select
                          aria-label={
                            index
                              ? "Variant measurement"
                              : "Baseline measurement"
                          }
                          value={side.selected}
                          onChange={(event) =>
                            side.select(Number(event.target.value))
                          }
                        >
                          {side.measures.map((item, i) => (
                            <option value={i} key={i}>
                              {item.measurement.kind} · q[
                              {item.measurement.qubits.join(", ")}] · batch{" "}
                              {item.batch + 1}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {!measurement || !total ? (
                      !namedOnly && <p>No non-empty counts batch saved.</p>
                    ) : (
                      <>
                        <div
                          className="fq-compare-bars"
                          aria-label={
                            index
                              ? "Variant distribution"
                              : "Baseline distribution"
                          }
                        >
                          {[...measurement.rows]
                            .sort((a, b) => b.count - a.count)
                            .slice(0, 12)
                            .map((row) => (
                              <div key={row.key_type + row.state}>
                                <code>
                                  {row.state}
                                  {row.key_type === "integer" ? " (int)" : ""}
                                </code>
                                <span>
                                  <i
                                    style={{
                                      width: (row.count / total) * 100 + "%",
                                    }}
                                  />
                                </span>
                                <strong>
                                  {((row.count / total) * 100).toFixed(1)}%
                                </strong>
                              </div>
                            ))}
                        </div>
                        <small>
                          {total.toLocaleString()} recorded counts · common
                          0–100% scale
                          {measurement.rows.length > 12
                            ? " · top 12 states"
                            : ""}
                        </small>
                      </>
                    )}
                    <CircuitPreview
                      compact={!expandedPreviews}
                      program={record.program}
                      changed={side.changed}
                      onOpen={() => openCircuit(record)}
                    />
                    <details>
                      <summary>Source and provenance</summary>
                      <p>
                        File: {record.program.experiment?.filename} · SHA-256:{" "}
                        {record.program.experiment?.sha256}
                      </p>
                      <p>
                        Run:{" "}
                        {record.program.origin?.run_id || "Independent import"}{" "}
                        · Source:{" "}
                        {record.program.origin?.source_hash || "Not recorded"}
                      </p>
                      <a href={experimentFileURL(record.id)}>
                        Download original .fqx
                      </a>
                      <pre>
                        {record.program.origin?.source || record.program.source}
                      </pre>
                    </details>
                  </article>
                );
              })}
            </div>
            {comparison && (
              <section
                className="fq-comparison-state-details"
                aria-label="State differences"
              >
                <h3>State differences</h3>
                <ComparisonStates
                  key={JSON.stringify([
                    pair.left,
                    pair.right,
                    leftMeasure,
                    rightMeasure,
                  ])}
                  rows={comparison.rows}
                />
              </section>
            )}
          </>
        )}
      </div>
    </section>
  );
}
