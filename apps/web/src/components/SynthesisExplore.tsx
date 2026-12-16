import { SynthesisRecommendation } from "./SynthesisRecommendation";
import { library } from "./SynthesisChip";
import { pittsburgh, demo } from "../state/synthesis-chip";
import { percent } from "../state/synthesis-noise";
import { hardwareName, basisName } from "../state/synthesis-hardware";
import { useMemo, useState } from "react";
import type { Trial, useExploration } from "../hooks/useExploration";
import { frontier, type Axis } from "../state/synthesis-explore";
import { planMetrics } from "../state/synthesis-comparison";
import { useLocale } from "./Locale";
import "./synthesis-explore.css";

export function SynthesisExplore({
  batch,
  current,
  apply,
  applied,
  restore,
  canRun,
  open,
}: {
  batch: ReturnType<typeof useExploration>;
  current: string;
  apply: (row: Trial) => void;
  applied?: number;
  restore: () => void;
  canRun: boolean;
  open: (row: Trial, baseline?: Trial) => void;
}) {
  const { chinese: cn } = useLocale();
  const { active, rows, both, setBoth, start, finish, finishing, preview } =
    batch;
  const [chosenX, setX] = useState<Axis>("depth"),
    [chosenY, setY] = useState<Axis>(
      preview[0].settings.chip ? "cost" : "gates",
    );
  const [chosenSort, setSort] = useState<Axis>(
      preview[0].settings.chip ? "cost" : "gates",
    ),
    [desc, setDesc] = useState(false);
  const [selected, pick] = useState(0),
    [only, setOnly] = useState(false);
  const { targets, setDevices } = batch;
  const devices = Array.from(
    new Map(
      [...targets, pittsburgh, demo, ...library()].map((c) => [
        JSON.stringify(c),
        c,
      ]),
    ).values(),
  );
  const labels = {
    cost: cn ? "误差成本" : "Error cost",
    swaps: "SWAP",
    qubits: cn ? "量子比特" : "Qubits",
    depth: cn ? "深度" : "Depth",
    gates: cn ? "门数" : "Gates",
    tvd: "TVD",
    pairs: cn ? "双比特门" : "Two-qubit",
  };
  const calibrated = !!preview[0]?.settings.calibration;
  const axes = (Object.keys(labels) as Axis[]).filter((k) =>
    k === "cost" || k === "swaps"
      ? !!targets.length
      : calibrated || k !== "tvd",
  );
  const x = axes.includes(chosenX)
    ? chosenX
    : chosenY === "depth"
      ? "qubits"
      : "depth";
  const y = axes.includes(chosenY)
    ? chosenY
    : x === "gates"
      ? "pairs"
      : "gates";
  const sort = axes.includes(chosenSort) ? chosenSort : "gates";
  // Compare to the displayed precision so floating-point noise cannot break ties.
  const display = (k: Axis, n: number) =>
    k === "cost"
      ? (n / 10000).toFixed(4)
      : k === "tvd"
        ? percent(n / 10000)
        : n;

  const results = useMemo(
    () =>
      rows.flatMap((row) =>
        row.program
          ? [
              {
                ...planMetrics(row.program.compiled),
                cost: Math.round((row.cost ?? NaN) * 10000),
                swaps: row.swaps ?? NaN,
                tvd: row.noise ? Math.round(row.noise.tvd * 10000) : NaN,
                row,
              },
            ]
          : [],
      ),
    [rows],
  );
  const front = frontier(results, x, y);
  const baseline = results.find((r) => r.row.id === selected) ?? results[0];
  const sorted = [...results].sort(
    (a, b) => (a[sort] - b[sort]) * (desc ? -1 : 1),
  );
  const points = new Map<string, typeof results>();
  for (const r of results) {
    const k = r[x] + "/" + r[y];
    points.set(k, [...(points.get(k) ?? []), r]);
  }
  function scale(axis: Axis, t: number) {
    const vals = results.map((r) => r[axis]),
      lo = Math.min(...vals),
      hi = Math.max(...vals);
    return hi === lo ? 0.5 : (t - lo) / (hi - lo);
  }
  const coords = (r: (typeof results)[number]) => [
    100 + scale(x, r[x]) * 510,
    168 - scale(y, r[y]) * 132,
  ];
  const chooseAxis = (axis: Axis, other: Axis, set: (a: Axis) => void) => (
    <select
      aria-label={set === setX ? "Pareto X" : "Pareto Y"}
      value={axis}
      onChange={(e) => set(e.target.value as Axis)}
    >
      {axes.map((k) => (
        <option key={k} disabled={k === other} value={k}>
          {labels[k]}
        </option>
      ))}
    </select>
  );
  const ticks = (axis: Axis) => {
    const values = results.map((r) => r[axis]);
    const lo = Math.min(...values),
      hi = Math.max(...values);
    return [...new Set([lo, Math.round((lo + hi) / 2), hi])];
  };
  const placed: number[][] = [];
  const total = preview.length;
  return (
    <div className="fq-plans fq-explore">
      <header>
        <h2>{cn ? "探索综合方案" : "Explore synthesis plans"}</h2>
        <label>
          <input
            type="checkbox"
            checked={both}
            disabled={!!active}
            onChange={(e) => {
              setBoth(e.target.checked);
              pick(0);
              setOnly(false);
            }}
          />
          {cn ? "同时探索两种门集" : "Include both gate bases"}
        </label>
        {active ? (
          <button disabled={finishing} onClick={finish}>
            {cn ? "停止后续任务" : "Stop after current"}
          </button>
        ) : (
          <button
            className="primary"
            disabled={!canRun}
            onClick={() => {
              pick(0);
              setOnly(false);
              start();
            }}
          >
            {cn ? "探索 " + total + " 个方案" : "Explore " + total + " plans"}
          </button>
        )}
      </header>
      {!!targets.length && (
        <fieldset className="fq-chip-set" disabled={!!active}>
          <legend>{cn ? "参与对比的芯片" : "Compare chips"}</legend>
          {devices.map((chip, i) => {
            const checked = i < targets.length;
            return (
              <label key={JSON.stringify(chip)}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={i === 0}
                  onChange={() => {
                    setDevices(
                      checked
                        ? targets.filter((_, j) => j !== i)
                        : [...targets, chip],
                    );
                    pick(0);
                    setOnly(false);
                  }}
                />
                {chip.name}
              </label>
            );
          })}
          <small>
            {cn
              ? "误差成本按读出和双比特门误差加总，仅供估算。不同校准来源可能影响排名。"
              : "Error cost sums readout and two-qubit rates. Estimates depend on calibration source."}
          </small>
        </fieldset>
      )}
      {applied !== undefined && (
        <div className="fq-plan-undo" role="status">
          {cn ? "已应用方案" : "Applied plan"} #{applied} ·{" "}
          {cn ? "已复用综合结果" : "Using saved circuit"}
          <button disabled={!!active} onClick={restore}>
            {cn ? "撤销应用" : "Undo apply"}
          </button>
        </div>
      )}
      <p role="status">
        {active
          ? (cn ? "正在综合" : "Synthesizing") +
            " " +
            active.id +
            " / " +
            rows.length
          : rows.length
            ? (cn ? "成功" : "Completed") +
              " " +
              results.length +
              " / " +
              rows.length
            : preview[0].settings.chip
              ? cn
                ? "对比自动布局和原始编号，逐芯片编译。"
                : "Compare automatic placement and original numbering on each selected chip."
              : calibrated
                ? cn
                  ? "FakePittsburgh · 总变差距离 TVD 越小，分布越接近理想结果。"
                  : "FakePittsburgh · Lower TVD means closer to the ideal output distribution."
                : cn
                  ? "按顺序运行当前程序，组合宽度与深度目标、全连接与选定拓扑（默认线性）。保留输入和资源上限。"
                  : "Run the current program sequentially with width and depth objectives on all-to-all and the selected constrained topology (linear by default). Inputs and resource limits stay fixed."}
      </p>
      {!active && rows.length > 0 && (
        <SynthesisRecommendation
          key={rows[0].source}
          results={results}
          base={baseline}
          target={preview[0].settings}
          current={current}
          labels={labels}
          axes={axes}
          apply={apply}
          disabled={!canRun}
        />
      )}
      {results.length > 0 && (
        <>
          <header>
            <h3>
              {cn ? "帕累托前沿" : "Pareto frontier"}{" "}
              <small>
                {front.size} / {results.length}
              </small>
            </h3>
            <label>X {chooseAxis(x, y, setX)}</label>
            <label>Y {chooseAxis(y, x, setY)}</label>
            <label>
              <input
                type="checkbox"
                checked={only}
                onChange={(e) => setOnly(e.target.checked)}
              />
              {cn ? "仅前沿" : "Frontier only"}
            </label>
          </header>
          <div className="fq-front">
            <svg
              viewBox="0 0 690 216"
              role="img"
              aria-label={labels[x] + " × " + labels[y]}
            >
              <path d="M68 14 V180 H657" fill="none" stroke="var(--quiet)" />
              {[54, 98, 142].map((v) => (
                <path
                  key={v}
                  d={"M68 " + v + "h589"}
                  stroke="var(--rule)"
                  strokeDasharray="4 5"
                />
              ))}
              {ticks(x).map((n) => (
                <text key={"x" + n} x={100 + scale(x, n) * 510} y="195">
                  {display(x, n)}
                </text>
              ))}
              {ticks(y).map((n) => (
                <text key={"y" + n} x={46} y={172 - scale(y, n) * 132}>
                  {display(y, n)}
                </text>
              ))}
              <text x="14" y="104" transform="rotate(-90 14 104)">
                {labels[y]}
              </text>
              <text x="350" y="212">
                {labels[x]}
              </text>
              <polyline
                fill="none"
                stroke="var(--mark)"
                strokeWidth="2"
                points={[...front]
                  .sort((a, b) => a[x] - b[x])
                  .map((r) => coords(r).join(","))
                  .join(" ")}
              />
              {[...points.values()].map((group) => {
                const r = group[0],
                  [cx, cy] = coords(r);
                if (only && !front.has(r)) return null;
                const labelY = [-12, 19].find(
                  (d) =>
                    cy + d < 180 &&
                    !placed.some(
                      ([a, b]) =>
                        Math.abs(cx - a) < 80 && Math.abs(cy + d - b) < 16,
                    ),
                );
                if (labelY) placed.push([cx, cy + labelY]);
                const label = group.map((item) => "#" + item.row.id).join(" ");
                return (
                  <g key={r.row.id} transform={`translate(${cx} ${cy})`}>
                    <title>
                      {label +
                        " · " +
                        labels[x] +
                        " " +
                        display(x, r[x]) +
                        " · " +
                        labels[y] +
                        " " +
                        display(y, r[y])}
                    </title>
                    <circle
                      r="6"
                      fill={front.has(r) ? "var(--mark)" : "var(--quiet)"}
                      stroke="var(--paper)"
                      strokeWidth="2"
                    />
                    {labelY && (
                      <text y={labelY}>
                        {group.length > 2 ? "×" + group.length : label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
            <p>
              {cn
                ? "两轴均越小越好。在已成功的方案中，蓝色方案若要改善一项指标，就必须牺牲另一项。"
                : "Lower is better on both axes. Blue marks plans where improving either metric requires sacrificing the other among successful runs."}
            </p>
          </div>
        </>
      )}
      <div className="fq-plan-table">
        <table aria-label={cn ? "探索方案" : "Explored plans"}>
          <thead>
            <tr>
              <th>{cn ? "方案" : "Plan"}</th>
              {axes.map((k) => (
                <th
                  key={k}
                  aria-sort={
                    sort === k ? (desc ? "descending" : "ascending") : "none"
                  }
                >
                  <button
                    onClick={() => {
                      setSort(k);
                      setDesc(sort === k && !desc);
                    }}
                  >
                    {labels[k]}
                    {sort === k ? (desc ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}

              <th>{cn ? "基线" : "Base"}</th>
              <th>{cn ? "操作" : "Actions"}</th>
            </tr>
          </thead>
          <tbody>
            {(rows.length
              ? [
                  ...sorted
                    .filter((r) => !only || front.has(r))
                    .map((r) => r.row),
                  ...rows.filter((r) => !r.program),
                ]
              : preview
            ).map((row) => {
              const s = row.settings,
                r = results.find((v) => v.row === row);
              return (
                <tr key={row.id} data-changed={!!r && front.has(r)}>
                  <th>
                    #{row.id}　
                    {cn
                      ? s.objective === "width"
                        ? "宽度"
                        : "深度"
                      : s.objective}{" "}
                    · {hardwareName(s, cn)}{" "}
                    {s.chip &&
                      (s.fixedLayout
                        ? cn
                          ? "原始"
                          : "Fixed"
                        : cn
                          ? "自动"
                          : "Auto")}{" "}
                    · {basisName(s, cn)}
                    {r && front.has(r) && <small>Pareto</small>}
                  </th>
                  {r ? (
                    <>
                      {axes.map((k) => (
                        <td key={k}>{display(k, r[k])}</td>
                      ))}

                      <td>
                        <input
                          type="radio"
                          aria-label={"Base " + row.id}
                          checked={baseline === r}
                          onChange={() => pick(row.id)}
                        />
                      </td>
                      <td>
                        {current === row.source ? (
                          <small>{cn ? "当前" : "Current"}</small>
                        ) : (
                          front.has(r) && (
                            <button
                              className="fq-apply"
                              disabled={!!active}
                              onClick={() => apply(row)}
                            >
                              {cn ? "应用" : "Apply"}
                            </button>
                          )
                        )}
                        <button disabled={!!active} onClick={() => open(row)}>
                          {cn ? "电路" : "View"}
                        </button>
                        {baseline !== r && (
                          <button
                            disabled={!!active}
                            onClick={() => open(row, baseline.row)}
                          >
                            {cn ? "对比" : "Compare"}
                          </button>
                        )}
                      </td>
                    </>
                  ) : (
                    <td colSpan={axes.length + 2}>
                      {!rows.length ? (
                        cn ? (
                          "待探索"
                        ) : (
                          "Ready"
                        )
                      ) : row.error ? (
                        <details>
                          <summary>{cn ? "失败" : "Failed"}</summary>
                          {row.error}
                        </details>
                      ) : row === active ? (
                        cn ? (
                          "综合中"
                        ) : (
                          "Running"
                        )
                      ) : active ? (
                        cn ? (
                          "等待"
                        ) : (
                          "Queued"
                        )
                      ) : cn ? (
                        "已停止"
                      ) : (
                        "Stopped"
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
