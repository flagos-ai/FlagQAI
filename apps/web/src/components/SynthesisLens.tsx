import { useState } from "react";
import type { SynthesisSettings } from "../state/synthesis-recipe";
import { useLocale } from "./Locale";
import "./synthesis-lens.css";

const tau = 2 * Math.PI;
const indices = (length: number) => Array.from({ length }, (_, i) => i);
const tint = (t: number) =>
  `light-dark(hsl(${193 + t * 78} 79% 44%), hsl(${182 + t * 103} 86% 68%))`;

// Project successive complex roots on parallel unit circles, preserving their discrete samples.
function Fourier({ n, k }: { n: number; k: number }) {
  const project = (j: number, a: number, r = 1) => [
    90 + (470 * j) / (n - 1) + 64 * r * Math.cos(a),
    225 - (118 * j) / (n - 1) + 43 * r * Math.cos(a) - 91 * r * Math.sin(a),
  ];
  const point = (j: number) => project(j, (tau * ((k * j) % n)) / n);
  const samples = indices(n);
  const ticks = samples.filter(
    (j) => j % Math.ceil(n / 16) === 0 || j === n - 1,
  );
  return (
    <svg
      viewBox="0 0 650 350"
      aria-label={`Fourier phases for input ${k} over ${n} basis states`}
      role="img"
    >
      <g fill="none" stroke="light-dark(#365596,#b6d6ff)" strokeWidth="1">
        {indices(12).map((i) => (
          <path
            key={i}
            d={`M${project(0, (tau * i) / 12)} L${project(n - 1, (tau * i) / 12)}`}
            opacity=".13"
          />
        ))}
        {ticks.map((j) => (
          <polyline
            key={j}
            points={indices(81)
              .map((i) => project(j, (tau * i) / 80).join(","))
              .join(" ")}
            opacity=".19"
          />
        ))}
        <path
          d={`M${project(0, 0, 0)} L${project(n - 1, 0, 0)}`}
          strokeDasharray="4 4"
          opacity=".65"
        />
      </g>
      {samples.map((j) => (
        <g key={j} stroke={tint(j / n)}>
          <path
            d={`M${project(j, 0, 0)} L${point(j)}`}
            strokeOpacity={n > 64 ? 0.26 : 0.66}
            strokeWidth="1.4"
          />
          {j > 0 && (
            <path
              d={`M${point(j - 1)} L${point(j)}`}
              strokeWidth={n > 64 ? 1 : 2.3}
              opacity={n > 64 ? 0.4 : 0.95}
            />
          )}
          <circle
            cx={point(j)[0]}
            cy={point(j)[1]}
            r={n > 64 ? 2 : 4.8}
            fill="white"
            strokeWidth="2.2"
          />
        </g>
      ))}
    </svg>
  );
}

export function SynthesisLens({
  settings: s,
}: {
  settings: SynthesisSettings;
}) {
  const { chinese: cn } = useLocale();
  const n = 2 ** s.size,
    arithmetic = s.input === "polynomial",
    ghz = s.input === "ghz";
  const limit = arithmetic ? 2 ** s.x - 1 : n - 1;
  const [input, setInput] = useState(Math.min(limit, 3));
  const [offset, setOffset] = useState(0);
  const k = Math.min(limit, input),
    y = Math.min(2 ** s.y - 1, offset);
  const outputY = (x: number) =>
    272 - (244 * (x * x + y)) / (limit * limit + 2 ** s.y - 1);
  const title = arithmetic
    ? cn
      ? "可逆算术"
      : "Reversible arithmetic"
    : ghz
      ? cn
        ? "GHZ 关联"
        : "GHZ correlations"
      : cn
        ? "傅里叶相位"
        : "Fourier phases";
  const slider = (
    label: string,
    max: number,
    value: number,
    set: (v: number) => void,
  ) => (
    <label>
      <span>{label}</span>
      <input
        type="range"
        min="0"
        max={max}
        value={value}
        onChange={(e) => set(+e.target.value)}
      />
      <output>{value}</output>
    </label>
  );
  return (
    <section className="fq-lens" aria-label={title}>
      <header>
        <span>
          {cn ? "示例原理 · 公式推导" : "Concept · Analytical preview"}
        </span>
        <strong>{title}</strong>
      </header>
      {arithmetic ? (
        <svg
          viewBox="0 0 600 300"
          role="img"
          aria-label={`x squared plus y equals ${k * k + y}`}
        >
          {indices(limit + 1).map((i) => {
            const cy = 26 + (246 * i) / limit;
            return (
              <g key={i} fill={tint(i / limit)} opacity={i === k ? 1 : 0.42}>
                <path
                  d={`M90 ${cy} C320 ${cy} 280 ${outputY(i)} 508 ${outputY(i)}`}
                  fill="none"
                  stroke={tint(i / limit)}
                  strokeWidth={i === k ? 5 : 1.6}
                />
                <text x="62" y={cy + 5} textAnchor="end">
                  {i}
                </text>
                <circle cx={90} cy={cy} r="4" />
                <circle cx={508} cy={outputY(i)} r="4" />
              </g>
            );
          })}
          <text x="530" y={outputY(k) + 5} fill="currentColor">
            {k * k + y}
          </text>
        </svg>
      ) : ghz ? (
        <svg viewBox="0 0 600 300" role="img" aria-label="GHZ">
          {indices(s.size).map((i) => {
            const x = 70 + (460 * i) / (s.size - 1);
            return (
              <g key={i}>
                {[0, 1].map((bit) => (
                  <g key={bit}>
                    <path
                      d={`M300 150 Q${x} 150 ${x} ${48 + 204 * bit}`}
                      stroke={tint(bit)}
                      fill="none"
                      strokeWidth="2"
                    />
                    <circle
                      cx={x}
                      cy={48 + 204 * bit}
                      r="19"
                      fill="light-dark(white,#101c37)"
                      stroke={tint(bit)}
                    />
                    <text
                      x={x}
                      y={54 + 204 * bit}
                      fill="currentColor"
                      textAnchor="middle"
                    >
                      {bit}
                    </text>
                  </g>
                ))}
              </g>
            );
          })}
          <circle
            cx="300"
            cy="150"
            r="12"
            fill="light-dark(var(--mark),white)"
          />
        </svg>
      ) : (
        <Fourier n={n} k={k} />
      )}
      <footer>
        <strong>
          {arithmetic
            ? `${k}² + ${y} = ${k * k + y}`
            : ghz
              ? `(|${"0".repeat(s.size)}⟩ + |${"1".repeat(s.size)}⟩) / √2`
              : `|k⟩ = |${k}⟩   ·   Δφ = 2π × ${k}/${n}`}
        </strong>
        <p>
          {arithmetic
            ? "x → x² + y"
            : ghz
              ? cn
                ? "两种测量结果各占 50%"
                : "Two outcomes · 50% each"
              : cn
                ? "每个点表示一个输出基态的相位。"
                : "Each point marks the phase of one output amplitude."}
        </p>
        {!ghz &&
          slider(
            arithmetic ? "x" : cn ? "输入 k" : "Input k",
            limit,
            k,
            setInput,
          )}
        {arithmetic && slider("y", 2 ** s.y - 1, y, setOffset)}
      </footer>
    </section>
  );
}
