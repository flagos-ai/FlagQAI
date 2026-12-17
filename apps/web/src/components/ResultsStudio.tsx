import { JointChart } from "./JointChart";
import { StudyReplay } from "./StudyReplay";
import { StudyExport } from "./StudyExport";
import { useRef, useState, useEffect, type RefObject } from "react";
import {
  bloch,
  csv,
  summary,
  type Plot,
  type Series,
  type Kind,
  type Sample,
  type Vector,
} from "../state/studio";
import { download } from "../state/exports";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";

const colors = [
  "#3577df",
  "#009b85",
  "#e48327",
  "#9b62cc",
  "#ce517d",
  "#51862d",
  "#637998",
];
const fmt = (v: number) => String(Number(v.toPrecision(5)));
const short = (s: string, n = 26) =>
  s.length > n ? s.slice(0, n - 1) + "…" : s;
const kinds = {
  line: "Lines",
  bar: "Bars",
  heatmap: "Heatmap",
  bloch: "Bloch sphere",
};

function Sphere({
  vector,
  q,
  rotation,
}: {
  vector: Vector;
  q: number;
  rotation: number;
}) {
  const state = bloch(vector, q);
  const a = (rotation * Math.PI) / 180;
  const project = (x: number, y: number, z: number) => [
    344 + 135 * (x * Math.cos(a) - y * Math.sin(a)),
    185 +
      135 * (0.4 * (x * Math.sin(a) + y * Math.cos(a)) - Math.sqrt(0.84) * z),
  ];
  const [x, y] = project(state.x, state.y, state.z);
  return (
    <>
      <circle
        cx="344"
        cy="185"
        r="135"
        stroke="currentColor"
        strokeOpacity=".4"
        fill="#4488ff"
        fillOpacity=".06"
      />
      <ellipse
        cx="344"
        cy="185"
        rx="135"
        ry="54"
        stroke="currentColor"
        strokeOpacity=".4"
        strokeDasharray="4 4"
        fill="none"
      />
      {["X", "Y", "Z"].map((l, i) => {
        const axis = (v: number) =>
          project(i === 0 ? v : 0, i === 1 ? v : 0, i === 2 ? v : 0);
        const [x1, y1] = axis(-1),
          [x2, y2] = axis(1),
          [tx, ty] = axis(1.15);
        return (
          <g key={l}>
            <line {...{ x1, y1, x2, y2 }} stroke="currentColor" opacity=".45" />
            <text x={tx} y={ty} textAnchor="middle">
              {l}
            </text>
          </g>
        );
      })}
      <line
        x1="344"
        y1="185"
        x2={x}
        y2={y}
        stroke={colors[0]}
        strokeWidth="4"
      />
      <circle cx={x} cy={y} r="6" fill={colors[0]}>
        <title>{JSON.stringify(state)}</title>
      </circle>
      {Object.entries(state).map(([k, v], i) => (
        <text key={k} x="530" y={142 + 25 * i}>
          {k} = {fmt(v)}
        </text>
      ))}
      <text x="344" y="347" textAnchor="middle">
        q{q} · reduced state · q0 first
      </text>
    </>
  );
}

function Graph({
  plot,
  series,
  kind,
  svg,
  inspect,
  pin,
  dark = false,
  q = 0,
  rotation = 30,
}: {
  plot: Plot;
  series: Series[];
  kind: Kind;
  svg?: RefObject<SVGSVGElement | null>;
  inspect: (text: string) => void;
  pin?: (text: string) => void;
  dark?: boolean;
  q?: number;
  rotation?: number;
}) {
  const points = series.flatMap((s) => s.points);
  if (!points.length) return null;
  const xs = [...new Set(points.map((p) => p.x))].sort((a, b) => a - b);
  const ys = points.map((p) => p.y);
  const heat = kind === "heatmap",
    bars = kind === "bar",
    sphere = kind === "bloch";
  const left = heat ? 150 : 80,
    width = 695 - left,
    top = 60,
    h = heat ? Math.max(230, series.length * 31) : 230;
  const low = Math.min(...ys, ...(bars ? [0] : [])),
    high = Math.max(...ys, ...(bars ? [0] : []));
  const pad =
    low === high
      ? Math.max(0.01, Math.abs(low) * 0.1)
      : bars
        ? 0
        : (high - low) * 0.08;
  const y = (v: number) =>
    top + h - (h * (v - low + pad)) / (high - low + 2 * pad);
  const ordinal = new Map(xs.map((v, i) => [v, i]));
  const x = (v: number) =>
    left +
    width *
      (bars || heat
        ? (ordinal.get(v)! + 0.5) / xs.length
        : xs.length === 1
          ? 0.5
          : (v - xs[0]) / (xs.at(-1)! - xs[0]));
  const bw = width / xs.length,
    rh = h / series.length;
  const fg = dark ? "#d8e3f4" : "#293b54";
  const legendY = top + h + 76;
  const height = sphere
    ? 370
    : legendY + (heat ? 0 : Math.ceil(series.length / 3) * 22) + 10;
  const color = (s: Series) => colors[plot.series.indexOf(s) % colors.length];
  return (
    <svg
      ref={svg}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={"0 0 720 " + height}
      width="720"
      height={height}
      role="img"
      aria-label={plot.title + " · " + kinds[kind]}
      color={fg}
      fill={fg}
      fontFamily="system-ui, sans-serif"
      fontSize="12"
    >
      <rect width="720" height={height} fill={dark ? "#1a202a" : "#fff"} />
      <text x="22" y="25" fontWeight="600" fontSize="14">
        {short(plot.title, 45)}
      </text>
      {sphere && plot.vector ? (
        <Sphere vector={plot.vector} q={q} rotation={rotation} />
      ) : (
        <>
          <text x={left} y="46">
            {plot.y}
            {heat ? " · " + fmt(low) + " – " + fmt(high) : ""}
          </text>
          {!heat &&
            Array.from({ length: 6 }, (_, i) => {
              const value = low - pad + (i * (high - low + 2 * pad)) / 5;
              return (
                <g key={i}>
                  <line
                    x1={left}
                    y1={y(value)}
                    x2={695}
                    y2={y(value)}
                    stroke={fg}
                    opacity=".13"
                  />
                  <text x={left - 10} y={y(value) + 4} textAnchor="end">
                    {fmt(value)}
                  </text>
                </g>
              );
            })}
          {xs.map((v, i) => {
            const last = xs[i - 1],
              label = points.find((p) => p.x === v)?.label ?? fmt(v);
            if (
              i % Math.ceil(xs.length / 8) ||
              (i > 0 && !bars && !heat && x(v) - x(last) < 52 && xs.length <= 8)
            )
              return null;
            return (
              <text key={v} x={x(v)} y={top + h + 20} textAnchor="middle">
                {short(label, 9)}
              </text>
            );
          })}
          <text x={(left + 695) / 2} y={top + h + 49} textAnchor="middle">
            {plot.x}
          </text>
          {series.map((s, j) => {
            const stats = summary(s, plot.direction);
            return (
              <g key={j}>
                {heat && (
                  <text
                    x={left - 8}
                    y={top + rh * (j + 0.5) + 4}
                    textAnchor="end"
                  >
                    {short(s.name, 19)}
                  </text>
                )}
                {kind === "line" && (
                  <polyline
                    points={s.points
                      .map((p) => x(p.x) + "," + y(p.y))
                      .join(" ")}
                    stroke={color(s)}
                    strokeWidth="2.4"
                    fill="none"
                    strokeLinejoin="round"
                  />
                )}
                {s.points.map((p, i) => {
                  const label =
                    s.name +
                    " · " +
                    plot.x +
                    " " +
                    (p.label ?? p.x) +
                    " · " +
                    plot.y +
                    " " +
                    p.y +
                    (p.params ? " · " + p.params : "");
                  const cx = x(p.x),
                    cy = y(p.y),
                    ratio = low === high ? 0.5 : (p.y - low) / (high - low);
                  const mark = stats.outliers.includes(p)
                    ? "#e16b2a"
                    : stats.best === p
                      ? "#0fa886"
                      : undefined;
                  return (
                    <g
                      key={i}
                      tabIndex={0}
                      aria-label={label}
                      onPointerEnter={() => inspect(label)}
                      onFocus={() => inspect(label)}
                      onClick={() => {
                        inspect(label);
                        pin?.(label);
                      }}
                      onKeyDown={(e) => {
                        if (pin && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          pin(label);
                        }
                      }}
                      style={{ cursor: "crosshair" }}
                    >
                      <title>{label}</title>
                      {heat ? (
                        <>
                          <rect
                            x={cx - bw / 2 + 1}
                            y={top + j * rh + 1}
                            width={Math.max(1, bw - 2)}
                            height={rh - 2}
                            rx="3"
                            fill={
                              "hsl(" +
                              (192 + ratio * 37) +
                              ",65%," +
                              (92 - ratio * 58) +
                              "%)"
                            }
                            stroke={mark}
                            strokeWidth={mark ? 3 : 0}
                          />
                          {bw > 58 && (
                            <text
                              fill={ratio > 0.6 ? "white" : "#122b40"}
                              textAnchor="middle"
                              x={cx}
                              y={top + (j + 0.5) * rh + 4}
                            >
                              {fmt(p.y)}
                            </text>
                          )}
                        </>
                      ) : bars ? (
                        <rect
                          x={cx - bw * 0.4 + (j * bw * 0.8) / series.length}
                          width={Math.max(0.6, (bw * 0.78) / series.length)}
                          y={Math.min(y(0), cy)}
                          height={Math.max(1, Math.abs(cy - y(0)))}
                          rx="2"
                          fill={color(s)}
                          stroke={mark}
                          strokeWidth="2"
                        />
                      ) : (
                        <>
                          {mark && (
                            <circle
                              cx={cx}
                              cy={cy}
                              r="8"
                              stroke={mark}
                              fill="none"
                              strokeWidth="2"
                            />
                          )}
                          <circle
                            cx={cx}
                            cy={cy}
                            r={xs.length > 80 ? 2 : 4}
                            fill={color(s)}
                          />
                          <circle cx={cx} cy={cy} r="8" fill="transparent" />
                        </>
                      )}
                    </g>
                  );
                })}
                {!heat && (
                  <g
                    transform={
                      "translate(" +
                      (30 + (j % 3) * 226) +
                      " " +
                      (legendY + Math.floor(j / 3) * 22) +
                      ")"
                    }
                  >
                    <circle r="4" fill={color(s)} />
                    <text x="10" y="4">
                      {short(s.name, 28)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
          {heat && (
            <g>
              {Array.from({ length: 90 }, (_, i) => (
                <rect
                  key={i}
                  x={520 + i * 1.8}
                  y="34"
                  width="2"
                  height="10"
                  fill={
                    "hsl(" +
                    (192 + (i * 37) / 89) +
                    ",65%," +
                    (92 - (i * 58) / 89) +
                    "%)"
                  }
                />
              ))}
            </g>
          )}
        </>
      )}
    </svg>
  );
}

type Jobs = ReturnType<typeof import("../hooks/useStudies").useStudies>;
function FollowUp({ jobs, focus }: { jobs: Jobs; focus: string }) {
  const [text, setText] = useState("");
  const task = jobs.task;
  if (!task || task.status !== "completed") return null;
  const disabled = jobs.busy;
  const run = (mode: "branch" | "ask", request = text) =>
    void jobs.follow(mode, request.trim(), focus);
  const presets = [
    [
      "Refine scan",
      "Increase the sampling density between existing x values while retaining the original range, circuit and units.",
    ],
    [
      "Scale up",
      "Test a larger instance of the same system within the qubit limit, preserving the original metrics and explaining changes.",
    ],
    [
      "Vary noise",
      "Sweep independent readout flip probability from 0 to 0.5, keeping the original circuit and reporting comparable observables.",
    ],
  ];
  return (
    <div className="studio-follow">
      <div className="studio-tools">
        <strong>Ask or continue</strong>
        <span />
        {task.study.link && (
          <button onClick={() => jobs.select(task.study.link!.id)}>
            ← Source {task.study.link.group}
          </button>
        )}
      </div>
      <small>
        Uses {task.backend} · Sends your request, recorded data, experiment code
        and prior Q&A to the configured model. Branches run separately (up to 3
        rounds, 12 min).
      </small>
      <div className="studio-tools">
        <input
          aria-label="Study follow-up"
          disabled={disabled}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Click a point to pin it, then ask or describe a new experiment…"
        />
        <button disabled={disabled || !text.trim()} onClick={() => run("ask")}>
          Ask Agent
        </button>
        <button
          className="primary"
          disabled={disabled || !text.trim()}
          onClick={() => run("branch")}
        >
          Run branch
        </button>
      </div>
      <div className="studio-tools">
        Quick branch{" "}
        {presets.map(([label, request]) => (
          <button
            key={label}
            title={request}
            disabled={disabled}
            onClick={() => run("branch", request)}
          >
            {label}
          </button>
        ))}
      </div>
      {jobs.error && <p role="alert">{jobs.error}</p>}
    </div>
  );
}
export function ResultsStudio({ plot, jobs }: { plot: Plot; jobs?: Jobs }) {
  const [open, setOpen] = useState(false);
  const ready = plot.series.some((s) => s.points.length);
  const task = jobs?.task;
  const replay = task?.study.replay;
  if (!ready && !open && !replay) return null;
  return (
    <>
      <button
        className="studio-open"
        disabled={!ready && !replay}
        onClick={() => setOpen(true)}
      >
        Results Studio ↗
      </button>

      {open && (
        <Modal
          className="fq-studio"
          layout="flush"
          label="Results Studio"
          onClose={() => setOpen(false)}
        >
          <header>
            <h2>Results Studio</h2>
            {jobs && task && ready && task.status === "completed" && (
              <button
                className="studio-reproduce"
                disabled={jobs.busy}
                title="Replay every successful round in the selected Python environment without Agent calls"
                onClick={() => void jobs.reproduce()}
              >
                ↻ Reproduce
              </button>
            )}
            {task && ready && task.status === "completed" && (
              <StudyExport study={task.study} key={"export-" + task.id} />
            )}
            <CloseButton
              label="Close Results Studio"
              onClick={() => setOpen(false)}
            />
          </header>
          {jobs && task && (
            <div className="studio-status" role="status">
              <strong>
                {task.study.group} · {task.label}
              </strong>
              {task.study.link && <span>{task.study.goal}</span>}
              {task.study.link && task.status !== "completed" && (
                <button onClick={() => jobs.select(task.study.link!.id)}>
                  ← Source {task.study.link.group}
                </button>
              )}
            </div>
          )}
          {jobs?.error && <p role="alert">{jobs.error}</p>}
          {jobs && task && replay && (
            <StudyReplay
              key={"replay-" + task.id}
              group={task.study.group}
              report={replay}
              select={jobs.select}
            />
          )}

          {ready && (
            <Studio
              plot={plot}
              jobs={jobs}
              key={"chart-" + (task?.id ?? plot.title)}
            />
          )}
        </Modal>
      )}
    </>
  );
}

export function StudioPreview({ plot }: { plot: Plot }) {
  return plot.series.length ? (
    <div className="studio-mini">
      <Studio plot={plot} mini />
    </div>
  ) : null;
}
export function Studio({
  plot,
  mini = false,
  jobs,
}: {
  plot: Plot;
  mini?: boolean;
  jobs?: Jobs;
}) {
  const [choice, setKind] = useState<Kind>(),
    [hidden, hide] = useState<string[]>([]),
    [zoom, scale] = useState(1),
    [focus, pin] = useState(""),
    [hover, inspect] = useState(""),
    [q, setQ] = useState(0),
    [rotation, rotate] = useState(30),
    [error, setError] = useState("");
  const svg = useRef<SVGSVGElement>(null);
  const [dark, theme] = useState(false);
  useEffect(() => {
    const host = document.querySelector(".fq-workspace");
    const read = () => theme(host?.getAttribute("data-theme") === "dark");
    read();
    const obs = new MutationObserver(read);
    if (host)
      obs.observe(host, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  const repeatedX = plot.series.some(
    (s) => new Set(s.points.map((p) => p.x)).size !== s.points.length,
  );
  const requested = choice ?? plot.kind;
  const kind =
    repeatedX && (requested === "bar" || requested === "heatmap")
      ? "line"
      : requested;
  const visible = plot.series.filter(
    (s) => !hidden.includes(s.name) && s.points.length,
  );
  const data = visible.length
    ? visible
    : plot.series.filter((s) => s.points.length);
  const vector = plot.vector;
  const sphere = kind === "bloch" && !!vector;
  async function save(format: string) {
    setError("");
    try {
      if (format === "CSV") {
        const components = sphere
          ? Object.entries(bloch(vector, q)).map(([label, y], x) => ({
              label,
              y,
              x,
            }))
          : null;
        download(
          "results.csv",
          components
            ? csv([{ name: "q" + q, points: components }], "Component", "Value")
            : csv(data, plot.x, plot.y),
          "text/csv;charset=utf-8",
        );
        return;
      }
      if (!svg.current) return;
      const xml = new XMLSerializer().serializeToString(svg.current);
      if (format === "SVG") {
        download("results.svg", xml, "image/svg+xml");
        return;
      }
      const image = new Image();
      const url = URL.createObjectURL(
        new Blob([xml], { type: "image/svg+xml" }),
      );
      try {
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = 1440;
        canvas.height = Math.round(image.naturalHeight * 2);
        canvas
          .getContext("2d")!
          .drawImage(image, 0, 0, canvas.width, canvas.height);
        const a = document.createElement("a");
        a.download = "results.png";
        a.href = canvas.toDataURL("image/png");
        a.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      setError("Image export unavailable. Try SVG or CSV.");
    }
  }
  return (
    <section className="studio-content">
      {jobs?.task && <JointChart key={jobs.task.id} study={jobs.task.study} />}
      {!mini && (
        <div className="studio-tools">
          <select
            aria-label="Chart type"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as Kind);
              inspect("");
              scale(1);
            }}
          >
            {Object.entries(kinds).map(([k, v]) => (
              <option
                key={k}
                disabled={
                  (k === "bloch" && !vector) ||
                  (repeatedX && (k === "bar" || k === "heatmap"))
                }
                value={k}
              >
                {v}
              </option>
            ))}
          </select>
          <button
            aria-label="Zoom out"
            disabled={zoom <= 1}
            onClick={() => scale(zoom - 0.5)}
          >
            −
          </button>
          <button title="Reset zoom" onClick={() => scale(1)}>
            {zoom * 100}%
          </button>
          <button
            aria-label="Zoom in"
            disabled={zoom >= 5}
            onClick={() => scale(zoom + 0.5)}
          >
            +
          </button>
          <span />
          {["PNG", "SVG", "CSV"].map((k) => (
            <button key={k} onClick={() => void save(k)}>
              {k}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!mini && (
        <small>
          {plot.note}{" "}
          {repeatedX &&
            "Repeated x values require lines to preserve all points."}{" "}
          {!vector &&
            " · Bloch sphere requires a complete complex statevector."}
        </small>
      )}
      {sphere ? (
        <div className="studio-tools">
          <select
            aria-label="Qubit"
            value={q}
            onChange={(e) => setQ(Number(e.target.value))}
          >
            {Array.from({ length: Math.log2(vector.length) }, (_, i) => (
              <option value={i} key={i}>
                q{i}
              </option>
            ))}
          </select>
          <input
            aria-label="Rotate sphere"
            type="range"
            min="0"
            max="360"
            value={rotation}
            onChange={(e) => rotate(+e.target.value)}
          />
        </div>
      ) : (
        plot.series.length > 1 && (
          <div className="studio-legend">
            {plot.series.map((s, i) => (
              <button
                key={s.name}
                aria-pressed={data.includes(s)}
                disabled={data.length === 1 && data.includes(s)}
                onClick={() => {
                  hide(
                    data.includes(s)
                      ? [...hidden, s.name]
                      : hidden.filter((n) => n !== s.name),
                  );
                  inspect("");
                }}
              >
                <b style={{ background: colors[i % colors.length] }} />
                {s.name}
              </button>
            ))}
          </div>
        )
      )}
      <div className="studio-scroll">
        <div style={{ width: zoom * 100 + "%" }}>
          <Graph
            {...{ kind, plot, svg, inspect, dark, q, rotation }}
            pin={jobs ? pin : undefined}
            series={data}
          />
        </div>
      </div>
      {!sphere && (
        <output>{hover || "Hover or tap a point to inspect its value."}</output>
      )}
      {jobs?.task?.study.link?.mode === "ask" && plot.analysis && (
        <article>
          <h3>Agent answer</h3>
          {plot.analysis}
        </article>
      )}
      {jobs && focus && (
        <div className="studio-tools">
          Pinned · {focus}
          <button onClick={() => pin("")}>Clear point</button>
        </div>
      )}
      {jobs && <FollowUp jobs={jobs} focus={focus} />}
      {!mini && !sphere && (
        <div className="studio-stats">
          {data.map((s) => {
            const { low, high, best, delta, outliers } = summary(
              s,
              plot.direction,
            );
            const point = (p: Sample) =>
              fmt(p.y) +
              " @ " +
              (p.label ?? fmt(p.x)) +
              (p.params ? " · " + p.params : "");
            return (
              <div key={s.name}>
                <strong>{s.name}</strong>{" "}
                {best
                  ? "Best tested " + point(best)
                  : "Range " + fmt(low.y) + " – " + fmt(high.y)}
                {kind === "line" && s.points.length > 1
                  ? " · Δ " + fmt(delta)
                  : ""}
                {outliers.length > 0 && (
                  <p>
                    Potential outliers (1.5 × IQR) ·{" "}
                    {outliers.map(point).join(", ")}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!mini && jobs?.task?.study.link?.mode !== "ask" && plot.analysis && (
        <article>
          <h3>Agent analysis · full study</h3>
          {plot.analysis}
        </article>
      )}
    </section>
  );
}
