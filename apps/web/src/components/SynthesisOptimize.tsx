import { matchesStudioOutput } from "../state/studio-output";
import { OptimizationHistory, statusText } from "./OptimizationHistory";
import { saveSearch, type SearchRecord } from "../state/optimization-history";
import {
  optimizationStrategy,
  roundProgress,
} from "../state/synthesis-explore";
import { pythonActivityUpdating } from "../state/python-activity";
import { useEffect, useState, useRef } from "react";
import { proposeEdit } from "../../../../packages/workspace-service/selection-edit.mts";
import { harnessClient, workspaceAgentConfig } from "../api/harness";
import type { Studio } from "../hooks/useSynthesisStudio";
import type { PythonWorkspace } from "../hooks/usePythonWorkspace";
import type {
  ProgramSnapshot,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import { lineDiff } from "../state/code-diff";
import { pythonAPI } from "../api/python-runs";
import { verifyPreparedState, verifyRewrite } from "../state/synthesis-verify";
import { planMetrics } from "../state/synthesis-comparison";
import { heatLines } from "../state/synthesis-explore";
import { synthesisInput } from "../state/synthesis-recipe";
import { useLocale } from "./Locale";
import { SynthesisDiff } from "./SynthesisDiff";
import "./synthesis-optimize.css";

import {
  searchSettings,
  rankPlans,
  resources,
  type Resource,
} from "../state/synthesis-explore";
import {
  SynthesisFrontier,
  metricName,
  planTitle,
  type SearchPlan as Attempt,
} from "./SynthesisFrontier";
import { hardwareError, hardwareName } from "../state/synthesis-hardware";
import type { SynthesisSettings } from "../state/synthesis-recipe";
export function SynthesisOptimize({
  studio,
  state,
  py,
  result: current,
  canRun,
  explore,
  close,
}: {
  studio: Studio;
  state: WorkspaceState;
  py: PythonWorkspace;
  result?: ProgramSnapshot;
  canRun: boolean;
  explore: () => void;
  close: () => void;
}) {
  const { chinese: cn } = useLocale();
  const { settings, input } = studio;
  const { body, name } = input;
  // The shared list retains only eight programs. Pin the verified baseline
  // for this search; SynthesisStudio remounts us on a script change.
  const [archive, showArchive] = useState(false);
  const [advanced, expand] = useState(false);
  const [storageFailed, storageError] = useState(false);
  const [outcome, finish] = useState<SearchRecord>();
  const [pinned, pin] = useState<ProgramSnapshot>();
  const result = pinned ?? current;
  const [goal, setGoal] = useState(
    cn
      ? "保持输出不变，减少双比特门和辅助比特。"
      : "Reduce two-qubit gates and auxiliary qubits without changing outputs.",
  );
  const [backend, setBackend] = useState("dsh");
  const [backends, list] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState("");
  const [error, warn] = useState("");
  const [waiting, wait] = useState(false);
  const [request, setRequest] = useState<Attempt>();
  const task = useRef<AbortController | null>(null);
  useEffect(() => {
    const c = new AbortController();
    harnessClient
      .listBackends({ signal: c.signal })
      .then((bs) => {
        const ids = bs
          .filter(
            (b) => ["dsh", "codex"].includes(b.id) && b.detection.installed,
          )
          .map((b) => b.id);
        if (!c.signal.aborted) {
          list(ids);
          setBackend(ids[0] ?? "");
        }
      })
      .catch(() => {});
    return () => {
      c.abort();
      task.current?.abort();
    };
  }, []);
  const metrics = result && planMetrics(result.compiled);
  const hot = result
    ? heatLines(result.compiled, body, input.bodyOffset ?? 0).lines.slice(0, 3)
    : [];
  const live = useRef({ py, state });
  useEffect(() => {
    live.current = { py, state };
  });
  const baselineRun = py.run?.source === input.source ? py.run : undefined;
  const updating = baselineRun && pythonActivityUpdating(baselineRun);
  const issue =
    baselineRun?.error ||
    baselineRun?.collection_errors?.[0]?.message ||
    py.error;
  const pending = waiting || py.submitting || !!updating;
  const candidate = request?.program;
  const verified = request && request.code === code;
  const [rounds, setRounds] = useState(1);
  const [progress, setProgress] = useState("");
  const [history, setHistory] = useState<Attempt[]>([]);
  const [priority, prioritize] = useState<Resource>(
    settings.objective === "width" ? "qubits" : "depth",
  );
  const [scope, setScope] =
    useState<Parameters<typeof searchSettings>[1]>("current");
  const [failures, report] = useState<string[]>([]);
  const options = searchSettings(settings, scope);
  const base =
    result && metrics
      ? {
          ...metrics,
          settings,
          code: body,
          program: result,
          round: 0,
          index: 0,
          checks: 0,
        }
      : undefined;
  function choose(a: Attempt) {
    if (!a.index) {
      setRequest(undefined);
      setCode("");
      setEditing(false);
      return;
    }
    setCode(a.code);
    setRequest(a);
    setEditing(false);
    warn("");
  }
  async function compile(
    next: string,
    signal: AbortSignal,
    plan: SynthesisSettings,
    round: number,
    index: number,
  ): Promise<Attempt> {
    const checks =
      next === body
        ? 2 ** (settings.x + settings.y)
        : verifyRewrite(body, next, settings);
    const recipe = synthesisInput(state, plan, { name, body: next });
    const job = await live.current.py.synthesize(recipe);
    if (!job) throw Error("Could not submit verification.");
    const end = Date.now() + 120000;
    while (true) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      if (signal.aborted || Date.now() > end) {
        await pythonAPI.cancel(job.id).catch(() => {});
        throw Error("Verification stopped.");
      }
      const view = live.current;
      const r = view.py.run;
      if (view.py.error) throw Error(view.py.error);
      if (r?.id !== job.id) {
        if (view.py.selectedRunId !== job.id)
          throw Error("Active run changed.");
        continue;
      }
      if (pythonActivityUpdating(r)) continue;
      if (
        r.status !== "completed" ||
        r.collection_status !== "completed" ||
        r.collection_errors?.length
      )
        throw Error(
          r.error ||
            r.collection_errors?.[0]?.message ||
            "Compilation or collection failed.",
        );
      const program = view.state.programs.find(
        (p) =>
          p.origin?.run_id === r.id &&
          p.origin.source === recipe.source &&
          matchesStudioOutput(p, recipe.outputFile),
      );
      if (!program) {
        if (
          !r.experiments?.length ||
          Object.values(view.py.previews).some((p) => p.status === "failed")
        )
          throw Error("Missing compiled circuit.");
        continue;
      }
      verifyPreparedState(program.compiled, body, plan);
      return {
        ...planMetrics(program.compiled),
        checks,
        code: next,
        program,
        settings: plan,
        round,
        index,
      };
    }
  }
  async function start(agent: boolean, quick = false) {
    if (pending || !canRun || (!quick && !base) || task.current) return;
    const ctl = new AbortController();
    task.current = ctl;
    wait(true);
    warn("");
    setRequest(undefined);
    setHistory([]);
    const attempts: Attempt[] = [];
    report([]);
    const seen = new Set<string>();
    const limit = quick ? 1 : agent ? rounds : 1;
    const search = quick
      ? "objective"
      : !agent && !advanced
        ? "current"
        : scope;
    const variants = searchSettings(settings, search);
    if (quick || !advanced) setScope(search);
    const rejected: string[] = [];
    const record: SearchRecord = {
      id: crypto.randomUUID(),
      time: Date.now(),
      name,
      agent: agent ? backend : "Manual",
      scope: search,
      priority,
      limit,
      rounds: 0,
      count: 0,
      best: 0,
      failures: [],
      status: "checkpoint",
    };
    finish(undefined);
    storageError(false);
    let baseline: Attempt | undefined = base;
    let champion: Attempt | undefined = base;
    let idle = 0,
      saved = true,
      started = false;
    async function checkpoint(plan?: Attempt) {
      if (!saved) return;
      record.count = attempts.length;
      record.best = champion?.index ?? 0;
      try {
        await saveSearch(record, plan);
      } catch {
        saved = false;
        storageError(true);
      }
    }
    function exclude(reason: string) {
      record.failures.push(reason);
      report([...record.failures]);
    }
    try {
      if (!baseline) {
        setProgress(cn ? "正在综合基线" : "Building baseline");
        baseline = await compile(body, ctl.signal, settings, 0, 0);
      } else verifyPreparedState(baseline.program.compiled, body, settings);
      pin(baseline.program);
      champion = baseline;
      started = true;
      await checkpoint(baseline);
      ctl.signal.throwIfAborted();
      const cwd = agent ? (await workspaceAgentConfig(ctl.signal)).cwd : "";
      for (let i = 1; i <= limit; i++) {
        ctl.signal.throwIfAborted();
        record.rounds = i;
        const leader: Attempt = champion ?? baseline;
        const metrics = planMetrics(leader.program.compiled);
        const costs = heatLines(
          leader.program.compiled,
          leader.code,
          input.bodyOffset ?? 0,
        ).lines.slice(0, 3);
        const strategy = optimizationStrategy(
          priority,
          metrics,
          metrics.routing,
          idle,
        );
        const before = attempts.length;
        let next = code;
        if (agent) {
          setProgress(
            i + " / " + limit + (cn ? " · 请求建议" : " · Asking " + backend),
          );
          next = await proposeEdit(
            harnessClient,
            {
              backendId: backend,
              cwd,
              language: "python",
              selection: leader.code,
              instruction:
                "Optimize this FlagQuantum synthesis function. Keep the exact def main header. Only four-space indented assignments to simple locals and one final return. Use unsigned decimal constants, +, *, ** (literal 1..8) or % power of 2. No comments, imports, calls or blank lines. Exploit bounded UInt ranges (one-bit x satisfies x*x=x). Simplify the expression. Avoid extra powers or modulo. Seek lower cost than both baseline and prior candidates. " +
                JSON.stringify({
                  metrics,
                  hot: costs,
                  strategy,
                  xBits: settings.x,
                  yBits: settings.y,
                  width: settings.width,
                  depth: settings.depth,
                  objective: priority,
                  goal: quick ? "Minimize " + priority : goal,
                  rejected,
                  previous: attempts.slice(-3).map((a) => ({
                    compiler: planTitle(a, false).slice(0, 80),
                    source: a.code.slice(0, 200),
                    cost: planMetrics(a.program.compiled),
                  })),
                }),
            },
            ctl.signal,
          );
        }
        ctl.signal.throwIfAborted();
        if (seen.has(next.trim())) {
          record.status = "duplicate";
          break;
        }
        seen.add(next.trim());
        setCode(next);
        setEditing(false);
        if (next !== body || !agent) {
          try {
            verifyRewrite(body, next, settings);
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            exclude("R" + i + " · " + message);
            if (i === limit || !agent) throw e;
            rejected.push(message.slice(0, 100));
            if (++idle >= 2) {
              record.status = "plateau";
              break;
            }
            await checkpoint();
            continue;
          }
        }
        for (const [j, plan] of variants.entries()) {
          ctl.signal.throwIfAborted();
          if (next === body && j === 0) continue;
          const id =
            "R" + i + "/" + limit + " · " + (j + 1) + "/" + variants.length;
          setProgress(
            id + (cn ? " · 综合并验证" : " · Compiling and verifying"),
          );
          try {
            const invalid = hardwareError(plan, cn);
            if (invalid) throw Error(invalid);
            const a = await compile(
              next,
              ctl.signal,
              plan,
              i,
              attempts.length + 1,
            );
            ctl.signal.throwIfAborted();
            if (
              a.qubits > plan.width ||
              (plan.depth && a.depth > Number(plan.depth))
            )
              throw Error("Outside hardware limits.");
            attempts.push(a);
            setHistory([...attempts]);
            champion =
              rankPlans(
                [baseline, ...attempts],
                settings,
                priority,
                search === "all",
              ).best ?? baseline;
            await checkpoint(a);
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            if (
              ctl.signal.aborted ||
              /Active run changed|Verification stopped|Could not submit/.test(
                message,
              ) ||
              live.current.py.error
            )
              throw e;
            exclude(
              id +
                " · " +
                hardwareName(plan, cn) +
                " · " +
                plan.objective +
                " · " +
                message.slice(0, 210),
            );
          }
        }
        const progress = roundProgress(
          leader[priority],
          idle,
          attempts.slice(before).map((a) => a[priority]),
        );
        idle = progress.stale;
        if (progress.stop) {
          record.status = "plateau";
          break;
        }
        if (next === body && variants.length === 1)
          warn(cn ? "源码无变化" : "No source change proposed.");
        if (before === attempts.length) await checkpoint();
      }
    } catch (e) {
      if (!ctl.signal.aborted) {
        record.status = "failed";
        warn(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (ctl.signal.aborted) record.status = "stopped";
      else if (record.status === "checkpoint")
        record.status =
          record.failures.length && !attempts.length ? "failed" : "completed";
      if (started) {
        await checkpoint();
        finish({ ...record, count: attempts.length });
      }
      const best = champion?.index ? champion : undefined;
      if (best) {
        setRequest(best);
        setCode(best.code);
      } else if (attempts.length) setCode("");
      setProgress("");
      wait(false);
      task.current = null;
    }
  }
  const original = result && { program: result, settings };
  const after = verified && candidate && planMetrics(candidate.compiled);
  const keys = ["qubits", "depth", "pairs", "gates", "routing"] as const;
  const unchanged =
    metrics && after && keys.every((k) => metrics[k] === after[k]);
  const regressed =
    metrics &&
    after &&
    (["qubits", "depth", "pairs", "gates"] as const).every(
      (k) => after[k] >= metrics[k],
    ) &&
    (["qubits", "depth", "pairs", "gates"] as const).some(
      (k) => after[k] > metrics[k],
    );
  const rows = lineDiff(body, code);
  return (
    <section className="fq-plans fq-opt">
      <header>
        <h2>
          {archive
            ? cn
              ? "优化历史"
              : "Optimization history"
            : cn
              ? "优化程序"
              : "Optimize program"}
        </h2>
        <button
          aria-pressed={archive}
          disabled={pending}
          onClick={() => showArchive(!archive)}
        >
          {archive
            ? cn
              ? "返回优化"
              : "Back to optimization"
            : cn
              ? "优化历史"
              : "History"}
        </button>
        <button onClick={close}>{cn ? "返回源码" : "Back to source"}</button>
      </header>
      {storageFailed && (
        <p role="alert">
          {cn
            ? "本地历史写入失败，结果仅在本页可用。"
            : "History storage unavailable. Keep this page open for unsaved results."}
        </p>
      )}
      {archive ? (
        <OptimizationHistory
          restore={(p, n, id) => {
            studio.create(
              "polynomial",
              p.code,
              n +
                (cn ? " · 恢复 " : " · restored ") +
                (p.index ? "#" + p.index : "base"),
              p.settings,
              { id, index: p.index },
              p.program,
            );
            close();
          }}
        />
      ) : !result || !metrics ? (
        <>
          {progress && <p role="status">{progress}</p>}
          <p>
            {cn
              ? "先综合当前程序，获取逐行开销。"
              : "Compile the current program to measure its resource costs."}
          </p>
          {settings.input === "polynomial" && backends.length > 0 && (
            <div>
              <p>
                {cn
                  ? "快速优化会综合基线、发送函数和开销给"
                  : "Quick Optimize builds the baseline, shares the function and costs with"}{" "}
                {backend.toUpperCase()} ·{" "}
                {cn ? "1 次请求，最多 3 次综合" : "1 request, up to 3 builds"}
              </p>
              {waiting ? (
                <button onClick={() => task.current?.abort()}>
                  {cn ? "停止" : "Stop"}
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={!canRun || pending}
                  onClick={() => void start(true, true)}
                >
                  {cn ? "快速优化" : "Quick Optimize"}
                </button>
              )}
            </div>
          )}
          <button
            disabled={!canRun || pending}
            onClick={() => void py.synthesize(input)}
          >
            {cn ? "综合基线" : "Build baseline"}
          </button>
        </>
      ) : (
        <>
          {settings.input !== "polynomial" ? (
            <>
              <p>
                {cn
                  ? "当前量子操作尚不支持自动等价验证。保留源码，比较不同约束的综合结果。"
                  : "Automatic equivalence checks are available for UInt arithmetic. Keep this quantum program intact and explore different compiler constraints."}
              </p>
              <button onClick={explore}>
                {cn ? "探索综合方案" : "Explore plans"}
              </button>
            </>
          ) : (
            <>
              <div className="fq-opt-workbench">
                <div className="fq-opt-controls">
                  <h3>{cn ? "搜索配置" : "Search settings"}</h3>
                  <label>
                    {cn ? "优先降低" : "Minimize"}
                    <select
                      aria-label="Minimize"
                      value={priority}
                      disabled={pending}
                      onChange={(e) => {
                        const goal = e.target.value as Resource;
                        prioritize(goal);
                        if (history.length && base && request) {
                          const { best } = rankPlans(
                            [base, ...history],
                            settings,
                            goal,
                            scope === "all",
                          );
                          if (best) choose(best);
                        }
                      }}
                    >
                      {resources.map((k) => (
                        <option value={k} key={k}>
                          {metricName(k, cn)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    aria-expanded={advanced}
                    disabled={pending}
                    onClick={() => expand(!advanced)}
                  >
                    {cn ? "高级设置" : "Advanced"} {advanced ? "−" : "+"}
                  </button>
                  {advanced ? (
                    <>
                      <label>
                        {cn ? "编译范围" : "Compiler search"}
                        <select
                          aria-label="Compiler search"
                          value={scope}
                          disabled={pending}
                          onChange={(e) => {
                            setScope(e.target.value as typeof scope);
                            finish(undefined);
                            setHistory([]);
                            setRequest(undefined);
                            report([]);
                            warn("");
                          }}
                        >
                          <option value="current">
                            {cn ? "当前设置" : "Current settings"}
                          </option>
                          <option value="objective">
                            {cn ? "宽度与深度" : "Width + depth"}
                          </option>
                          {!(
                            settings.basis && settings.native !== undefined
                          ) && (
                            <option value="basis">
                              {cn ? "目标与门集" : "Objectives + bases"}
                            </option>
                          )}
                          {!settings.calibration && (
                            <option value="all">
                              {settings.chip
                                ? cn
                                  ? "含布局"
                                  : "Include layouts"
                                : cn
                                  ? "含拓扑"
                                  : "Objectives, bases & topology"}
                            </option>
                          )}
                        </select>
                      </label>
                      <div className="fq-opt-caption">
                        {hardwareName(settings, cn)} · ≤{" "}
                        {Math.min(
                          settings.width,
                          settings.chip?.readout.length ?? 16,
                        )}
                        q{" "}
                        {settings.depth &&
                          " · " +
                            metricName("depth", cn) +
                            " ≤ " +
                            settings.depth}
                      </div>
                      <div className="fq-opt-pair">
                        <label>
                          Agent
                          <select
                            aria-label="Optimization agent"
                            disabled={pending}
                            value={backend}
                            onChange={(e) => setBackend(e.target.value)}
                          >
                            {backends.map((b) => (
                              <option value={b} key={b}>
                                {b === "dsh" ? "DSH" : "Codex"}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          {cn ? "最多轮数" : "Max rounds"}
                          <select
                            aria-label="Max rounds"
                            value={rounds}
                            disabled={pending}
                            onChange={(e) => setRounds(Number(e.target.value))}
                          >
                            {[1, 2, 3, 4, 5].map((v) => (
                              <option key={v}>{v}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <label>
                        {cn ? "补充要求" : "Agent instructions"}
                        <textarea
                          aria-label="Optimization goal"
                          rows={3}
                          maxLength={600}
                          value={goal}
                          disabled={pending}
                          onChange={(e) => setGoal(e.target.value)}
                        />
                      </label>
                      <div className="fq-opt-caption">
                        {cn ? "上限" : "Up to"} {rounds}{" "}
                        {cn ? "次请求" : rounds === 1 ? "request" : "requests"}{" "}
                        · {rounds * options.length}{" "}
                        {cn
                          ? "次综合"
                          : rounds * options.length === 1
                            ? "build"
                            : "builds"}
                      </div>
                      <small>
                        {cn
                          ? "连续两轮无改善或重复时停止。"
                          : "Stops on a repeat or two rounds without improvement."}
                      </small>
                    </>
                  ) : (
                    <div className="fq-opt-caption">
                      {backend.toUpperCase()} ·{" "}
                      {cn
                        ? "1 次请求，2 个编译目标，沿用当前硬件。"
                        : "1 request · 2 objectives · current hardware"}
                    </div>
                  )}
                  {pending ? (
                    <button
                      onClick={() => {
                        task.current?.abort();
                        if (updating) void py.cancel();
                      }}
                    >
                      {cn ? "停止" : "Stop"}
                    </button>
                  ) : (
                    <button
                      className="primary"
                      disabled={
                        !canRun ||
                        !backends.length ||
                        (advanced && !goal.trim())
                      }
                      onClick={() => void start(true, !advanced)}
                    >
                      {advanced
                        ? cn
                          ? "请求建议并验证"
                          : "Suggest & verify"
                        : cn
                          ? "快速优化"
                          : "Quick Optimize"}
                    </button>
                  )}
                  {!code && (
                    <button
                      disabled={pending}
                      onClick={() => {
                        setEditing(true);
                        setCode(body);
                      }}
                    >
                      {cn ? "手动修改" : "Edit candidate"}
                    </button>
                  )}
                  <small>
                    {!backends.length &&
                      (cn ? "Agent 暂不可用。" : "Agent unavailable. ")}
                    {cn
                      ? "发送函数、目标和实测开销。"
                      : "Shares function, goal and costs with the selected agent."}
                  </small>
                </div>
                <div className="fq-opt-center">
                  {outcome && (
                    <p role="status">
                      {statusText(outcome.status, cn)} · {outcome.rounds}/
                      {outcome.limit} {cn ? "轮" : "rounds"} · {outcome.count}{" "}
                      {cn ? "已验证" : "verified"}
                    </p>
                  )}
                  {progress && <p role="status">{progress}</p>}
                  {base && (
                    <SynthesisFrontier
                      base={base}
                      history={history}
                      selected={request}
                      goal={priority}
                      across={scope === "all"}
                      choose={choose}
                      pending={pending}
                    />
                  )}
                </div>
                <div className="fq-opt-summary">
                  {request && (
                    <p>
                      <strong>
                        #{request.index} · R{request.round}
                      </strong>
                      <br />
                      {planTitle(request, cn)}
                    </p>
                  )}
                  <div>
                    <h3>
                      {regressed
                        ? cn
                          ? "资源开销增加，建议保留基线"
                          : "Higher cost · keep baseline"
                        : unchanged
                          ? cn
                            ? "资源用量无变化"
                            : "Resource usage unchanged"
                          : cn
                            ? "资源变化"
                            : "Resource changes"}
                    </h3>
                    {keys.map((k, i) => (
                      <div key={k}>
                        <span>
                          {
                            (cn
                              ? ["比特", "深度", "双比特门", "总门数", "路由门"]
                              : [
                                  "Qubits",
                                  "Depth",
                                  "Two-qubit gates",
                                  "Gates",
                                  "Routing gates",
                                ])[i]
                          }
                        </span>
                        <b>
                          {metrics[k] ?? "—"}
                          {after && " → " + (after[k] ?? "—")}
                        </b>
                      </div>
                    ))}
                  </div>
                  <div>
                    <h3>{cn ? "基线源码热点" : "Baseline hotspots"}</h3>
                    {hot.length ? (
                      hot.map((l) => (
                        <div key={l.line}>
                          <code>
                            L{l.line}　{body.split("\n")[l.line - 1]?.trim()}
                          </code>
                          <span>
                            {l.count} {cn ? "门" : "gates"} · {l.aux ?? "—"}{" "}
                            {cn ? "辅助比特" : "aux"}
                          </span>
                        </div>
                      ))
                    ) : (
                      <p>{cn ? "缺少逐门映射" : "Source map unavailable"}</p>
                    )}
                  </div>
                </div>
              </div>
              {failures.length > 0 && (
                <details open={!history.length}>
                  <summary>
                    {failures.length}{" "}
                    {cn ? "个未通过的方案" : "excluded attempts"}
                  </summary>
                  {failures.map((m, i) => (
                    <p key={i}>{m}</p>
                  ))}
                </details>
              )}
              {code && (
                <>
                  <div className="fq-opt-code">
                    {["old", "new"].map((side) => (
                      <div key={side}>
                        <h3>
                          {side === "old"
                            ? cn
                              ? "原始源码"
                              : "Original"
                            : cn
                              ? "候选源码"
                              : "Candidate"}
                        </h3>
                        <pre>
                          {rows.map((r, i) => (
                            <div key={i} data-kind={r.kind}>
                              {(side === "old" ? r.oldLine : r.newLine) !== null
                                ? r.text || " "
                                : " "}
                            </div>
                          ))}
                        </pre>
                      </div>
                    ))}
                  </div>
                  <details
                    open={editing}
                    onToggle={(e) => setEditing(e.currentTarget.open)}
                  >
                    <summary>
                      {cn ? "编辑候选源码" : "Edit proposed source"}
                    </summary>
                    <textarea
                      aria-label="Candidate source"
                      disabled={pending}
                      value={code}
                      maxLength={16000}
                      onChange={(e) => {
                        setCode(e.target.value);
                        setRequest(undefined);
                        warn("");
                      }}
                    />
                  </details>
                  {verified && original && (
                    <>
                      <p role="status">
                        {(cn
                          ? "已逐一验证输入组合数 "
                          : "UInt input pairs checked · ") +
                          request.checks}{" "}
                        ·{" "}
                        {cn
                          ? "基线和候选的均匀输入输出态均已验证，包含相对相位和辅助比特。"
                          : "Uniform input verified for both circuits, including relative phases and clean ancillas."}{" "}
                        <strong>
                          {cn ? "仅适用当前位宽" : "Only valid for"} x: UInt(
                          {settings.x}), y: UInt({settings.y})
                        </strong>
                      </p>
                    </>
                  )}
                  <header>
                    <button
                      disabled={pending}
                      onClick={() => {
                        warn("");
                        setCode("");
                        setHistory([]);
                        finish(undefined);
                        report([]);
                        setRequest(undefined);
                      }}
                    >
                      {cn ? "拒绝" : "Reject"}
                    </button>
                    {!verified ? (
                      <button
                        disabled={!canRun || pending || body === code}
                        onClick={() => void start(false)}
                      >
                        {cn ? "验证候选" : "Verify candidate"}
                      </button>
                    ) : (
                      <button
                        className={regressed ? "" : "primary"}
                        disabled={pending || !canRun}
                        onClick={() => {
                          studio.create(
                            "polynomial",
                            code,
                            name +
                              (regressed || unchanged
                                ? " · candidate"
                                : " · optimized") +
                              " · UInt(" +
                              settings.x +
                              ", " +
                              settings.y +
                              ")",
                            request.settings,
                            outcome && !storageFailed
                              ? { id: outcome.id, index: request.index }
                              : undefined,
                            request.program,
                          );
                          close();
                        }}
                      >
                        {regressed
                          ? cn
                            ? "仍另存副本"
                            : "Save higher-cost copy"
                          : cn
                            ? "接受并另存"
                            : "Accept as copy"}
                      </button>
                    )}
                  </header>
                  {verified && original && candidate && (
                    <SynthesisDiff
                      base={original}
                      key={request.index}
                      candidate={{
                        program: candidate,
                        settings: request.settings,
                      }}
                    />
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
      {(error || issue) && <p role="alert">{error || issue}</p>}
    </section>
  );
}
