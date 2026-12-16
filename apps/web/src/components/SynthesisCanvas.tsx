import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CompiledProgram } from "../contracts/quantum-workspace";
import {
  moduleResources,
  type CircuitLevel,
  type SemanticOperation,
} from "../state/synthesis-links";
import { operationLabel } from "./OperationBar";
import { GateSymbol, MeasurementSymbol } from "./CircuitSymbols";
import { useLocale } from "./Locale";
import { gateStyle } from "../state/gate-style";
import "./synthesis-canvas.css";

export type TraceBinding = {
  level: CircuitLevel;
  switchLevel: (level: CircuitLevel) => void;
  operations: SemanticOperation[];
  position: number;
  selectOperation: (index: number) => void;
  offset: number;
  index?: number;
  select: (index: number) => void;
  matches?: ReadonlySet<number>;
  line?: number;
};
const clamp = (x: number, min: number, max: number) =>
  Math.max(min, Math.min(x, max));
export function SynthesisCanvas({
  compiled,
  binding: b,
  debug,
  stop,
}: {
  compiled: CompiledProgram;
  binding: TraceBinding;
  debug: boolean;
  stop: () => void;
}) {
  const { chinese: cn } = useLocale();
  const { operations, position, level, index } = b;
  const op = operations[position];
  const resources = useMemo(
    () => moduleResources(compiled, operations),
    [compiled, operations],
  );
  const stats = resources[position];
  const [expanded, expand] = useState<string>();
  const semantic = level === "semantic" && !debug;
  const detail = semantic && op && expanded === op.site.id;
  const overview = semantic && !detail;
  const all = compiled.instructions;
  const indices = useMemo(
    () => (detail ? [...op.gates] : all.map((_, i) => i)),
    [detail, op, all],
  );
  const count = overview ? operations.length : indices.length;
  const pitch = overview ? 164 : 64;
  const left = overview ? 118 : 76;
  const width = left + count * pitch - (overview ? 66 : 14);
  const n = compiled.qubits;
  const y = (q: number) => (overview ? 106 : 36) + q * (overview ? 33 : 54);
  const height = y(n - 1) + 36;
  const focus = overview
    ? position
    : index === undefined
      ? -1
      : detail
        ? indices.indexOf(index)
        : index;
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number>();
  const fit = Math.min(1, size.w / width);
  const scale =
    zoom ??
    (overview
      ? Math.max(0.78, Math.min(fit, size.h / height))
      : Math.max(0.5, fit));
  const drag = useRef<{ x: number; y: number } | undefined>(undefined);
  const center = useRef<{ x: number; y: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const pane = viewport.current!;
    const resize = () => setSize({ w: pane.clientWidth, h: pane.clientHeight });
    const observer = new ResizeObserver(resize);
    observer.observe(pane);
    resize();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const pane = viewport.current!;
    if (center.current) {
      pane.scrollLeft = center.current.x * scale - pane.clientWidth / 2;
      pane.scrollTop = center.current.y * scale - pane.clientHeight / 2;
      center.current = undefined;
    }
  }, [scale]);
  useLayoutEffect(() => {
    const pane = viewport.current!;
    if (focus < 0) return;
    const x = (left + focus * pitch) * scale;
    if (
      x + (pitch * scale) / 2 > pane.scrollLeft + pane.clientWidth ||
      x - (pitch * scale) / 2 < pane.scrollLeft
    )
      pane.scrollLeft = x - pane.clientWidth / 2;
    const wires = overview
      ? (stats?.logicalWires ?? stats?.wires)
      : all[indices[focus]]?.wires;
    if (wires?.length) {
      const top = y(Math.min(...wires)) * scale,
        bottom = y(Math.max(...wires)) * scale;
      if (top < pane.scrollTop || bottom > pane.scrollTop + pane.clientHeight)
        pane.scrollTop = overview ? 0 : (top + bottom - pane.clientHeight) / 2;
    }
  }, [focus, level, detail, overview, b.line]);
  const zoomTo = (next?: number) => {
    const pane = viewport.current!;
    if (next !== scale)
      center.current = {
        x: (pane.scrollLeft + pane.clientWidth / 2) / scale,
        y: (pane.scrollTop + pane.clientHeight / 2) / scale,
      };
    setZoom(next);
  };
  const first = Math.max(0, Math.floor((scroll.x / scale - left) / pitch) - 3);
  const end = Math.min(
    count,
    Math.ceil(((scroll.x + size.w) / scale - left) / pitch) + 3,
  );
  const visible = Array.from(
    { length: Math.max(0, end - first) },
    (_, i) => first + i,
  );
  const mini = width * scale > size.w + 1 || height * scale > size.h + 1;
  const navigate = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect(),
      pane = viewport.current!;
    pane.scrollLeft =
      ((event.clientX - rect.left) / rect.width) * width * scale - size.w / 2;
    pane.scrollTop =
      ((event.clientY - rect.top) / rect.height) * height * scale - size.h / 2;
  };
  const steps = useMemo(
    () =>
      overview
        ? operations.map((_, i) => ({
            wires: resources[i].logicalWires ?? resources[i].wires,
            color: "var(--mark)",
          }))
        : indices.map((i) => ({
            wires: all[i].wires,
            color: gateStyle(all[i].name).color,
          })),
    [overview, operations, resources, indices, all],
  );
  const view = (next: CircuitLevel) => {
    stop();
    expand(undefined);
    setZoom(undefined);
    b.switchLevel(next);
  };
  return (
    <>
      <div className="fq-stage-tools">
        <div className="fq-levels">
          {(["semantic", "logical", "physical"] as const).map((mode, i) => {
            const disabled =
              mode === "logical"
                ? !compiled.synthesis_logical
                : mode === "semantic" && !operations.length;
            return (
              <button
                key={mode}
                disabled={disabled}
                title={
                  disabled
                    ? cn
                      ? "请重新综合以获取此视图"
                      : "Synthesize again to capture this view"
                    : undefined
                }
                aria-pressed={level === mode}
                onClick={() => view(mode)}
              >
                {
                  (cn
                    ? ["语义", "逻辑", "物理"]
                    : ["Semantic", "Logical", "Physical"])[i]
                }
              </button>
            );
          })}
        </div>
        <button
          aria-label="Zoom out"
          disabled={scale <= 0.12}
          onClick={() => zoomTo(Math.max(0.12, scale / 1.25))}
        >
          −
        </button>
        <button
          className="fq-scale"
          title={zoom === 1 ? "Fit circuit to width" : "Actual circuit size"}
          onClick={() => zoomTo(zoom === 1 ? fit : 1)}
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          aria-label="Zoom in"
          disabled={scale >= 3}
          onClick={() => zoomTo(Math.min(3, scale * 1.25))}
        >
          +
        </button>
        <button
          title="Fit all"
          onClick={() => zoomTo(Math.min(fit, size.h / height))}
        >
          {cn ? "适应" : "Fit"}
        </button>
      </div>
      <div
        className="fq-preview-viewport fq-pan-view"
        role="region"
        tabIndex={0}
        aria-label="Circuit canvas"
        ref={viewport}
        onScroll={(e) =>
          setScroll({
            x: e.currentTarget.scrollLeft,
            y: e.currentTarget.scrollTop,
          })
        }
        onPointerDown={(e) => {
          if (
            e.button !== 0 ||
            (e.target as Element).closest('[role="button"]')
          )
            return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX + e.currentTarget.scrollLeft,
            y: e.clientY + e.currentTarget.scrollTop,
          };
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            e.currentTarget.scrollLeft = drag.current.x - e.clientX;
            e.currentTarget.scrollTop = drag.current.y - e.clientY;
          }
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
        }}
      >
        <svg
          role="group"
          aria-label="Circuit preview"
          style={{
            width: width * scale,
            height: height * scale,
            maxWidth: "none",
          }}
          viewBox={"0 0 " + width + " " + height}
        >
          {Array.from({ length: n }, (_, wire) => (
            <g key={wire}>
              <line
                x1={34}
                x2={width - 10}
                y1={y(wire)}
                y2={y(wire)}
                stroke="var(--quiet)"
                opacity=".45"
              />
            </g>
          ))}
          {visible.map((i) => {
            const x = left + i * pitch;
            if (overview) {
              const item = operations[i],
                r = resources[i],
                wires = r.logicalWires ?? r.wires;
              const selected = i === position;
              const parts = operationLabel(item, cn).split(" · ");
              const name = parts[0],
                action = parts.length > 2 ? parts[1] : cn ? "计算" : "Compute";
              const color =
                item.site.action === "uncompute"
                  ? "light-dark(#087e75,#5bd2bd)"
                  : "var(--mark)";
              const show = () => {
                b.selectOperation(i);
                expand(item.site.id);
                setZoom(undefined);
              };
              return (
                <g
                  key={item.site.id}
                  role="button"
                  aria-label={"Expand " + operationLabel(item, cn)}
                  tabIndex={0}
                  aria-pressed={selected}
                  className="fq-semantic-block"
                  onClick={show}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      show();
                    }
                  }}
                >
                  <title>{operationLabel(item, cn)}</title>
                  <rect
                    x={x - 75}
                    y={10}
                    width={150}
                    height={height - 23}
                    rx={10}
                    fill={color}
                    fillOpacity={selected ? 0.1 : 0.035}
                    stroke={selected ? color : "var(--rule)"}
                    strokeWidth={selected ? 1.7 : 1}
                  />
                  <text
                    x={x - 62}
                    y={33}
                    fontSize={14}
                    fill="var(--ink)"
                    fontWeight={600}
                  >
                    {name.length > 18 ? name.slice(0, 16) + "…" : name}
                  </text>
                  <text x={x - 62} y={53} fontSize={12} fill={color}>
                    {item.site.action === "compute"
                      ? cn
                        ? "计算"
                        : "Compute"
                      : action}{" "}
                    · L{item.line}
                  </text>
                  <text x={x - 62} y={74} fontSize={11} fill="var(--quiet)">
                    {r.count} {cn ? "门" : "gates"} · D{r.depth}
                  </text>
                  <path
                    d={"M" + (x + 49) + " 68h12m-6 -6v12"}
                    stroke={color}
                    strokeWidth={1.7}
                  />
                  {wires.map((q) => (
                    <rect
                      key={q}
                      x={x - 46}
                      width={92}
                      y={y(q) - 5}
                      height={10}
                      rx={5}
                      fill={color}
                      opacity={selected ? 1 : 0.68}
                    />
                  ))}
                </g>
              );
            }
            const k = indices[i],
              gate = all[k],
              active = k === index,
              linked = b.matches?.has(k);
            const select = () => b.select(k);
            return (
              <g
                key={k}
                data-linked={linked || undefined}
                opacity={
                  !detail && b.matches?.size && !linked && !active ? 0.52 : 1
                }
              >
                {(active || linked) && (
                  <rect
                    x={x - 29}
                    y={3}
                    width={58}
                    height={height - 6}
                    rx={8}
                    fill="var(--mark)"
                    opacity={active ? 0.16 : 0.06}
                  />
                )}
                {gate.name.toLowerCase() === "measure" ? (
                  gate.wires.map((q) => (
                    <MeasurementSymbol
                      key={q}
                      x={x}
                      y={y(q)}
                      label={"q" + q}
                      wires={[q]}
                      onSelect={select}
                      selected={active}
                    />
                  ))
                ) : (
                  <GateSymbol
                    gate={gate}
                    index={k}
                    x={x}
                    width={54}
                    y={y}
                    bus={false}
                    onSelect={select}
                    selected={active}
                  />
                )}
              </g>
            );
          })}
          <g
            pointerEvents="none"
            transform={"translate(" + scroll.x / scale + ",0)"}
          >
            <rect
              width={34}
              height={height}
              fill="var(--paper)"
              opacity={0.95}
            />
            {Array.from({ length: n }, (_, wire) => (
              <text
                key={wire}
                x={6}
                y={y(wire) + 4}
                fontSize={12}
                fill="var(--quiet)"
              >
                q{wire}
              </text>
            ))}
          </g>
        </svg>
      </div>
      {mini && (
        <svg
          className="fq-map"
          aria-label="Circuit minimap"
          viewBox="0 0 1000 40"
          preserveAspectRatio="none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            navigate(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) navigate(e);
          }}
        >
          {steps.map(({ wires, color }, i) =>
            wires.length ? (
              <rect
                key={i}
                x={(1000 * (left + i * pitch - pitch * 0.35)) / width}
                y={(40 * y(Math.min(...wires))) / height - 2}
                width={Math.max(1, (700 * pitch) / width)}
                height={
                  4 +
                  (40 * (y(Math.max(...wires)) - y(Math.min(...wires)))) /
                    height
                }
                fill={color}
                opacity=".65"
              />
            ) : null,
          )}
          <rect
            x={(1000 * scroll.x) / (width * scale)}
            y={(40 * scroll.y) / (height * scale)}
            width={clamp((1000 * size.w) / (width * scale), 2, 1000)}
            height={Math.min(40, (40 * size.h) / (height * scale))}
            fill="var(--mark)"
            fillOpacity=".13"
            stroke="var(--mark)"
            strokeWidth={2}
          />
        </svg>
      )}
      {stats && (
        <div className="fq-module-cost" aria-label="Module resources">
          {semantic && (
            <button
              onClick={() => {
                expand(detail ? undefined : op.site.id);
                setZoom(undefined);
              }}
            >
              {detail ? (cn ? "收起" : "Collapse") : cn ? "展开" : "Expand"}
            </button>
          )}
          <span>
            {cn ? "门" : "Gates"} <b>{stats.count}</b>
          </span>
          <span title="Depth of the selected gates in isolation">
            {cn ? "深度" : "Depth"} <b>{stats.depth}</b>
          </span>
          <span>
            {cn ? "双比特" : "2Q"} <b>{stats.pairs}</b>
          </span>
          <span title={stats.wires.join(", ")}>
            {cn ? "比特" : "Qubits"} <b>{stats.wires.length}</b>
          </span>
          {stats.routing > 0 && (
            <span>
              {cn ? "路由" : "Routing"} <b>{stats.routing}</b>
            </span>
          )}
          <span title="Logical workspace wires outside declared ports">
            {cn ? "辅助" : "Aux"} <b>{stats.aux ?? "—"}</b>
          </span>
          <span title="Compute / uncompute gate counts at this source site">
            {cn ? "计算 / 反计算" : "Compute / undo"}{" "}
            <b>
              {stats.cost.compute.size} / {stats.cost.cleanup.size}
            </b>
          </span>
        </div>
      )}
    </>
  );
}
