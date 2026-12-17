import { useState } from "react";
import type { Trial } from "../hooks/useExploration";
import { basisName, hardwareName } from "../state/synthesis-hardware";
import { type Axis, recommendPlan } from "../state/synthesis-explore";
import { percent } from "../state/synthesis-noise";
import { useLocale } from "./Locale";

type Result = Record<Axis, number> & { row: Trial };

export function SynthesisRecommendation({
  results,
  base,
  target,
  current,
  labels,
  axes,
  apply,
  disabled,
}: {
  results: Result[];
  base?: Result;
  target: Trial["settings"];
  current: string;
  labels: Record<Axis, string>;
  axes: Axis[];
  apply: (row: Trial) => void;
  disabled: boolean;
}) {
  const { chinese: cn } = useLocale();
  const [priority, setPriority] = useState<Axis>(
    target.chip ? "cost" : target.objective === "width" ? "qubits" : "depth",
  );
  const [across, setAcross] = useState(false);
  const goal =
    priority && axes.includes(priority)
      ? priority
      : target.objective === "width"
        ? "qubits"
        : "depth";
  const { best, count, order } = recommendPlan(
    results,
    target,
    goal,
    current,
    across,
  );
  const same = best?.row.source === current;
  const switchChip =
    best &&
    JSON.stringify(best.row.settings.chip) !== JSON.stringify(target.chip);
  const changed =
    switchChip || (best && best.row.settings.line !== target.line);
  const format = (k: Axis, n: number) =>
    k === "cost"
      ? (n / 10000).toFixed(4)
      : k === "tvd"
        ? percent(n / 10000)
        : n;
  return (
    <section className="fq-recommend">
      <header>
        <h3>
          {cn ? "推荐方案" : "Recommendation"}
          {best && " #" + best.row.id}
        </h3>
        <label>
          {cn ? "优先降低" : "Minimize"}
          <select
            aria-label={cn ? "推荐目标" : "Recommendation goal"}
            value={goal}
            onChange={(e) => setPriority(e.target.value as Axis)}
          >
            {axes.map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
        </label>
        {!target.chip && !target.calibration && (
          <label>
            <input
              type="checkbox"
              checked={across}
              onChange={(e) => setAcross(e.target.checked)}
            />
            {cn ? "允许更换拓扑" : "Allow topology changes"}
          </label>
        )}
        {best &&
          (same ? (
            <strong>
              {cn ? "当前方案排名第一" : "Current plan ranks first"}
            </strong>
          ) : (
            <button
              className="primary"
              disabled={disabled}
              onClick={() => apply(best.row)}
            >
              {switchChip
                ? cn
                  ? "切换芯片并应用"
                  : "Switch chip & apply"
                : changed
                  ? cn
                    ? "切换拓扑并应用"
                    : "Switch topology & apply"
                  : cn
                    ? "应用推荐"
                    : "Apply recommendation"}
            </button>
          ))}
      </header>
      {!best ? (
        <p>
          {cn
            ? "当前拓扑和资源限制下没有成功的方案。"
            : "No successful plan matches the selected topology and resource limits."}
        </p>
      ) : (
        <>
          <p>
            {hardwareName(best.row.settings, cn)}{" "}
            {target.chip &&
              (best.row.settings.fixedLayout
                ? cn
                  ? "原始布局"
                  : "Fixed layout"
                : cn
                  ? "自动布局"
                  : "Auto layout")}{" "}
            · {basisName(best.row.settings, cn)} ·{" "}
            {cn ? "符合条件的方案数" : "Eligible plans"} {count} ·{" "}
            {cn
              ? "依次取最小值，平局时比较下一项"
              : "Lowest first, ties broken in order"}{" "}
            · {order.map((k) => labels[k]).join(" → ")}
          </p>
          {changed && (
            <p className="fq-tradeoff">
              {switchChip
                ? cn
                  ? "需要切换芯片"
                  : "Chip change required"
                : cn
                  ? "需要切换拓扑"
                  : "Topology change required"}{" "}
              · {hardwareName(target, cn)} →{" "}
              {hardwareName(best.row.settings, cn)}
            </p>
          )}
          {base && base !== best && (
            <div className="fq-gains">
              <div>
                <span>{cn ? "基线 → 推荐" : "Base → Recommended"}</span>
                <b>
                  #{base.row.id} → #{best.row.id}
                </b>
              </div>
              {axes.map((k) => {
                const d = best[k] - base[k];
                return (
                  <div key={k}>
                    <span>{labels[k]}</span>
                    <b>
                      {d !== 0 && <>{format(k, base[k])} → </>}
                      {format(k, best[k])}
                    </b>
                    {d !== 0 && (
                      <small
                        className={
                          d > 0 ? "fq-tradeoff" : d < 0 ? "fq-saving" : ""
                        }
                      >
                        {(d > 0 ? "+" : "−") +
                          (k === "tvd"
                            ? (Math.abs(d) / 100).toFixed(2) +
                              (cn ? " 个百分点" : " pp")
                            : format(k, Math.abs(d)))}
                      </small>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
