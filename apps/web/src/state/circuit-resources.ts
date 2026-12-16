import type {
  CircuitNode,
  Instruction,
  CompiledProgram,
} from "../contracts/quantum-workspace";

export function resourceTotals(c: CompiledProgram) {
  return {
    Qubits: c.qubits,
    Depth: c.depth,
    Gates: c.instructions.length,
    "Multi-qubit": c.instructions.filter((g) => g.wires.length > 1).length,
  };
}

export function gateIndex(gates: Instruction[], wire: number | null = null) {
  const groups = new Map<string, number[]>();
  gates.forEach((gate, i) => {
    if (wire !== null && !gate.wires.includes(wire)) return;
    const name = gate.name.toUpperCase();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(i);
  });
  return new Map(
    [...groups].sort(
      ([a, x], [b, y]) => y.length - x.length || a.localeCompare(b),
    ),
  );
}

export function revealGate(
  root: CircuitNode,
  visible: ReadonlySet<string>,
  index: number,
) {
  const next = new Set(visible);
  let node: CircuitNode | undefined = root;
  while (node) {
    next.add(node.id);
    node = node.children.find((child) => child.gate_indices.includes(index));
  }
  return next;
}

export function resourceDelta(count: number, base: number) {
  const diff = count - base;
  if (!diff) return "0";
  const sign = diff > 0 ? "+" : "−";
  const pct = base ? (Math.abs(diff) * 100) / base : 0;
  return (
    sign +
    Math.abs(diff) +
    (base ? " (" + (pct < 0.1 ? "<0.1" : Number(pct.toFixed(1))) + "%)" : "")
  );
}
