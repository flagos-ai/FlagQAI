import { SynthesisDiff } from "./SynthesisDiff";
import { hardwareName, basisName } from "../state/synthesis-hardware";
import { useMemo, useState } from "react";
import {
  compareModules,
  planMetrics,
  type Plan,
} from "../state/synthesis-comparison";
import type { SynthesisSettings } from "../state/synthesis-recipe";
import { operationLabel } from "./OperationBar";
import { useLocale } from "./Locale";
import "./synthesis-compare.css";

function summary(s: SynthesisSettings, cn: boolean) {
  return [
    s.objective === "depth"
      ? cn
        ? "深度优先"
        : "Depth"
      : cn
        ? "宽度优先"
        : "Width",
    hardwareName(s, cn) +
      (s.chip
        ? s.fixedLayout
          ? " · Fixed"
          : " · Auto"
        : s.line && s.fabric === "custom"
          ? " " + s.edges
          : ""),
    basisName(s, cn),
    "≤ " +
      Math.min(s.width, s.chip?.readout.length ?? s.width) +
      (cn ? " 比特" : " qubits"),
    s.depth && "D ≤ " + s.depth,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Change({ a, b }: { a: number | null; b: number | null }) {
  if (a === null || b === null) return <span>—</span>;
  const delta = b - a;
  return (
    <b className="fq-plan-delta" data-sign={Math.sign(delta)}>
      {delta > 0 ? "+" : ""}
      {delta}
    </b>
  );
}

export function SynthesisCompare({
  plans,
  settings,
  body,
  offset,
  source,
  baseId,
  pin,
  choose,
  run,
  configure,
  canRun,
  busy,
  inspect,
}: {
  plans: Plan[];
  settings: SynthesisSettings;
  body: string;
  offset: number;
  source: string;
  baseId: string;
  pin: (id: string) => void;
  choose: (s: SynthesisSettings) => void;
  run: (s: SynthesisSettings) => void;
  configure: () => void;
  canRun: boolean;
  busy: boolean;
  inspect: (plan: Plan, id?: string) => void;
}) {
  const { chinese: cn } = useLocale();
  const [only, setOnly] = useState(false);
  const current = plans.find((p) => p.program.origin?.source === source);
  const others = plans.filter((p) => p !== current);
  const base =
    others.find((p) => p.program.id === baseId) ?? others[0] ?? current;
  const candidate = current !== base ? current : undefined;
  const a = base?.program.compiled,
    b = candidate?.program.compiled;
  const rows = useMemo(
    () => (a && b ? compareModules(a, b, body, offset) : []),
    [a, b, body, offset],
  );
  const changed = rows.filter((row) => row.changed);
  const before = a && planMetrics(a),
    after = b && planMetrics(b);
  const titles = cn
    ? ["量子比特", "深度", "门数", "双比特门", "路由门"]
    : ["Qubits", "Depth", "Gates", "Two-qubit", "Routing"];
  const options = plans.map((p) => (
    <option key={p.program.id} value={p.program.id}>
      {summary(p.settings, cn)}
    </option>
  ));
  const swap = () => {
    if (base && candidate) {
      pin(candidate.program.id);
      choose(base.settings);
    }
  };
  const alternate: typeof settings = settings.chip
    ? { ...settings, fixedLayout: !settings.fixedLayout }
    : settings.calibration
      ? {
          ...settings,
          objective: settings.objective === "depth" ? "width" : "depth",
        }
      : { ...settings, line: !settings.line };
  return (
    <div className="fq-plans">
      <header>
        <h2>{cn ? "综合方案对比" : "Compare synthesis plans"}</h2>
        <button disabled={busy} onClick={configure}>
          {cn ? "调整约束" : "Edit constraints"}
        </button>
      </header>
      {base && (
        <div className="fq-plan-choices">
          <label>
            {cn ? "基线" : "Baseline"}
            <select
              disabled={busy || plans.length < 2}
              value={base.program.id}
              onChange={(e) => {
                if (e.target.value === candidate?.program.id) swap();
                else pin(e.target.value);
              }}
            >
              {options}
            </select>
          </label>
          <button
            aria-label={cn ? "交换方案" : "Swap plans"}
            disabled={!candidate || busy}
            onClick={swap}
          >
            ⇄
          </button>
          <label>
            {cn ? "候选方案" : "Candidate"}
            <select
              disabled={busy || plans.length < 2}
              value={candidate?.program.id ?? ""}
              onChange={(e) => {
                const next = plans.find((p) => p.program.id === e.target.value);
                if (next === base) swap();
                else if (next) {
                  pin(base.program.id);
                  choose(next.settings);
                }
              }}
            >
              {!candidate && (
                <option value="" disabled>
                  {current ? summary(alternate, cn) : summary(settings, cn)}
                </option>
              )}
              {options}
            </select>
          </label>
        </div>
      )}
      {!candidate || !base || !before || !after ? (
        <section className="fq-plan-empty">
          <h3>
            {!base
              ? cn
                ? "先综合基线方案"
                : "Synthesize a baseline"
              : cn
                ? "综合第二个方案"
                : "Synthesize a second plan"}
          </h3>
          <p>
            {!base
              ? summary(settings, cn)
              : current
                ? cn
                  ? "保持源码、输入和其他约束不变，仅切换拓扑。"
                  : "Keep the same source, inputs and constraints. Change only the topology."
                : cn
                  ? "当前约束尚未综合，完成后将与基线对比。"
                  : "Run the current constraints to compare against the baseline."}
          </p>
          <button
            className="primary"
            disabled={!canRun}
            onClick={() => {
              if (base) pin(base.program.id);
              run(current ? alternate : settings);
            }}
          >
            {busy
              ? cn
                ? "综合中…"
                : "Synthesizing…"
              : !base
                ? cn
                  ? "综合基线"
                  : "Synthesize baseline"
                : current
                  ? settings.chip
                    ? cn
                      ? "综合另一布局"
                      : "Synthesize alternate layout"
                    : settings.calibration
                      ? cn
                        ? "切换优化目标并综合"
                        : "Synthesize alternate objective"
                      : alternate.line && alternate.fabric
                        ? (cn ? "综合 " : "Synthesize ") +
                          hardwareName(alternate, cn)
                        : alternate.line
                          ? cn
                            ? "综合线性拓扑"
                            : "Synthesize linear chain"
                          : cn
                            ? "综合无限制拓扑"
                            : "Synthesize unrestricted"
                  : cn
                    ? "综合候选方案"
                    : "Synthesize candidate"}
          </button>
        </section>
      ) : (
        <>
          {a?.version !== b?.version && (
            <p>
              {cn ? "SDK 版本不同" : "Different SDK versions"} · {a?.version} →{" "}
              {b?.version}
            </p>
          )}
          <div className="fq-plan-metrics">
            {(Object.keys(before) as (keyof typeof before)[]).map((key, i) => (
              <div key={key}>
                <span>{titles[i]}</span>
                <strong>
                  {before[key] ?? "—"} → {after[key] ?? "—"}
                </strong>
                <Change a={before[key]} b={after[key]} />
              </div>
            ))}
          </div>
          {base && candidate && (
            <SynthesisDiff
              key={base.program.id + candidate.program.id}
              base={base}
              candidate={candidate}
            />
          )}
          <header>
            <h3>
              {cn ? "物理电路 · 模块变化" : "Physical circuit · Module changes"}{" "}
              <small>
                {changed.length} / {rows.length}
              </small>
            </h3>
            {rows.length > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={only}
                  onChange={(e) => setOnly(e.target.checked)}
                />
                {cn ? "仅看变化" : "Changes only"}
              </label>
            )}
          </header>
          {!rows.length ? (
            <p>
              {cn
                ? "缺少逐门映射，请重新综合。"
                : "Module comparison needs source maps. Synthesize both plans again."}
            </p>
          ) : only && !changed.length ? (
            <p>{cn ? "没有模块发生变化。" : "No module changes."}</p>
          ) : (
            <div className="fq-plan-table">
              <table aria-label={cn ? "模块变化" : "Module changes"}>
                <thead>
                  <tr>
                    {(cn
                      ? [
                          "操作",
                          "门数",
                          "深度",
                          "双比特门",
                          "路由门",
                          "查看电路",
                        ]
                      : [
                          "Operation",
                          "Gates",
                          "Depth",
                          "Two-qubit",
                          "Routing",
                          "Inspect",
                        ]
                    ).map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(only ? changed : rows).map((r) => (
                    <tr key={r.key} data-changed={r.changed}>
                      <th>
                        {operationLabel((r.after ?? r.before)!.op, cn)}
                        {r.changed && (
                          <small>
                            {!r.before
                              ? cn
                                ? "新增"
                                : "Added"
                              : !r.after
                                ? cn
                                  ? "移除"
                                  : "Removed"
                                : cn
                                  ? "变化"
                                  : "Changed"}
                          </small>
                        )}
                      </th>
                      {(["count", "depth", "pairs", "routing"] as const).map(
                        (k) => (
                          <td key={k}>
                            {k === "routing" && before.routing === null
                              ? "—"
                              : (r.before?.[k] ?? "—")}{" "}
                            →{" "}
                            {k === "routing" && after.routing === null
                              ? "—"
                              : (r.after?.[k] ?? "—")}
                          </td>
                        ),
                      )}
                      <td>
                        {r.before && (
                          <button
                            onClick={() => inspect(base, r.before?.op.site.id)}
                          >
                            {cn ? "基线" : "Baseline"}
                          </button>
                        )}
                        {r.after && (
                          <button
                            onClick={() =>
                              inspect(candidate, r.after?.op.site.id)
                            }
                          >
                            {cn ? "候选" : "Candidate"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <footer>
            {cn
              ? "基线 → 候选。模块深度独立计算，共享门可关联多个模块。"
              : "Baseline → candidate. Depth is local to each module. Fused gates can appear in multiple modules."}
          </footer>
        </>
      )}
    </div>
  );
}
