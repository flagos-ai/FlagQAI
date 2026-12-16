import { ChipMap, usePlacement } from "./SynthesisChipMap";
import { useMemo, useState } from "react";
import type { CompiledProgram } from "../contracts/quantum-workspace";
import type { SynthesisSettings } from "../state/synthesis-recipe";
import { SynthesisNoise } from "./SynthesisNoise";
import { hardwareName, routingMap, edgeKey } from "../state/synthesis-hardware";
import { synthesisLinks } from "../state/synthesis-links";
import { useLocale } from "./Locale";
import "./synthesis-mapping.css";

function point(i: number, n: number, s: SynthesisSettings) {
  if (s.line && s.fabric === "grid") {
    const cols = Math.ceil(Math.sqrt(n)),
      rows = Math.ceil(n / cols);
    return [
      300 +
        Math.min(155, 460 / Math.max(1, cols - 1)) *
          ((i % cols) - (cols - 1) / 2),
      155 +
        Math.min(134, 222 / Math.max(1, rows - 1)) *
          (Math.floor(i / cols) - (rows - 1) / 2),
    ];
  }
  if (s.line && !s.fabric) {
    const row = Math.floor(i / 7),
      col = i % 7;
    return [
      300 +
        (Math.min(114, 490 / Math.max(1, Math.min(n, 7) - 1)) *
          (Math.min(n, 7) - 1 - 2 * col) *
          (row % 2 ? 1 : -1)) /
          2,
      155 + (row - Math.floor((n - 1) / 7) / 2) * 98,
    ];
  }
  const angle = (2 * Math.PI * i) / n - Math.PI / 2;
  return [300 + 206 * Math.sin(angle), 155 + 115 * Math.cos(angle)];
}

export function SynthesisMapping({
  runId,
  logs,
  compiled: c,
  settings: s,
  body,
  offset,
  inspect,
  configure,
  problem,
}: {
  runId?: string;
  logs?: { text: string }[];
  compiled?: CompiledProgram;
  settings: SynthesisSettings;
  body: string;
  offset: number;
  inspect: (i: number) => void;
  configure: () => void;
  problem?: string;
}) {
  const { chinese: cn } = useLocale();
  const placement = usePlacement(s.chip, c?.qubits, logs, runId);
  const chipMap = s.chip && (
    <ChipMap chip={s.chip} placement={placement} cn={cn} />
  );
  const map = useMemo(() => {
    if (!c) return;
    if (!s.chip) return routingMap(c, s);
    if (!placement) return;
    return routingMap(c, s, placement.sites);
  }, [c, s, placement]);
  const pin = (n: number) =>
    placement ? "W" + n + " · P" + placement.sites[n] : "P" + n;
  const links = useMemo(
    () => c && synthesisLinks(c, body, offset),
    [c, body, offset],
  );
  const [key, select] = useState("");
  const [initial, setInitial] = useState(false);
  const [routes, setRoutes] = useState(false);
  const title = (
    <header>
      <h2>
        {hardwareName(s, cn)} · {cn ? "硬件映射" : "Hardware mapping"}
      </h2>
      <button onClick={configure}>{cn ? "配置目标" : "Edit target"}</button>
    </header>
  );
  if (!c || !map || !links)
    return (
      <section className="fq-plans">
        {title}
        {chipMap}
        <p>
          {s.chip && c
            ? cn
              ? "需要布局记录，请重新综合。"
              : "Placement log required. Synthesize again."
            : problem ||
              (cn
                ? "请综合当前程序以检查硬件映射。"
                : "Synthesize this program to inspect its hardware mapping.")}
        </p>
      </section>
    );
  const { layout, ranked } = map;
  const selected = ranked.find((e) => key === edgeKey(e.a, e.b)) ?? ranked[0];
  const gates = selected ? (routes ? selected.routing : selected.gates) : [];
  const sourceLines = body.split("\n");
  const affected = new Map<number, number>();
  for (const gate of gates)
    for (const line of links.byGate.get(gate) ?? [])
      if (!affected.has(line)) affected.set(line, gate);
  const nodes = Array.from({ length: c.qubits }, (_, i) =>
    point(i, c.qubits, s.chip ? { ...s, line: false } : s),
  );
  const peak = Math.max(1, ...ranked.map((e) => e.gates.length));
  const stats = [
    [
      cn ? "双比特门" : "Two-qubit gates",
      ranked.reduce((sum, e) => sum + e.gates.length, 0),
    ],
    [cn ? "路由交换" : "Routing SWAPs", layout ? map.swaps : "—"],
    [cn ? "路由门" : "Routing gates", layout ? map.routing : "—"],
    [
      cn ? "路由深度增量" : "Routing depth Δ",
      layout ? "+" + map.depthDelta : "—",
    ],
    [cn ? "物理深度" : "Physical depth", c.depth],
  ];
  return (
    <section className="fq-plans fq-mapping">
      {title}
      {chipMap}
      {s.calibration && (
        <SynthesisNoise key={runId} cn={cn} runId={runId} logs={logs} />
      )}
      <div className="fq-plan-metrics">
        {stats.map(([label, count]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{count}</strong>
          </div>
        ))}
      </div>
      {!layout && (
        <p role="status">
          {cn
            ? "路由记录不完整，请重新综合。"
            : "Incomplete routing evidence. Synthesize again for the final layout."}
        </p>
      )}
      <div className="fq-map-split">
        <div>
          <div className="fq-map-graph">
            <header>
              <h3>{cn ? "物理连接" : "Coupling map"}</h3>
              <div>
                <button aria-pressed={initial} onClick={() => setInitial(true)}>
                  {cn ? "初始" : "Initial"}
                </button>
                <button
                  aria-pressed={!initial}
                  onClick={() => setInitial(false)}
                >
                  {cn ? "最终" : "Final"}
                </button>
              </div>
            </header>
            <svg viewBox="0 0 600 310" aria-label="Physical connections">
              {[...ranked].reverse().map((e) => {
                const [x1, y1] = nodes[e.a],
                  [x2, y2] = nodes[e.b];
                const k = edgeKey(e.a, e.b);
                const choose = () => {
                  select(k);
                  setRoutes(false);
                };
                return (
                  <g
                    key={k}
                    role="button"
                    tabIndex={0}
                    aria-label={
                      pin(e.a) + " – " + pin(e.b) + " · " + e.gates.length
                    }
                    aria-pressed={selected === e}
                    onClick={choose}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter" || ev.key === " ") {
                        ev.preventDefault();
                        choose();
                      }
                    }}
                  >
                    <title>
                      {k} · {e.gates.length} {cn ? "门" : "gates"} ·{" "}
                      {e.routing.length} {cn ? "路由" : "routing"}
                    </title>
                    <line
                      x1={x1}
                      x2={x2}
                      y1={y1}
                      y2={y2}
                      stroke="transparent"
                      strokeWidth="18"
                    />
                    <line
                      x1={x1}
                      x2={x2}
                      y1={y1}
                      y2={y2}
                      stroke={
                        selected === e
                          ? "var(--mark)"
                          : e.routing.length
                            ? "var(--route)"
                            : e.gates.length
                              ? "var(--quiet)"
                              : "var(--rule)"
                      }
                      strokeWidth={
                        (e === selected ? 4 : 1.5) + (6 * e.gates.length) / peak
                      }
                      strokeDasharray={e.gates.length ? undefined : "5 4"}
                    />
                  </g>
                );
              })}
              {nodes.map(([x, y], i) => (
                <g
                  key={i}
                  transform={`translate(${x} ${y})`}
                  className="fq-map-node"
                  data-active={selected?.a === i || selected?.b === i}
                >
                  <circle r="24" />
                  <text y="-2">{placement ? "W" + i : "P" + i}</text>
                  <text y="13">
                    {initial ? "L" + i : layout ? "L" + layout[i] : "—"}
                  </text>
                </g>
              ))}
            </svg>
            <footer>
              {placement
                ? cn
                  ? "W 电路线号 · L 逻辑"
                  : "W circuit wire · L logical"
                : cn
                  ? "P 物理 · L 逻辑 · 线宽表示双比特门数"
                  : "P physical · L logical · Width shows two-qubit gate count"}{" "}
              <b>{cn ? "橙色为路由" : "Orange indicates routing"}</b>
            </footer>
          </div>
          <div className="fq-map-links">
            {ranked.map((e) => (
              <button
                key={edgeKey(e.a, e.b)}
                aria-pressed={selected === e}
                onClick={() => {
                  select(edgeKey(e.a, e.b));
                  setRoutes(false);
                }}
              >
                {pin(e.a)} – {pin(e.b)} <strong>{e.gates.length}</strong>
                {!!e.routing.length && (
                  <b>
                    {e.routing.length} {cn ? "路由" : "routed"}
                  </b>
                )}
              </button>
            ))}
          </div>
        </div>
        {selected ? (
          <div className="fq-map-detail">
            <header>
              <h3>
                {pin(selected.a)} ↔ {pin(selected.b)}
              </h3>
              <label>
                <input
                  type="checkbox"
                  checked={routes}
                  onChange={(e) => setRoutes(e.target.checked)}
                />
                {cn ? "仅路由" : "Routing only"}
              </label>
            </header>
            <p>
              {selected.gates.length} {cn ? "门" : "gates"} ·{" "}
              {selected.routing.length} {cn ? "路由门" : "routing"} ·{" "}
              {layout ? selected.swaps : "—"} SWAP
            </p>
            {affected.size > 0 && (
              <div className="fq-map-origins">
                {[...affected].map(([line, index]) => (
                  <button
                    key={line}
                    onClick={() => inspect(index)}
                    title={sourceLines[line - 1]}
                  >
                    {cn ? "源码" : "Source"} {line} ·{" "}
                    <code>{sourceLines[line - 1].trim()}</code> ↗
                  </button>
                ))}
              </div>
            )}
            <div className="fq-map-gates">
              {!gates.length && <p>{cn ? "无匹配门" : "No matching gates"}</p>}
              {gates.map((i) => {
                const g = c.instructions[i],
                  lines = links.byGate.get(i),
                  pair = layout && map.swapsAt.get(i);
                return (
                  <button
                    key={i}
                    onClick={() => inspect(i)}
                    title={lines
                      ?.map((n) => body.split("\n")[n - 1])
                      .join("\n")}
                  >
                    <span>#{i + 1}</span>
                    <strong>{g.name.toUpperCase()}</strong>
                    {g.generated === "routing" && (
                      <b>
                        {pair
                          ? "L" + pair[0] + " ↔ L" + pair[1]
                          : cn
                            ? "路由"
                            : "Route"}
                      </b>
                    )}
                    <span>
                      {lines?.map((n) => ":" + n).join(", ") ?? "—"} ↗
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <p>{cn ? "单比特电路没有连接。" : "No links on a single qubit."}</p>
        )}
      </div>
      <footer>
        {cn
          ? "按路由门数排序。深度增量为物理门序列移除路由门前后重新分层的差值，不含门集分解开销。"
          : "Links ranked by routing count. Depth Δ compares the same physical sequence scheduled with and without tagged routing gates. Basis conversion is held fixed."}
      </footer>
    </section>
  );
}
