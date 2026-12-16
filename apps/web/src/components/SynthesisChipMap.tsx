import { useEffect, useState, useMemo } from "react";
import { pythonAPI } from "../api/python-runs";
import { type Chip, placementReport } from "../state/synthesis-chip";
import { percent } from "../state/synthesis-noise";
type Logs = { text: string }[];
export function usePlacement(
  chip?: Chip,
  width?: number,
  logs?: Logs,
  id?: string,
) {
  const [saved, set] = useState<Logs>();
  useEffect(() => {
    if (!chip || logs || !id) return;
    const a = new AbortController();
    pythonAPI
      .read(id, a.signal)
      .then((r) => {
        if (!a.signal.aborted) set(r.logs);
      })
      .catch(() => {});
    return () => a.abort();
  }, [chip, logs, id]);
  return useMemo(
    () =>
      chip && width ? placementReport(chip, width, logs ?? saved) : undefined,
    [chip, width, logs, saved],
  );
}
export function ChipMap({
  chip,
  placement,
  cn,
}: {
  chip: Chip;
  placement: ReturnType<typeof placementReport>;
  cn: boolean;
}) {
  const [site, select] = useState(placement?.sites[0] ?? 0);
  const positions = chip.readout.map((_, i) => {
    const t = (i * 2 * Math.PI) / chip.readout.length;
    return [300 - 245 * Math.cos(t), 152 - 117 * Math.sin(t)];
  });
  const heat = (x: number) =>
    x < 0.01 ? "#168970" : x < 0.03 ? "#c08019" : "#d45248";
  return (
    <section className="fq-chip-map">
      <div>
        <h3>{chip.name}</h3>
        <svg viewBox="0 0 600 305" aria-label="Chip error map">
          {chip.edges.map(([a, b, p]) => (
            <line
              key={a + "-" + b}
              x1={positions[a][0]}
              y1={positions[a][1]}
              x2={positions[b][0]}
              y2={positions[b][1]}
              stroke={heat(p)}
              strokeWidth={a === site || b === site ? 5 : 2}
            >
              <title>
                P{a} ↔ P{b} · {percent(p)}
              </title>
            </line>
          ))}
          {positions.map(([x, y], i) => (
            <g
              key={i}
              role="button"
              tabIndex={0}
              aria-label={"P" + i + " · " + percent(chip.readout[i])}
              aria-pressed={site === i}
              onClick={() => select(i)}
              onKeyDown={(e) => {
                if (["Enter", " "].includes(e.key)) {
                  e.preventDefault();
                  select(i);
                }
              }}
              transform={"translate(" + x + " " + y + ")"}
            >
              {site === i && (
                <circle r="25" style={{ stroke: "var(--mark)" }} />
              )}
              <circle
                r="20"
                style={{ stroke: heat(chip.readout[i]), strokeWidth: 4 }}
              />
              <text y="4">P{i}</text>
              {placement?.sites.includes(i) && (
                <text
                  style={{
                    paintOrder: "stroke",
                    stroke: "var(--paper)",
                    strokeWidth: 4,
                  }}
                  y={y > 152 ? -29 : 36}
                >
                  W{placement.sites.indexOf(i)}
                </text>
              )}
            </g>
          ))}
        </svg>
        <footer>
          {cn
            ? "节点为读出误差，连线为双比特门误差"
            : "Readout (nodes) · Two-qubit error (links)"}
          　<span style={{ color: heat(0) }}>● &lt;1%</span>　
          <span style={{ color: heat(0.01) }}>● 1–3%</span>　
          <span style={{ color: heat(0.03) }}>● ≥3%</span>
        </footer>
      </div>
      <div>
        <h3>
          P{site} · {cn ? "读出误差" : "Readout"} {percent(chip.readout[site])}
        </h3>
        <div className="fq-map-links">
          {chip.edges
            .filter(([a, b]) => a === site || b === site)
            .map(([a, b, p]) => (
              <button
                key={a + "-" + b}
                onClick={() => select(a === site ? b : a)}
              >
                P{a} ↔ P{b}　{percent(p)}
              </button>
            ))}
        </div>
        {placement && (
          <>
            <h3>
              {cn ? "已评估布局" : "Layouts evaluated"} · {placement.count}
            </h3>
            <p>
              {placement.sites.map((n, i) => "W" + i + " → P" + n).join("　")}
            </p>
            <p>
              {cn ? "累计误差权重" : "Error cost"}{" "}
              <b>
                {placement.original !== undefined && placement.count > 1
                  ? placement.original.toFixed(4) + " → "
                  : ""}
                {placement.score.toFixed(4)}
              </b>{" "}
              ·{" "}
              {cn
                ? "按物理线读出和每次双比特门的误差求和，越小越好。"
                : "Sum of readout rates and per-use two-qubit errors. Lower is better."}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
