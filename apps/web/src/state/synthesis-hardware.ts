import type { SynthesisSettings } from "./synthesis-recipe";
import type { CompiledProgram } from "../contracts/quantum-workspace";
import { gateResources } from "./synthesis-links.ts";

export type Edge = [number, number];
export const standardBasis = "x h s sdg t tdg ry rz cx u3 swap";
export const withoutSwap = standardBasis.replace(" swap", "");
export function hardwareName(s: SynthesisSettings, cn: boolean) {
  if (s.chip) return s.chip.name;
  if (!s.line) return cn ? "全连接" : "All-to-all";
  switch (s.fabric) {
    case "ring":
      return cn ? "环形" : "Ring";
    case "grid":
      return cn ? "二维网格" : "2D grid";
    case "custom":
      return cn ? "自定义" : "Custom";
    default:
      return cn ? "线性连接" : "Linear chain";
  }
}
export function basisName(s: SynthesisSettings, cn: boolean) {
  if (!s.basis) return cn ? "自动门集" : "Auto basis";
  return s.native !== undefined ? s.native : cn ? "线性门集" : "Linear basis";
}
export function edgeKey(a: number, b: number) {
  return Math.min(a, b) + "-" + Math.max(a, b);
}
export function readEdges(raw: string): Edge[] {
  const edges: Edge[] = [];
  for (const token of raw.trim().split(/[\s,;]+/)) {
    const pair = token.match(/^(\d{1,2})-(\d{1,2})$/);
    if (!pair || +pair[1] === +pair[2] || Math.max(+pair[1], +pair[2]) > 15)
      return [];
    edges.push([+pair[1], +pair[2]]);
  }
  return edges;
}
export function fabricEdges(s: SynthesisSettings, n: number): Edge[] {
  if (s.line && s.fabric === "custom")
    return readEdges(s.edges ?? "").filter(([a, b]) => a < n && b < n);
  const out: Edge[] = [];
  const cols = Math.ceil(Math.sqrt(n));
  for (let b = 1; b < n; b++) {
    if (!s.line) {
      for (let a = 0; a < b; a++) out.push([a, b]);
    } else if (s.fabric === "grid") {
      if (b % cols) out.push([b - 1, b]);
      if (b >= cols) out.push([b - cols, b]);
    } else out.push([b - 1, b]);
  }
  if (s.line && s.fabric === "ring" && n > 2) out.push([n - 1, 0]);
  return out;
}
export function hardwareError(s: SynthesisSettings, cn: boolean, minimum = 1) {
  if (s.chip) {
    if (s.chip.readout.length < minimum || s.calibration)
      return cn
        ? "芯片位数不足或噪声模型冲突。"
        : "Chip too small or incompatible noise model.";
  }
  if (s.calibration && (minimum > 3 || s.width > 3 || !s.line || s.fabric))
    return cn
      ? "校准快照仅支持线性连接的 1–3 个比特，请调整位数。"
      : "This snapshot requires a linear chain of up to 3 qubits. Reduce register size or turn noise off.";
  if (!s.chip && s.line && s.fabric === "custom") {
    const pairs = readEdges(s.edges ?? "");
    if (
      !pairs.length ||
      new Set(pairs.map(([a, b]) => edgeKey(a, b))).size !== pairs.length
    )
      return cn
        ? "请输入不重复的连接，例如 0-1, 1-2。"
        : "Use unique links such as 0-1, 1-2 (indices 0–15).";
    const seen = new Set([0]);
    for (let i = 0; i < 16; i++)
      for (const [a, b] of pairs)
        if (seen.has(a) || seen.has(b)) {
          seen.add(a);
          seen.add(b);
        }
    if (seen.size !== 1 + Math.max(...pairs.flat()))
      return cn
        ? "从 0 开始连续编号并连接全部比特。"
        : "Connect every qubit, numbered consecutively from 0.";
    if (seen.size < minimum)
      return cn
        ? "设备比特数不足。"
        : "Device has fewer qubits than the program needs.";
  }
  if (s.basis && s.native !== undefined) {
    const names = gateNames(s);
    if (
      !names.length ||
      names.some((n) => !/^[a-z][a-z0-9_]*$/.test(n)) ||
      names.length !== new Set(names).size
    )
      return cn ? "请输入不重复的门名。" : "Provide distinct gate names.";
  }
}
function gateNames(s: SynthesisSettings) {
  return (s.native ?? standardBasis)
    .toLowerCase()
    .trim()
    .split(/[,\s]+/)
    .filter(Boolean);
}
export function hardwareArgs(s: SynthesisSettings) {
  const topology = !s.line
    ? "None"
    : s.fabric === "custom"
      ? "(" +
        readEdges(s.edges ?? "")
          .map(([a, b]) => "(" + a + ", " + b + ")")
          .join(", ") +
        ",)"
      : JSON.stringify(s.fabric ?? "line");
  const names = gateNames(s);
  const basis = s.basis
    ? "\n    basis=(" +
      names.map((n) => JSON.stringify(n)).join(", ") +
      (names.length === 1 ? "," : "") +
      "),"
    : "";
  return { topology, basis };
}
export function parseHardware(topology: string, tail: string) {
  const raw = tail.match(/\n    basis=\(([^\n]*)\),/)?.[1];
  const names = raw?.match(/[a-z][a-z0-9_]*/g)?.join(" ");
  const edges = topology.startsWith("(")
    ? Array.from(
        topology.matchAll(/\((\d+), (\d+)\)/g),
        (m) => m[1] + "-" + m[2],
      ).join(", ")
    : undefined;
  const fabric = edges
    ? "custom"
    : topology === '"ring"'
      ? "ring"
      : topology === '"grid"'
        ? "grid"
        : undefined;
  return {
    line: topology !== "None",
    basis: raw !== undefined,
    ...(fabric ? { fabric } : {}),
    ...(edges ? { edges } : {}),
    ...(names && names !== standardBasis ? { native: names } : {}),
  } as Pick<
    SynthesisSettings,
    "line" | "basis" | "fabric" | "edges" | "native"
  >;
}

// Replay only compiler-tagged routing operations. A source SWAP is algorithmic.
// CX triples may be interleaved with operations on disjoint wires.
export function routingMap(
  c: CompiledProgram,
  s: SynthesisSettings,
  sites?: number[],
) {
  if (s.chip && sites) {
    const edges = s.chip.edges
      .flatMap(([a, b]) => {
        const x = sites.indexOf(a),
          y = sites.indexOf(b);
        return x < 0 || y < 0 ? [] : [x + "-" + y];
      })
      .join(", ");
    s = { ...s, line: true, fabric: "custom", edges };
  }
  const edges = new Map(
    fabricEdges(s, c.qubits).map(([a, b]) => [
      edgeKey(a, b),
      { a, b, gates: [] as number[], routing: [] as number[], swaps: 0 },
    ]),
  );
  const layout = Array.from({ length: c.qubits }, (_, i) => i);
  const pending = new Map<
    string,
    { first: number; second: number; count: number }
  >();
  const swapsAt = new Map<number, [number, number]>();
  let valid = !s.line || !!c.synthesis_sources?.length,
    swaps = 0;
  const exchange = (a: number, b: number) => {
    [layout[a], layout[b]] = [layout[b], layout[a]];
    swaps++;
  };
  c.instructions.forEach((g, i) => {
    const [a, b] = g.wires;
    for (const part of pending.values()) {
      if (g.wires.includes(part.first) || g.wires.includes(part.second)) {
        if (
          g.generated !== "routing" ||
          !["cx", "cnot"].includes(g.name.toLowerCase()) ||
          g.wires.length !== 2 ||
          edgeKey(a, b) !== edgeKey(part.first, part.second)
        )
          valid = false;
      }
    }
    if (g.wires.length !== 2) {
      if (g.generated === "routing" || (s.line && g.wires.length > 2))
        valid = false;
      return;
    }
    const key = edgeKey(a, b),
      edge = edges.get(key);
    if (!edge) {
      valid = false;
      return;
    }
    edge.gates.push(i);
    if (g.generated !== "routing") return;
    edge.routing.push(i);
    const name = g.name.toLowerCase();
    if (name === "swap") {
      swapsAt.set(i, [layout[a], layout[b]]);
      exchange(a, b);
      edge.swaps++;
      return;
    }
    if (name !== "cx" && name !== "cnot") {
      valid = false;
      return;
    }
    const part = pending.get(key);
    if (!part) pending.set(key, { first: a, second: b, count: 1 });
    else if (part.count === 1 && part.first === b) part.count++;
    else if (part.count === 2 && part.first === a) {
      pending.delete(key);
      swapsAt.set(i, [layout[a], layout[b]]);
      exchange(a, b);
      edge.swaps++;
    } else valid = false;
  });
  const ranked = [...edges.values()].sort(
    (a, b) =>
      b.routing.length - a.routing.length || b.gates.length - a.gates.length,
  );
  const base = gateResources(
    c.instructions.filter((g) => g.generated !== "routing"),
  );
  return {
    ranked,
    swapsAt,
    layout: valid && !pending.size ? layout : null,
    swaps,
    routing: c.instructions.length - base.count,
    depthDelta: gateResources(c.instructions).depth - base.depth,
  };
}
