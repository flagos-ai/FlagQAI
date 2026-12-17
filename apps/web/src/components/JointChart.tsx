import { useState } from "react";
import type { Study } from "../state/research";
import {
  bestPath,
  coordinate,
  jointCSV,
} from "../../../../packages/workspace-service/joint.mts";
const fmt = (x: number) => Number(x.toPrecision(5));
export function JointChart({ study }: { study: Study }) {
  const [mode, setMode] = useState("Heatmap"),
    [pair, setPair] = useState("0,1"),
    [selected, pick] = useState<number>();
  const joint = study.limits.optimize?.joint;
  if (!joint) return null;
  const rows = bestPath(study),
    winner = rows.at(-1)?.best;
  if (!winner) return null;
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([jointCSV(study)], { type: "text/csv;charset=utf-8" }),
    );
    a.download = "parameters-" + study.group + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  const axes = joint.axes,
    pairs = axes.flatMap((a, i) =>
      axes
        .slice(i + 1)
        .map((b, k) => ({
          key: i + "," + (k + i + 1),
          text: a.name + " × " + b.name,
        })),
    );
  const [ix, iy] = (pairs.find((p) => p.key === pair)?.key ?? "0,1")
    .split(",")
    .map(Number);
  const values = rows.map((p) => p.y),
    min = Math.min(...values),
    max = Math.max(...values);
  const heat = mode === "Heatmap";
  const left = heat ? axes[ix].lower : 1,
    right = heat ? axes[ix].upper : rows.length;
  const low = heat ? axes[iy].lower : min,
    high = heat ? axes[iy].upper : max;
  const x = (v: number) => 54 + (264 * (v - left)) / (right - left || 1),
    y = (v: number) => 157 - (139 * (v - low)) / (high - low || 1);
  const path = rows.map((p) =>
    heat ? [x(p.best.v[ix]), y(p.best.v[iy])] : [x(p.x), y(p.best.y)],
  );
  const current =
    rows.find((p) => p.x === selected) ?? rows.find((p) => p.x === winner.x)!;
  return (
    <section className="joint-chart">
      <header>
        <strong>
          {joint.method.toUpperCase()} · {rows.length} evaluations
        </strong>
        {["Heatmap", "Convergence"].map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m}
          </button>
        ))}
        <button onClick={download}>CSV ↓</button>
      </header>
      {heat && pairs.length > 1 && (
        <label>
          Projection{" "}
          <select
            aria-label="Projection"
            value={pair}
            onChange={(e) => setPair(e.target.value)}
          >
            {pairs.map((p) => (
              <option key={p.key} value={p.key}>
                {p.text}
              </option>
            ))}
          </select>{" "}
          · other variables vary
        </label>
      )}
      <svg
        viewBox="0 0 340 197"
        role="img"
        aria-label={mode + " and best trajectory"}
      >
        <g fill="currentColor">
          <text x="54" y="12">
            {heat ? axes[iy].name : "Score"}
          </text>
          {[0, 0.5, 1].map((t) => (
            <g key={t}>
              <path
                d={"M54 " + (157 - 139 * t) + "h264"}
                stroke="currentColor"
                opacity=".14"
              />
              <text x="47" y={161 - 139 * t} textAnchor="end">
                {fmt(low + (high - low) * t)}
              </text>
            </g>
          ))}
          <text x="54" y="174">
            {fmt(left)}
          </text>
          <text x="318" textAnchor="end" y="174">
            {fmt(right)}
          </text>
          <text x="186" y="188" textAnchor="middle">
            {heat ? axes[ix].name : "Evaluation"}
          </text>
        </g>
        {rows.map((p) => {
          const px = x(heat ? p.v[ix] : p.x),
            py = y(heat ? p.v[iy] : p.y);
          const size =
            heat && joint.method === "grid"
              ? Math.max(
                  5,
                  (axes.length === 2 ? 66 : 132) /
                    (axes.length === 2 ? 4 : 2) ** (p.round - 1),
                )
              : 8;
          const tone = (p.y - min) / (max - min || 1);
          return (
            <rect
              key={p.x}
              x={px - size / 2}
              y={py - (size * 139) / 528}
              width={size}
              height={(size * 139) / 264}
              rx={heat ? 1 : 3}
              fill={
                heat
                  ? "hsl(" +
                    (224 - 55 * tone) +
                    " 75% " +
                    (87 - 52 * tone) +
                    "%)"
                  : "#4586dc"
              }
              stroke={current.x === p.x ? "currentColor" : "none"}
              onClick={() => pick(p.x)}
              style={{ cursor: "pointer" }}
            >
              <title>{coordinate(joint, p.v) + " · " + p.y}</title>
            </rect>
          );
        })}
        <polyline
          points={path.map((p) => p.join(",")).join(" ")}
          stroke="#ee8b20"
          strokeWidth="2"
          fill="none"
          pointerEvents="none"
        />
        <circle
          cx={path.at(-1)![0]}
          cy={path.at(-1)![1]}
          r="4"
          fill="#ee8b20"
          stroke="white"
          pointerEvents="none"
        />
      </svg>
      <footer>
        <span>
          <span style={{ color: "#ee8b20" }}>●</span> Best {fmt(winner.y)}
        </span>
        {heat && (
          <span>
            {fmt(min)}{" "}
            <i
              style={{
                display: "inline-block",
                width: 60,
                height: 8,
                background:
                  "linear-gradient(90deg,hsl(224 75% 87%),hsl(169 75% 35%))",
              }}
            />{" "}
            {fmt(max)}
          </span>
        )}
      </footer>
      <label>
        Evaluation{" "}
        <select
          aria-label="Inspect evaluation"
          value={current.x}
          onChange={(e) => pick(+e.target.value)}
        >
          {rows.map((p) => (
            <option key={p.x} value={p.x}>
              #{p.x} · {fmt(p.y)}
            </option>
          ))}
        </select>
      </label>
      <footer>
        {axes.map((a, i) => (
          <span key={a.name}>
            {a.name} = {fmt(current.v[i])}
          </span>
        ))}
      </footer>
    </section>
  );
}
