import { useDecision } from "./DecisionDialog";
import { RunContext, type RunBackend } from "./RunContext";
import { SynthesisRunSetup } from "./SynthesisRunSetup";
import { SynthesisOptimize } from "./SynthesisOptimize";
import { hardwareError } from "../state/synthesis-hardware";
import { SynthesisMapping } from "./SynthesisMapping";
import { SynthesisAnalysis } from "./SynthesisAnalysis";
import { preflight, compilerIssue } from "../state/synthesis-preflight";
import { useExploration } from "../hooks/useExploration";
import { SynthesisExplore } from "./SynthesisExplore";
import { heatLines } from "../state/synthesis-explore";
import { SynthesisCompare } from "./SynthesisCompare";
import { savedPlans } from "../state/synthesis-comparison";
import {
  synthesisInput,
  type SynthesisSettings,
} from "../state/synthesis-recipe";
import {
  synthesisLinks,
  gateResources,
  type CircuitLevel,
} from "../state/synthesis-links";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Studio } from "../hooks/useSynthesisStudio";
import type { PythonWorkspace } from "../hooks/usePythonWorkspace";
import type {
  WorkspaceState,
  WorkspaceAction,
  ProgramSnapshot,
  Diagnostic,
} from "../contracts/quantum-workspace";
import { pythonAPI, type PythonRun } from "../api/python-runs";
import { readOptions } from "../state/editor-assist";
import { analyze } from "../state/source-tools";
import { gateStyle } from "../state/gate-style";
import { gateIndex, resourceTotals } from "../state/circuit-resources";
import { MonacoSource, type EditorHandle } from "./MonacoSource";
import { CodeExample } from "./CodeExample";
import { SynthesisLens } from "./SynthesisLens";
import { CircuitPreview } from "./ExperimentComparison";
import { CircuitResources } from "./CircuitResources";
import { Constraints } from "./SynthesisPanel";

import { UIIcon } from "./UIIcon";
import { useLocale } from "./Locale";

export function SynthesisStudio({
  backend,
  chooser,
  studio,
  state,
  dispatch,
  py,
  run,
  result: recentResult,
  blocked,
  inspectGate,
}: {
  backend: RunBackend;
  chooser: React.ReactNode;
  studio: Studio;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  py: PythonWorkspace;
  run?: PythonRun;
  result?: ProgramSnapshot;
  blocked: boolean;
  inspectGate: (id: string, index: number) => void;
}) {
  const { chinese: cn } = useLocale();
  const { ask, decision } = useDecision();
  const { settings, input, draft, edit } = studio;
  const { body, name, source } = input;
  const batch = useExploration(studio, state, py, blocked);
  // Intermediate candidates can evict the winner from recent history.
  const result =
    recentResult ??
    batch.rows.find(
      (row) =>
        row.source === source &&
        row.runId &&
        row.program?.origin?.run_id === row.runId,
    )?.program;
  const [tab, setTab] = useState<
    | "source"
    | "circuit"
    | "report"
    | "output"
    | "script"
    | "concept"
    | "mapping"
    | "explore"
    | "optimize"
    | "compare"
  >("source");
  const [baseId, pin] = useState("");
  const target = useRef<{ source: string; operation?: string } | null>(null);
  const comparing = useRef(false);
  const returnPlan = useRef<{
    inspected: string;
    candidate: SynthesisSettings;
  } | null>(null);
  useEffect(() => {
    if (tab !== "circuit" || returnPlan.current?.inspected !== source)
      returnPlan.current = null;
  }, [source, tab]);
  const plans = useMemo(
    () =>
      tab === "compare" || tab === "source"
        ? savedPlans(
            state.programs,
            settings,
            (s) => synthesisInput(state, s, draft).source,
          )
        : [],
    [tab, state.programs, settings, draft],
  );
  const observedAux = useMemo(
    () =>
      plans.flatMap(({ program: { compiled: c } }) => {
        if (!c.synthesis_ports || !c.synthesis_logical) return [];
        const ports = new Set(c.synthesis_ports);
        const aux = new Set<number>();
        for (const gate of c.synthesis_logical)
          for (const wire of gate.wires) if (!ports.has(wire)) aux.add(wire);
        return [aux.size];
      }),
    [plans],
  );
  const [level, setLevel] = useState<CircuitLevel>("semantic");
  const circuit = useMemo(() => {
    if (!result || level === "physical" || !result.compiled.synthesis_logical)
      return result;
    const instructions = result.compiled.synthesis_logical;
    return {
      ...result,
      compiled: {
        ...result.compiled,
        instructions,
        depth: gateResources(instructions).depth,
      },
    };
  }, [result, level]);
  const [showHeat, setHeat] = useState(true);
  const { lines: costs, mapped } = useMemo(
    () =>
      result
        ? heatLines(result.compiled, body, input.bodyOffset ?? 0)
        : { lines: [], mapped: 0 },
    [result, body, input.bodyOffset],
  );
  const heat = useMemo(
    () =>
      !showHeat
        ? undefined
        : costs.map((c) => ({
            ...c,
            label: [
              c.count + (cn ? " 门" : c.count === 1 ? " gate" : " gates"),
              c.aux != null ? c.aux + (cn ? " 辅助" : " aux") : "",
              c.cleanup ? c.cleanup + (cn ? " 反计算" : " undo") : "",
            ]
              .filter(Boolean)
              .join(" · "),
          })),
    [costs, cn, showHeat],
  );
  const [split, setSplit] = useState(true);
  const [pick, setPick] = useState<{
    line?: number;
    gate?: number;
    operation?: string;
  }>({});
  const linked = !!result && tab === "circuit" && split;
  const links = useMemo(
    () =>
      circuit
        ? synthesisLinks(circuit.compiled, body, input.bodyOffset ?? 0)
        : undefined,
    [circuit, body, input.bodyOffset],
  );
  useEffect(() => {
    const requested = target.current;
    if (requested?.source === source) {
      setPick({ operation: requested.operation });
      setLevel("physical");
    } else {
      setPick({});
      setLevel("semantic");
    }
    target.current = null;
  }, [result?.id, source]);
  const selectedOperation = links?.operations.find(
    (op) => op.site.id === pick.operation,
  );
  const gate =
    pick.line === undefined
      ? (selectedOperation?.gates.values().next().value ??
        pick.gate ??
        (pick.operation
          ? undefined
          : (links?.operations[0]?.gates.values().next().value ?? 0)))
      : links?.byLine.get(pick.line)?.values().next().value;
  const ids = gate === undefined ? undefined : links?.sitesByGate.get(gate);
  const position =
    links?.operations.findIndex((op) =>
      pick.operation !== undefined
        ? op.site.id === pick.operation
        : gate !== undefined &&
          op.gates.has(gate) &&
          (pick.line === undefined || op.line === pick.line),
    ) ?? -1;
  const operation = links?.operations[position];
  const selectOperation = (index: number) => {
    const op = links?.operations[index];
    if (op) setPick({ operation: op.site.id });
  };
  const lines = useMemo(
    () =>
      !linked
        ? []
        : pick.operation && operation
          ? [operation.line]
          : pick.line !== undefined
            ? links?.byLine.has(pick.line)
              ? [pick.line]
              : []
            : (links?.byGate.get(gate ?? 0) ?? []),
    [linked, links, pick.line, gate, pick.operation, operation],
  );
  const lineMatches = useMemo(
    () =>
      new Set(
        lines.flatMap((line) => Array.from(links?.byLine.get(line) ?? [])),
      ),
    [links, lines],
  );
  const matches =
    operation &&
    pick.line === undefined &&
    (pick.operation || ids?.length === 1)
      ? operation.gates
      : lineMatches;
  const pickLine = (line: number) => {
    if (linked) setPick({ line });
  };
  const inspectHeat = (line: number) => {
    setLevel("physical");
    setSplit(true);
    setPick({ line });
    setTab("circuit");
  };
  const [fallback, setFallback] = useState(false);
  const [show, setShow] = useState(false);
  const [syntax, setSyntax] = useState<{
    body: string;
    issue?: Diagnostic;
    error?: string;
  }>();
  const [options] = useState(() => ({
    ...readOptions(),
    wrap: true,
    aiBackend: "",
  }));
  const handle = useRef<EditorHandle | null>(null);
  const symbols = useMemo(() => analyze(body, true).symbols, [body]);
  const distribution = useMemo(() => {
    if (!circuit) return [];
    const gates = circuit.compiled.instructions;
    const entries = Array.from(gateIndex(gates), ([name, indices]) => ({
      name,
      count: indices.length,
    }));
    if (entries.length <= 5) return entries;
    return [
      ...entries.slice(0, 4),
      {
        name: cn ? "其他" : "Other",
        count: entries.slice(4).reduce((total, e) => total + e.count, 0),
      },
    ];
  }, [circuit, cn]);
  const pending =
    !!batch.active ||
    py.submitting ||
    (!!run && ["queued", "running"].includes(run.status));
  const failed =
    !!run && ["failed", "cancelled", "timed_out"].includes(run.status);
  const fresh = !!run && result?.origin?.run_id === run.id;
  const message =
    py.error ||
    run?.error ||
    run?.collection_errors?.map((e) => e.message).join("\n");
  const analysis = useMemo(
    () => preflight(body, settings, cn),
    [body, settings, cn],
  );
  const syntaxIssue = syntax?.body === body ? syntax.issue : undefined;
  const sdkIssue = useMemo(
    () =>
      failed
        ? compilerIssue(
            body,
            input.bodyOffset ?? 0,
            [run?.error, ...(run?.logs ?? []).map((l) => l.text)].join("\n"),
          )
        : undefined,
    [failed, run, body, input.bodyOffset],
  );
  const issues = syntaxIssue
    ? [syntaxIssue]
    : analysis.issues.length
      ? analysis.issues
      : sdkIssue
        ? [sdkIssue]
        : [];
  const issue = issues[0];
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  const locate = ({ start, length }: { start: number; length: number }) => {
    if (fallbackRef.current) {
      fallbackRef.current.focus();
      fallbackRef.current.setSelectionRange(start, start + length);
    } else handle.current?.locate(start, length);
  };
  const [undo, setUndo] = useState<{
    previous: SynthesisSettings;
    applied: string;
    id: number;
    draft?: string;
  }>();
  const applied =
    undo && undo.applied === source && undo.draft === draft?.id
      ? undo
      : undefined;
  useEffect(() => {
    if (undo && !applied) setUndo(undefined);
  }, [undo, applied]);

  const invalidDepth =
    settings.depth !== "" &&
    (!Number.isInteger(+settings.depth) ||
      +settings.depth < 1 ||
      +settings.depth > 100000);
  const hardwareProblem = hardwareError(settings, cn, analysis.minimum);
  const canRun =
    !hardwareProblem &&
    !batch.active &&
    !blocked &&
    !syntaxIssue &&
    !analysis.issues.length &&
    !invalidDepth &&
    !!body.trim();
  useEffect(() => {
    const c = new AbortController();
    const timer = setTimeout(
      () =>
        void pythonAPI
          .check(body, c.signal)
          .then(({ diagnostic: d }) => {
            if (c.signal.aborted) return;
            const rows = body.split("\n");
            const start = d
              ? rows
                  .slice(0, d.line - 1)
                  .reduce((n, s) => n + s.length + 1, 0) +
                Array.from(rows[d.line - 1] || "")
                  .slice(0, Math.max(0, d.column - 1))
                  .join("").length
              : 0;
            setSyntax({
              body,
              issue: d
                ? { ...d, start, length: 1, severity: "error" }
                : undefined,
            });
          })
          .catch(() => {
            if (!c.signal.aborted)
              setSyntax({ body, error: "Syntax check unavailable" });
          }),
      400,
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [body]);
  const launching = useRef(false);
  useEffect(() => {
    launching.current = false;
    comparing.current = false;
    pin("");
    setTab("source");
  }, [settings.input, draft?.id]);
  useEffect(() => {
    if (batch.active) {
      launching.current = false;
      return;
    }
    if (pending && tab === "output") launching.current = true;
    if (!launching.current || pending) return;
    // The run can finish before the experiment archive has been imported.
    if (!message && !failed && run?.experiments?.length && !fresh) return;
    if (failed || message || result || run?.status === "completed") {
      setTab(
        failed || message || !result
          ? "output"
          : comparing.current
            ? "compare"
            : settings.calibration || settings.chip
              ? "mapping"
              : "circuit",
      );
      comparing.current = false;
      launching.current = false;
    }
  }, [
    result?.id,
    failed,
    pending,
    message,
    run?.status,
    fresh,
    run?.experiments?.length,
  ]);
  const runPlan = (next: SynthesisSettings) => {
    if (!canRun) return;
    comparing.current = true;
    launching.current = true;
    if (next !== settings) studio.update(next);
    setShow(false);
    setTab("output");
    void py.synthesize(synthesisInput(state, next, draft));
  };
  const launch = () => {
    if (tab === "compare") return runPlan(settings);
    if (canRun) {
      launching.current = true;
      setTab("output");
      void py.synthesize(input);
    }
  };
  const open = () => {
    if (result) {
      dispatch({ type: "open-circuit", program: result });
    }
  };
  const status =
    hardwareProblem ||
    (issue
      ? "Line " + issue.line + " · " + issue.message
      : invalidDepth
        ? "Max depth must be an integer from 1 to 100000"
        : pending
          ? "Synthesizing…"
          : failed
            ? "Run " + run?.status
            : message
              ? "Check output"
              : result
                ? "Circuit saved"
                : run?.status === "completed"
                  ? "Script completed"
                  : cn
                    ? "就绪"
                    : "Ready to synthesize");
  return (
    <section
      className="fq-synthesis fq-synthesis-compact fq-studio"
      aria-label="Synthesis workspace"
    >
      {decision}
      <div
        className="fq-synthesis-content fq-studio-center"
        data-compact="true"
      >
        <div className="fq-synth-banner">
          <div className="fq-synth-intro">
            <div className="fq-synth-breadcrumb">
              {chooser}
              <RunContext backend={backend} script={state.runHost ? undefined : py.environment?.transport ?? ""}>
                {state.runHost && state.execution && <span>{state.execution.name}</span>}
              </RunContext>
            </div>
            <div className="fq-synth-name">
              <h1 title={name}>{name}</h1>{" "}
              {draft && (
                <>
                  <button
                    aria-label={cn ? "重命名程序" : "Rename program"}
                    disabled={pending}
                    title={cn ? "重命名程序" : "Rename program"}
                    onClick={async () => {
                      const next = await ask({
                        title: cn ? "重命名程序" : "Rename program",
                        message: "",
                        action: cn ? "重命名" : "Rename",
                        field: {
                          label: cn ? "程序名" : "Program name",
                          value: name,
                          validate: (value) =>
                            !value
                              ? cn
                                ? "请输入程序名。"
                                : "Enter a program name."
                              : studio.drafts.some(
                                    (d) =>
                                      d.id !== draft.id && d.name === value,
                                  )
                                ? cn
                                  ? "已有同名程序。"
                                  : "A program already uses this name."
                                : "",
                        },
                      });
                      if (next) studio.rename(next);
                    }}
                  >
                    <UIIcon name="edit" size={14} />
                  </button>
                  <button
                    aria-label={cn ? "删除程序" : "Delete program"}
                    disabled={pending}
                    title={cn ? "删除程序" : "Delete program"}
                    onClick={async () => {
                      if (
                        await ask({
                          title: cn ? "删除程序？" : "Delete program?",
                          message: cn
                            ? "将永久删除本地程序「" + name + "」。"
                            : "The local program “" +
                              name +
                              "” will be permanently deleted.",
                          action: cn ? "删除" : "Delete",
                          danger: true,
                        })
                      )
                        studio.remove();
                    }}
                  >
                    <UIIcon name="trash" size={14} />
                  </button>
                </>
              )}
            </div>
            <div className="fq-synth-actions">
              {" "}
              <button
                aria-pressed={tab === "optimize"}
                disabled={pending}
                onClick={() => {
                  setShow(false);
                  setTab(tab === "optimize" ? "source" : "optimize");
                }}
              >
                <UIIcon name="layers" size={14} />
                {cn ? "优化" : "Optimize"}
              </button>
              {batch.active ? (
                <button
                  onClick={() => {
                    batch.stop();
                    if (
                      batch.active?.runId &&
                      py.run?.id === batch.active.runId
                    )
                      void py.cancel();
                  }}
                >
                  {cn ? "停止探索" : "Stop exploration"}
                </button>
              ) : pending && run && !py.submitting ? (
                <button onClick={() => void py.cancel()} disabled={py.stopping}>
                  Stop
                </button>
              ) : (
                <button className="primary" disabled={!canRun} onClick={launch}>
                  <UIIcon name="play" size={14} />
                  {cn ? "综合电路" : "Synthesize circuit"}
                </button>
              )}
              <SynthesisRunSetup program={result} blocked={blocked} dispatch={dispatch} />
              <button
                aria-label="Toggle constraints"
                aria-expanded={show}
                onClick={() => setShow(!show)}
              >
                <UIIcon name="settings" size={15} />
                {cn ? "约束" : "Constraints"}
                <UIIcon name="chevron" size={12} />
              </button>
            </div>
          </div>
        </div>
        <div className="fq-synth-sheet">
          {show && (
            <div className="fq-build-settings">
              <Constraints studio={studio} disabled={pending} />
            </div>
          )}
          <div className="fq-studio-tabs">
            <button
              aria-pressed={tab === "source"}
              onClick={() => setTab("source")}
            >
              <UIIcon name="edit" size={14} />
              {cn ? "源码" : "Source"}
            </button>
            {(["circuit", "report", "output", "script"] as const).map(
              (t, i) => (
                <button
                  key={t}
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                >
                  <UIIcon
                    name={
                      (["circuit", "layers", "terminal", "code"] as const)[i]
                    }
                    size={14}
                  />
                  {
                    (cn
                      ? ["电路", "报告", "输出", "完整脚本"]
                      : ["Circuit", "Report", "Output", "Full script"])[i]
                  }
                </button>
              ),
            )}
            <button
              aria-pressed={tab === "mapping"}
              onClick={() => setTab("mapping")}
            >
              {cn ? "硬件映射" : "Mapping"}
            </button>
            <button
              aria-pressed={tab === "compare"}
              onClick={() => {
                if (returnPlan.current?.inspected === source)
                  studio.update(returnPlan.current.candidate);
                setTab("compare");
              }}
            >
              <UIIcon name="layers" size={14} />
              {cn ? "方案对比" : "Compare"}
            </button>
            <button
              aria-pressed={tab === "explore"}
              onClick={() => setTab("explore")}
            >
              {cn ? "探索" : "Explore"}
            </button>
            {!draft && (
              <button
                aria-pressed={tab === "concept"}
                onClick={() => setTab("concept")}
              >
                {cn ? "原理" : "Concept"}
              </button>
            )}
            <div className="push" />
            {result && (
              <button
                title={cn ? "打开电路" : "Open circuit"}
                className="fq-open-full-circuit"
                onClick={open}
              >
                <span>{cn ? "打开电路" : "Open circuit"}</span>
                <UIIcon name="arrow" size={13} />
              </button>
            )}

            {result && tab === "circuit" && (
              <button aria-pressed={split} onClick={() => setSplit(!split)}>
                <UIIcon name="code" size={14} />
                {cn ? "联动源码" : "Link source"}
              </button>
            )}
          </div>
          {circuit && tab === "circuit" && (
            <aside className="fq-studio-right">
              <dl>
                {Object.entries(resourceTotals(circuit.compiled)).map(
                  ([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ),
                )}
              </dl>
              {distribution.length > 0 && (
                <div className="fq-studio-mix">
                  <h3>
                    {level !== "physical" && circuit.compiled.synthesis_logical
                      ? cn
                        ? "逻辑门分布"
                        : "Logical gate distribution"
                      : cn
                        ? "物理门分布"
                        : "Physical gate distribution"}
                  </h3>
                  {distribution.map(({ name, count }) => (
                    <div key={name}>
                      <span title={name}>{name}</span>
                      <div aria-hidden="true">
                        <i
                          style={{
                            width:
                              (100 * count) /
                                Math.max(
                                  ...distribution.map((row) => row.count),
                                ) +
                              "%",
                            backgroundColor: gateStyle(name).color,
                          }}
                        />
                      </div>
                      <b>{count}</b>
                    </div>
                  ))}
                </div>
              )}
            </aside>
          )}
          {linked && (
            <div className="fq-link-info">
              <strong>
                {!links?.byGate.size
                  ? cn
                    ? "归档缺少映射，请使用支持逐门映射的 SDK 重新综合"
                    : "No source map · Rebuild with a mapping-enabled SDK"
                  : lines.length
                    ? "L" + lines.join(", L")
                    : pick.line
                      ? cn
                        ? "此行无关联门"
                        : "No mapped gates"
                      : cn
                        ? "无源码映射"
                        : "No mapped source"}
              </strong>
              {lines.length > 0 && (
                <span>
                  {cn ? "编译器映射" : "Compiler mapping"} · {matches.size}{" "}
                  {cn ? "个门" : "gates"}
                </span>
              )}
            </div>
          )}
          <div className="fq-link-stage" data-split={linked}>
            <div
              className="fq-source-pane"
              hidden={tab !== "source" && !linked}
            >
              <div className="fq-synth-source-heading">
                <UIIcon name="code" size={15} />
                main.py{" "}
                {!!costs.length && tab === "source" && (
                  <>
                    <button
                      className="fq-cost-switch"
                      aria-pressed={showHeat}
                      onClick={() => setHeat(!showHeat)}
                      title={
                        cn
                          ? "物理门按源码行去重。辅助位按逻辑线路计数。"
                          : "Physical gates counted once per line. Aux counts distinct logical ancillas. Shared gates may appear on multiple lines."
                      }
                    >
                      {cn ? "资源热图" : "Heatmap"}
                    </button>
                    {showHeat && result && (
                      <span className="fq-heat-count">
                        {mapped} / {result.compiled.instructions.length}{" "}
                        {cn ? "个门已映射" : "gates mapped"}
                      </span>
                    )}
                    {showHeat && (
                      <button
                        className="fq-cost-switch"
                        onClick={() => inspectHeat(costs[0].line)}
                      >
                        {cn ? "热点" : "Peak"} · L{costs[0].line} ↗
                      </button>
                    )}
                  </>
                )}
                <small className="fq-studio-save">
                  {studio.storageError
                    ? "Local save failed"
                    : draft
                      ? cn
                        ? "已在本地保存"
                        : "Saved locally"
                      : cn
                        ? "编辑将创建本地副本"
                        : "Editing creates a local copy"}
                </small>
                <button
                  disabled={pending}
                  className="fq-studio-copy"
                  title="Open full script in Editor"
                  aria-label={cn ? "编辑副本" : "Edit a copy"}
                  onClick={() =>
                    dispatch({
                      type: "model",
                      preserveDraft: true,
                      model: {
                        name: name + " · Synth",
                        language: "python",
                        pythonStyle: "synthesis",
                        source,
                      },
                    })
                  }
                >
                  <UIIcon name="code" size={14} />
                  <span>{cn ? "编辑副本" : "Edit a copy"}</span>
                </button>
              </div>
              <div className="fq-studio-code">
                {fallback ? (
                  <textarea
                    readOnly={pending}
                    ref={fallbackRef}
                    aria-label="Program source"
                    onSelect={(e) =>
                      pickLine(
                        body
                          .slice(0, e.currentTarget.selectionStart)
                          .split("\n").length,
                      )
                    }
                    value={body}
                    onChange={(e) => {
                      if (linked) setTab("source");
                      edit(e.target.value);
                    }}
                  />
                ) : (
                  <MonacoSource
                    readOnly={pending}
                    options={options}
                    askTab={async () => ""}
                    symbols={symbols}
                    changed={lines}
                    heat={
                      tab === "source" || level === "physical"
                        ? heat
                        : undefined
                    }
                    inspectHeat={inspectHeat}
                    onSourceLine={pickLine}
                    reviewing={false}
                    source={body}
                    language="python"
                    issues={issues}
                    change={(value) => {
                      if (linked) setTab("source");
                      edit(value);
                    }}
                    select={() => {}}
                    save={() => {}}
                    run={launch}
                    handle={handle}
                    fallback={() => setFallback(true)}
                  />
                )}
              </div>
              {tab === "source" && (
                <SynthesisAnalysis
                  analysis={analysis}
                  observedAux={observedAux}
                  limit={settings.width}
                  actual={result?.compiled.qubits}
                  issues={issues}
                  locate={locate}
                  configure={() => setShow(true)}
                />
              )}
              <div
                className="fq-studio-status"
                role="status"
                data-saved={!!result && !pending}
                data-error={
                  !!(
                    hardwareProblem ||
                    issue ||
                    failed ||
                    message ||
                    invalidDepth
                  )
                }
              >
                <UIIcon
                  name={
                    issue || invalidDepth || failed || message
                      ? "warning"
                      : pending
                        ? "refresh"
                        : result
                          ? "check"
                          : "circuit"
                  }
                  size={14}
                />
                {issue ? (
                  <button
                    className="fq-syntax-link"
                    title={status}
                    onClick={() => locate(issue)}
                  >
                    {status}
                  </button>
                ) : (
                  <span>{status}</span>
                )}
                <small>
                  {(syntax?.body === body && syntax.error) ||
                    (settings.input === "polynomial"
                      ? "main(x, y) · UInt × UInt"
                      : "SIZE = " + settings.size + " · @qfunc")}
                </small>
              </div>
            </div>

            {tab !== "source" && (
              <div className="fq-studio-bottom" key={tab}>
                {result && run && !fresh && (
                  <p>Showing a saved circuit from an earlier run.</p>
                )}
                {issue && (tab === "explore" || tab === "compare") && (
                  <button
                    onClick={() => {
                      setTab("source");
                      requestAnimationFrame(() => locate(issue));
                    }}
                  >
                    L{issue.line} · {issue.message} ↗
                  </button>
                )}
                {tab === "optimize" && (
                  <SynthesisOptimize
                    key={source}
                    state={state}
                    studio={studio}
                    py={py}
                    result={result}
                    canRun={canRun}
                    explore={() => setTab("explore")}
                    close={() => setTab("source")}
                  />
                )}
                {tab === "mapping" && (
                  <SynthesisMapping
                    runId={result?.origin?.run_id}
                    logs={fresh ? run?.logs : undefined}
                    key={result?.id ?? source}
                    compiled={result?.compiled}
                    settings={settings}
                    body={body}
                    offset={input.bodyOffset ?? 0}
                    configure={() => setShow(true)}
                    problem={hardwareProblem || issue?.message || message}
                    inspect={(gate) => {
                      setLevel("physical");
                      setSplit(true);
                      setPick({ gate });
                      setShow(false);
                      setTab("circuit");
                    }}
                  />
                )}
                {tab === "explore" && (
                  <SynthesisExplore
                    batch={batch}
                    current={source}
                    applied={applied?.id}
                    restore={() => {
                      if (applied) studio.update(applied.previous);
                      setUndo(undefined);
                    }}
                    apply={(row) => {
                      if (!row.program || pending) return;
                      dispatch({
                        type: "import-agent-program",
                        program: row.program,
                      });
                      setUndo({
                        previous: settings,
                        applied: row.source,
                        id: row.id,
                        draft: draft?.id,
                      });
                      studio.update(row.settings);
                    }}
                    canRun={canRun}
                    open={(row, base) => {
                      for (const item of [base, row])
                        if (item?.program)
                          dispatch({
                            type: "import-agent-program",
                            program: item.program,
                          });
                      studio.update(row.settings);
                      setShow(false);
                      if (base?.program) {
                        pin(base.program.id);
                        setTab("compare");
                      } else {
                        setTab("circuit");
                        setSplit(true);
                      }
                    }}
                  />
                )}
                {tab === "compare" && (
                  <SynthesisCompare
                    plans={plans}
                    settings={settings}
                    source={source}
                    body={body}
                    offset={input.bodyOffset ?? 0}
                    baseId={baseId}
                    pin={pin}
                    busy={pending}
                    canRun={canRun}
                    run={runPlan}
                    configure={() => setShow(true)}
                    choose={studio.update}
                    inspect={(plan, id) => {
                      const next = plan.program.origin!.source;
                      if (next !== source) {
                        returnPlan.current = {
                          inspected: next,
                          candidate: settings,
                        };
                        target.current = { source: next, operation: id };
                        studio.update(plan.settings);
                      } else {
                        setLevel("physical");
                        setPick({ operation: id });
                      }
                      setSplit(true);
                      setShow(false);
                      setTab("circuit");
                    }}
                  />
                )}
                {tab === "concept" && !draft && (
                  <SynthesisLens key={settings.input} settings={settings} />
                )}
                {tab === "script" && (
                  <CodeExample
                    title={
                      cn ? "实际执行的 Python 脚本" : "Python script to execute"
                    }
                    code={source}
                    language="python"
                    lineNumbers
                  />
                )}
                {tab === "output" && sdkIssue && (
                  <button
                    onClick={() => {
                      setTab("source");
                      requestAnimationFrame(() => locate(sdkIssue));
                    }}
                  >
                    L{sdkIssue.line} · {sdkIssue.message} ↗
                  </button>
                )}
                {tab === "output" && (
                  <pre className="fq-studio-log">
                    {[
                      message,
                      run?.logs.map((l) => l.text).join(""),
                      run?.experiments?.map((f) => f.filename).join("\n"),
                    ]
                      .filter(Boolean)
                      .join("\n") ||
                      (pending
                        ? "Waiting for output…"
                        : "No output for this source.")}
                  </pre>
                )}
                {tab === "circuit" && !result && (
                  <div className="fq-build-plan">
                    <div>
                      <UIIcon name="circuit" size={18} />
                      <strong>{cn ? "综合计划" : "Synthesis plan"}</strong>
                    </div>
                    <CodeExample
                      title={cn ? "生成的 SDK 调用" : "Generated SDK call"}
                      code={source.slice(
                        source.lastIndexOf("program = synth.synthesize("),
                      )}
                      language="python"
                    />
                  </div>
                )}
                {tab === "circuit" && circuit && (
                  <CircuitPreview
                    key={circuit.id}
                    program={circuit}
                    compact
                    trace
                    binding={{
                      offset: input.bodyOffset ?? 0,
                      index: gate,
                      level:
                        level === "semantic" && !links?.operations.length
                          ? "physical"
                          : level,
                      switchLevel: (next) => {
                        setPick(
                          operation ? { operation: operation.site.id } : {},
                        );
                        setLevel(next);
                      },
                      operations: links?.operations ?? [],
                      position,
                      selectOperation,
                      select: (gate) => setPick({ gate }),
                      matches,
                      line: pick.line,
                    }}
                    inspect
                    changed={new Set()}
                    onOpen={open}
                  />
                )}
                {tab === "report" && result && (
                  <section className="fq-synthesis-result">
                    <CircuitResources
                      result={result}
                      programs={state.programs}
                      inspectGate={inspectGate}
                    />
                  </section>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
