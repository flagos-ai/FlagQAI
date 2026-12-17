import { useState } from "react";
import { usePlacement } from "./SynthesisChipMap";
import { useLocale } from "./Locale";
import { hardwareName, routingMap } from "../state/synthesis-hardware";
import type { Plan } from "../state/synthesis-comparison";

function useSide(plan: Plan) {
  const { compiled, origin } = plan.program;
  const placement = usePlacement(
    plan.settings.chip,
    compiled.qubits,
    undefined,
    origin?.run_id,
  );
  const map =
    plan.settings.chip && !placement
      ? undefined
      : routingMap(compiled, plan.settings, placement?.sites);
  return { plan, compiled, placement, map };
}
export function SynthesisDiff({
  base,
  candidate,
}: {
  base: Plan;
  candidate: Plan;
}) {
  const { chinese: cn } = useLocale();
  const left = useSide(base),
    right = useSide(candidate);
  const [start, jump] = useState(0);
  const length = Math.max(
    left.compiled.instructions.length,
    right.compiled.instructions.length,
  );
  const page = 10;
  return (
    <section className="fq-diff">
      <header>
        <h3>{cn ? "电路和物理布局" : "Circuits and placement"}</h3>
        <button
          disabled={!start}
          onClick={() => jump(start - page)}
          aria-label={cn ? "上一组门" : "Previous gates"}
        >
          ‹
        </button>
        <span>
          {length ? start + 1 : 0}–{Math.min(start + page, length)} / {length}
        </span>
        <button
          disabled={start + page >= length}
          onClick={() => jump(start + page)}
          aria-label={cn ? "下一组门" : "Next gates"}
        >
          ›
        </button>
      </header>
      <div className="fq-diff-grid">
        {[left, right].map((side, index) => {
          const other = index ? left : right;
          const { compiled: c, plan, placement, map } = side;
          const sites = placement?.sites;
          const wires = Array.from({ length: c.qubits }, (_, i) => i);
          const chip = plan.settings.chip;
          const xy = chip?.readout.map((_, i) => {
            const angle = (2 * Math.PI * i) / chip.readout.length;
            return [270 - 210 * Math.cos(angle), 80 - 57 * Math.sin(angle)];
          });
          const name = hardwareName(plan.settings, cn);
          const y = (w: number) => 24 + 34 * w;
          return (
            <article key={index}>
              <h4>
                {index ? (cn ? "候选" : "Candidate") : cn ? "基线" : "Baseline"}{" "}
                · {name}
              </h4>
              {chip && !placement ? (
                <p>{cn ? "暂无物理映射记录" : "Placement unavailable"}</p>
              ) : (
                <>
                  {chip && xy && sites && (
                    <svg
                      className="fq-device-mini"
                      viewBox="0 0 540 160"
                      role="img"
                      aria-label={name + (cn ? " 物理连接" : " physical links")}
                    >
                      {chip.edges.map(([a, b, rate]) => {
                        const used = map?.ranked.some(
                          (e) =>
                            e.gates.length &&
                            [a, b].includes(sites[e.a]) &&
                            [a, b].includes(sites[e.b]),
                        );
                        return (
                          <path
                            key={a + "-" + b}
                            d={"M" + xy[a].join(" ") + "L" + xy[b].join(" ")}
                            stroke={used ? "var(--mark)" : "var(--rule)"}
                            strokeWidth={used ? 4 : 2}
                          >
                            <title>
                              P{a} ↔ P{b} · {(rate * 100).toFixed(2)}%
                            </title>
                          </path>
                        );
                      })}
                      {xy.map(([x, y], p) => {
                        const wire = sites.indexOf(p);
                        return (
                          <g
                            key={p}
                            transform={"translate(" + x + " " + y + ")"}
                            opacity={wire < 0 ? 0.55 : 1}
                          >
                            <circle
                              r="18"
                              style={{
                                fill: "var(--paper)",
                                stroke:
                                  wire < 0 ? "var(--rule)" : "var(--mark)",
                                strokeWidth: 2,
                              }}
                            />
                            <text y={wire < 0 ? 4 : -2}>P{p}</text>
                            {wire >= 0 && <text y={10}>W{wire}</text>}
                          </g>
                        );
                      })}
                    </svg>
                  )}
                  <div className="fq-sites">
                    {wires.map((w) => {
                      const p = sites?.[w] ?? w;
                      const changed =
                        other.compiled.qubits <= w ||
                        p !== (other.placement?.sites[w] ?? w);
                      return (
                        <span key={w} data-diff={changed}>
                          W{w} → P{p}
                        </span>
                      );
                    })}
                  </div>
                  <p>
                    SWAP {map?.layout ? map.swaps : "—"}
                    {placement &&
                      " · " +
                        (cn ? "误差成本 " : "Error cost ") +
                        placement.score.toFixed(4)}
                  </p>
                </>
              )}
              <svg
                role="img"
                aria-label={name + " · " + (index ? "Candidate" : "Baseline")}
                viewBox={"0 0 540 " + (c.qubits * 34 + 14)}
              >
                {wires.map((w) => (
                  <g key={w}>
                    <text x={17} y={y(w) + 4}>
                      W{w}
                    </text>
                    <path d={"M38 " + y(w) + "H536"} stroke="var(--rule)" />
                  </g>
                ))}
                {c.instructions.slice(start, start + page).map((g, j) => {
                  const i = start + j,
                    b = other.compiled.instructions[i];
                  if (!g.wires.length) return null;
                  const diff =
                    !b ||
                    g.name !== b.name ||
                    String(g.wires) !== String(b.wires) ||
                    JSON.stringify(g.params) !== JSON.stringify(b.params) ||
                    g.generated !== b.generated;
                  const x = 64 + j * 49;
                  return (
                    <g key={i} data-diff={diff}>
                      <title>
                        #{i + 1} {g.name} · {g.wires.join(", ")}{" "}
                        {JSON.stringify(g.params ?? {})}
                      </title>
                      <line
                        x1={x}
                        x2={x}
                        y1={y(Math.min(...g.wires))}
                        y2={y(Math.max(...g.wires))}
                      />
                      {g.wires.map((w, k) =>
                        k === g.wires.length - 1 ? (
                          <g key={w}>
                            <rect
                              x={x - 21}
                              y={y(w) - 11}
                              width={42}
                              height={22}
                              rx={5}
                            />
                            <text x={x} y={y(w) + 4}>
                              {g.name.toUpperCase().slice(0, 6)}
                            </text>
                          </g>
                        ) : (
                          <circle key={w} cx={x} cy={y(w)} r={4} />
                        ),
                      )}
                    </g>
                  );
                })}
              </svg>
            </article>
          );
        })}
      </div>
      <p>
        {cn
          ? "橙色标出物理编号变化和同一序号的门差异。门序列插入或删除会影响后续位置。"
          : "Amber marks changed site numbers and gates at the same sequence index. Insertions can shift later gates."}
      </p>
    </section>
  );
}
