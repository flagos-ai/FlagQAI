import { parser } from "@lezer/python";
import type { SyntaxNode } from "@lezer/common";
import type { SynthesisSettings } from "./synthesis-recipe";

// Evaluate a closed subset of UInt expressions. Never execute a proposed
// Python function in order to decide whether it is safe to compile.
type Values = Map<string, bigint>;
function invalid(): never {
  throw Error(
    "Unsupported rewrite. Keep the original signature and use only UInt assignments, +, *, **, % and return.",
  );
}
function expression(text: string) {
  if (text.length > 512 || !/^[a-zA-Z0-9_ +*%()]+$/.test(text)) invalid();
  const tree = parser.parse(text);
  tree.iterate({
    enter(n) {
      if (n.type.isError) invalid();
    },
  });
  function compile(node: SyntaxNode, depth = 0): (env: Values) => bigint {
    if (depth > 36) invalid();
    const raw = text.slice(node.from, node.to);
    if (node.name === "VariableName") return (env) => env.get(raw) ?? invalid();
    if (node.name === "Number" && /^(0|[1-9]\d{0,75})$/.test(raw))
      return () => BigInt(raw);
    const a = node.firstChild,
      b = a?.nextSibling,
      c = b?.nextSibling;
    if (!a || !b || !c || c.nextSibling) invalid();
    if (node.name === "ParenthesizedExpression") return compile(b, depth + 1);
    if (node.name !== "BinaryExpression") invalid();
    const op = text.slice(b.from, b.to),
      l = compile(a, depth + 1),
      r = compile(c, depth + 1);
    if (op === "**" && !/^[1-8]$/.test(text.slice(c.from, c.to))) invalid();
    return (env) => {
      const x = l(env),
        y = r(env);
      const result =
        op === "+"
          ? x + y
          : op === "*"
            ? x * y
            : op === "**"
              ? x ** y
              : op === "%" && y > 0n && (y & (y - 1n)) === 0n
                ? x % y
                : invalid();
      if (result >= 1n << 256n) invalid();
      return result;
    };
  }
  const root = tree.topNode.firstChild;
  if (
    !root ||
    root.nextSibling ||
    root.name !== "ExpressionStatement" ||
    !root.firstChild ||
    root.firstChild.nextSibling
  )
    invalid();
  return compile(root.firstChild);
}
function evaluator(code: string) {
  const lines = code.trimEnd().split("\n");
  if (
    lines.length > 64 ||
    !/^def main\(x(: int)?, y(: int)?\)( -> int)?:$/.test(lines.shift() ?? "")
  )
    invalid();
  const output = lines.pop()?.match(/^    return (.+)$/);
  if (!output) invalid();
  const result = expression(output[1]);
  const assignments = lines.map((line) => {
    const m = line.match(/^    ([a-zA-Z][a-zA-Z0-9_]*) *= *(.+)$/);
    if (!m || ["x", "y"].includes(m[1])) invalid();
    return { name: m[1], read: expression(m[2]) };
  });
  return (x: number, y: number) => {
    const env = new Map([
      ["x", BigInt(x)],
      ["y", BigInt(y)],
    ]);
    for (const a of assignments) env.set(a.name, a.read(env));
    return result(env);
  };
}
export function verifyRewrite(
  before: string,
  after: string,
  s: SynthesisSettings,
) {
  if (before.trim() === after.trim()) throw Error("No source change proposed.");
  if (
    s.input !== "polynomial" ||
    before.split("\n")[0] !== after.split("\n")[0]
  )
    invalid();
  if (![s.x, s.y].every((v) => Number.isInteger(v) && v >= 1 && v <= 4))
    invalid();
  const a = evaluator(before),
    b = evaluator(after);
  for (let x = 0; x < 2 ** s.x; x++)
    for (let y = 0; y < 2 ** s.y; y++) {
      const left = a(x, y),
        right = b(x, y);
      if (left !== right)
        throw Error(
          "Mismatch at x=" + x + ", y=" + y + " · " + left + " ≠ " + right,
        );
    }
  return 2 ** (s.x + s.y);
}

// Reconstruct the physical output from |0...0>. Registers are in SDK
// most-significant-bit order and already reflect the final routing permutation.
// This checks a prepared state, not the unitary on arbitrary inputs.
export function verifyPreparedState(
  c: import("../contracts/quantum-workspace").CompiledProgram,
  source: string,
  s: SynthesisSettings,
) {
  const n = c.qubits;
  if (
    s.input !== "polynomial" ||
    ![s.x, s.y].every((v) => Number.isInteger(v) && v >= 1 && v <= 4) ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > 16 ||
    2 ** n * c.instructions.length > 16_000_000
  )
    throw Error("State verification exceeds the supported simulation budget.");
  const regs = c.registers ?? [];
  const port = (key: string) => regs.find((r) => r.name === key)?.wires ?? [];
  const x = port("x"),
    y = port("y"),
    z = port("result");
  const wires = [...x, ...y, ...z];
  const valid = (ws: number[]) =>
    new Set(ws).size === ws.length &&
    ws.every((w) => Number.isInteger(w) && w >= 0 && w < n);
  if (
    !valid(wires) ||
    x.length !== s.x ||
    y.length !== s.y ||
    !z.length ||
    regs.length !== 3
  )
    throw Error("Missing or incompatible output register layout.");
  const size = 2 ** n,
    re = new Float64Array(size),
    im = new Float64Array(size);
  // With a plain reversible arithmetic core we can additionally track
  // every input label. A permutation of inputs can preserve the uniform
  // superposition while changing behavior on individual basis states.
  const inputs = [...x, ...y];
  const prefix = c.instructions.slice(0, inputs.length);
  const track =
    inputs.every((w) =>
      prefix.some((g) => g.name.toLowerCase() === "h" && g.wires[0] === w),
    ) &&
    !c.instructions
      .slice(inputs.length)
      .some((g) => ["h", "u3", "ry"].includes(g.name.toLowerCase())) &&
    !c.instructions.some((g) => g.generated === "routing");
  const labels = track
    ? Uint32Array.from({ length: size }, (_, i) => i)
    : undefined;
  re[0] = 1;
  for (const g of c.instructions) {
    const gate = g.name.toLowerCase();
    const rotation = ["u3", "ry", "rz"].includes(gate);
    const params = g.params ?? {};
    const names =
      gate === "u3" ? ["theta", "phi", "lbd"] : rotation ? ["theta"] : [];
    const arity = ["cx", "cnot", "swap", "cz"].includes(gate)
      ? 2
      : gate === "ccx"
        ? 3
        : ["x", "h", "z", "s", "sdg", "t", "tdg", "u3", "rz", "ry"].includes(
              gate,
            )
          ? 1
          : 0;
    if (
      !arity ||
      arity !== g.wires.length ||
      !valid(g.wires) ||
      Object.keys(params).length !== names.length ||
      names.some((k) => !Number.isFinite(params[k]))
    )
      throw Error("Cannot verify gate: " + g.name);
    const target = 1 << g.wires[arity - 1],
      controls = g.wires.slice(0, -1).reduce((a, w) => a | (1 << w), 0);
    // U3 = diag(1, exp(i phi)) Ry(theta) diag(1, exp(i lambda)).
    // Rz differs from the last factor only by a global phase.
    const half = rotation && gate !== "rz" ? Number(params.theta) / 2 : 0;
    const phi = gate === "u3" ? Number(params.phi) : 0;
    const lambda =
      gate === "u3"
        ? Number(params.lbd)
        : gate === "rz"
          ? Number(params.theta)
          : 0;
    const ct = Math.cos(half),
      st = Math.sin(half),
      cp = Math.cos(phi),
      sp = Math.sin(phi),
      cl = Math.cos(lambda),
      sl = Math.sin(lambda);
    const angle =
      gate === "z" || gate === "cz"
        ? Math.PI
        : gate === "s" || gate === "sdg"
          ? Math.PI / 2
          : Math.PI / 4;
    const cos = Math.cos(angle),
      sin = Math.sin(angle) * (gate.endsWith("dg") ? -1 : 1);
    for (let a = 0; a < size; a++) {
      if (a & target || (a & controls) !== controls) continue;
      const b = a | target;
      if (rotation) {
        const r = re[b] * cl - im[b] * sl,
          i = re[b] * sl + im[b] * cl;
        const br = st * re[a] + ct * r,
          bi = st * im[a] + ct * i;
        re[a] = ct * re[a] - st * r;
        im[a] = ct * im[a] - st * i;
        re[b] = cp * br - sp * bi;
        im[b] = sp * br + cp * bi;
      } else if (gate === "h") {
        for (const v of [re, im]) {
          const lo = v[a],
            hi = v[b];
          v[a] = (lo + hi) * Math.SQRT1_2;
          v[b] = (lo - hi) * Math.SQRT1_2;
        }
      } else if (["x", "cx", "cnot", "ccx", "swap"].includes(gate)) {
        const j = gate === "swap" ? b ^ controls : b;
        if (labels) {
          const label = labels[a];
          labels[a] = labels[j];
          labels[j] = label;
        }
        const r = re[a],
          i = im[a];
        re[a] = re[j];
        im[a] = im[j];
        re[j] = r;
        im[j] = i;
      } else {
        const r = re[b],
          i = im[b];
        re[b] = r * cos - i * sin;
        im[b] = r * sin + i * cos;
      }
    }
  }
  const encode = (v: number, ws: number[]) =>
    ws.reduce((b, w, i) => b | (((v >> (ws.length - 1 - i)) & 1) << w), 0);
  const evaluate = evaluator(source);
  const count = 2 ** (s.x + s.y);
  let real = 0,
    imag = 0;
  for (let a = 0; a < 2 ** s.x; a++)
    for (let b = 0; b < 2 ** s.y; b++) {
      const out = evaluate(a, b);
      if (out >= 1n << BigInt(z.length))
        throw Error("Result register too small.");
      const index = encode(a, x) | encode(b, y) | encode(Number(out), z);
      if (labels && labels[index] !== (encode(a, x) | encode(b, y)))
        throw Error("Input mapping mismatch at x=" + a + ", y=" + b);
      real += re[index];
      imag += im[index];
    }
  // The overlap includes only expected outputs with every ancillary bit zero.
  const fidelity = (real * real + imag * imag) / count;
  if (!Number.isFinite(fidelity) || Math.abs(1 - fidelity) > 1e-9)
    throw Error("Prepared state mismatch · fidelity " + fidelity.toFixed(9));
  return fidelity;
}
