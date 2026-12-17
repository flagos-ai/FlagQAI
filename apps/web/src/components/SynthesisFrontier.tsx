import { useState } from "react";
import {
  frontier,
  rankPlans,
  resources,
  type Resource,
  type Costs,
} from "../state/synthesis-explore";
import { basisName, hardwareName } from "../state/synthesis-hardware";
import type { Plan } from "../state/synthesis-comparison";
import { useLocale } from "./Locale";

export type SearchPlan = Plan &
  Costs & { checks: number; code: string; round: number; index: number };
export const metricName = (k: Resource, cn: boolean) =>
  (cn
    ? { qubits: "比特", depth: "深度", pairs: "双比特门", gates: "总门数" }
    : {
        qubits: "Qubits",
        depth: "Depth",
        pairs: "Two-qubit gates",
        gates: "Gates",
      })[k];
export function planTitle(p: SearchPlan, cn: boolean) {
  const s = p.settings;
  return [
    hardwareName(s, cn),
    s.chip ? (s.fixedLayout ? "Fixed" : "Auto") : null,
    s.objective === "depth"
      ? cn
        ? "深度优先"
        : "Depth"
      : cn
        ? "宽度优先"
        : "Width",
    basisName(s, cn),
  ]
    .filter(Boolean)
    .join(" · ");
}
export function SynthesisFrontier({
  base,
  history,
  selected,
  goal,
  across,
  choose,
  pending,
}: {
  base: SearchPlan;
  history: SearchPlan[];
  selected?: SearchPlan;
  goal: Resource;
  across: boolean;
  choose: (p: SearchPlan) => void;
  pending: boolean;
}) {
  const { chinese: cn } = useLocale();
  const [axis, setAxis] = useState<Resource>("depth");
  const [only, filter] = useState(false);
  const plans = [base, ...history];
  const { best, front, order } = rankPlans(plans, base.settings, goal, across);
  const projected = [...frontier(plans, "qubits", axis)].sort(
    (a, b) => a.qubits - b.qubits,
  );
  const label = (p: SearchPlan) =>
    p.index ? "#" + p.index : cn ? "基线" : "Base";
  const lo = Math.min(...plans.map((p) => p.qubits)),
    hi = Math.max(...plans.map((p) => p.qubits));
  const bottom = Math.min(...plans.map((p) => p[axis])),
    top = Math.max(...plans.map((p) => p[axis]));
  const x = (n: number) =>
    hi === lo ? 207 : 48 + (314 * (n - lo)) / (hi - lo);
  const y = (n: number) =>
    top === bottom ? 90 : 152 - (124 * (n - bottom)) / (top - bottom);
  const visible = only && history.length && front.size ? [...front] : plans;
  const points = visible.filter(
    (p, i) =>
      visible.findIndex((q) => q.qubits === p.qubits && q[axis] === p[axis]) ===
      i,
  );
  const focus = selected ?? (pending ? best : base) ?? base;
  const deciding = best && order.find((k) => best[k] !== base[k]);
  return (
    <div className="fq-opt-plot">
      <header>
        <h3>{cn ? "帕累托前沿" : "Pareto frontier"}</h3>
        <select
          aria-label="Vertical axis"
          value={axis}
          onChange={(e) => setAxis(e.target.value as Resource)}
        >
          {resources.slice(1).map((k) => (
            <option key={k} value={k}>
              {metricName(k, cn)}
            </option>
          ))}
        </select>
      </header>
      <svg
        viewBox="0 0 390 196"
        role="group"
        aria-label={metricName(axis, cn) + " / " + metricName("qubits", cn)}
      >
        {Array.from(new Set([bottom, Math.round((top + bottom) / 2), top])).map(
          (v) => (
            <g key={v}>
              <line x1={39} x2={373} y1={y(v)} y2={y(v)} />
              <text x={32} y={y(v) + 4} textAnchor="end">
                {v}
              </text>
            </g>
          ),
        )}
        {Array.from(new Set([lo, Math.round((lo + hi) / 2), hi])).map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={18} y2={162} />
            <text x={x(v)} y={177} textAnchor="middle">
              {v}
            </text>
          </g>
        ))}
        <text x={207} y={194} textAnchor="middle">
          {metricName("qubits", cn)}
        </text>
        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          points={projected
            .map((p) => [x(p.qubits), y(p[axis])].join(","))
            .join(" ")}
        />
        {points.map((p) => {
          const group = visible.filter(
            (a) => a.qubits === p.qubits && a[axis] === p[axis],
          );
          const active = group.includes(focus);
          const next = group[(group.indexOf(focus) + 1) % group.length];
          const click = () => {
            if (!pending) choose(next);
          };
          const title =
            group.map(label).join(", ") +
            " · " +
            p.qubits +
            "q · " +
            metricName(axis, cn) +
            " " +
            p[axis];
          return (
            <g
              key={p.index}
              transform={"translate(" + x(p.qubits) + "," + y(p[axis]) + ")"}
              role="button"
              aria-label={title}
              tabIndex={pending ? -1 : 0}
              onClick={click}
              onKeyDown={(e) => {
                if (["Enter", " "].includes(e.key)) {
                  e.preventDefault();
                  click();
                }
              }}
            >
              <title>{title}</title>
              <circle
                r="11"
                fill="transparent"
                stroke={active ? "var(--accent)" : "none"}
                strokeWidth="1.6"
              />
              <circle
                r="6"
                fill={
                  group.some((a) => projected.includes(a))
                    ? "var(--accent)"
                    : "var(--quiet)"
                }
              />
              <text
                x={x(p.qubits) > 210 ? -15 : 15}
                y={4}
                textAnchor={x(p.qubits) > 210 ? "end" : "start"}
              >
                {label(active ? focus : p)}
                {group.length > 1 ? " ×" + group.length : ""}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="fq-opt-caption">
        {cn
          ? "蓝色为两轴前沿 · 点击重叠点切换"
          : "Blue · two-axis frontier. Click stacked points to cycle."}
      </div>
      {history.length > 0 && (
        <>
          <header>
            <b>
              {front.size} / {plans.length}{" "}
              {cn ? "四指标非支配方案" : "on the four-metric frontier"}
            </b>
            <button aria-pressed={only} onClick={() => filter(!only)}>
              {cn ? "仅前沿" : "Frontier only"}
            </button>
          </header>
          <div className="fq-rounds">
            {history
              .filter((p) => !only || front.has(p))
              .map((p) => (
                <button
                  key={p.index}
                  disabled={pending}
                  aria-pressed={p === selected}
                  onClick={() => choose(p)}
                  title={planTitle(p, cn)}
                >
                  <b>{label(p)}</b>
                  <span>
                    {cn ? "轮" : "R"}
                    {p.round} · {p.qubits}q · {metricName("depth", cn)}{" "}
                    {p.depth} · {p.pairs} 2Q
                  </span>
                  <b>{p === best ? "★" : front.has(p) ? "◆" : ""}</b>
                </button>
              ))}
          </div>
          {best && (
            <div className="fq-choice">
              <button disabled={pending} onClick={() => choose(best)}>
                {cn ? "推荐 " : "Recommended "}
                {label(best)}
              </button>
              {best === base
                ? cn
                  ? "基线已最优或并列。"
                  : "Baseline leads or ties."
                : deciding && (
                    <span>
                      {metricName(deciding, cn)} {base[deciding]} →{" "}
                      {best[deciding]}
                    </span>
                  )}
              <small>
                {cn ? "优先顺序" : "Priority"} ·{" "}
                {order.map((k) => metricName(k, cn)).join(" → ")}
              </small>
            </div>
          )}
        </>
      )}
    </div>
  );
}
