import type { CompiledProgram } from "../contracts/quantum-workspace";

// Gate indices are zero-based. Editor and captured Python lines are one-based.
export function synthesisLinks(
  compiled: CompiledProgram,
  body: string,
  offset: number,
) {
  const rows = body.split("\n");
  const catalog = new Map(compiled.synthesis_sources?.map((s) => [s.id, s]));
  type Site = NonNullable<CompiledProgram["synthesis_sources"]>[number];
  const groups = new Map<
    string,
    { site: Site; line: number; gates: Set<number> }
  >();
  const sitesByGate = new Map<number, string[]>();
  const byLine = new Map<number, Set<number>>();
  const byGate = new Map<number, number[]>();
  function link(index: number, line: number) {
    const gates = byLine.get(line) ?? new Set<number>();
    if (gates.has(index)) return;
    gates.add(index);
    byLine.set(line, gates);
    byGate.set(index, [...(byGate.get(index) ?? []), line]);
  }
  const gates = compiled.instructions;
  // Never fill gaps in a partial compiler map with inferred origins.
  gates.forEach((g, i) =>
    g.source_ids?.forEach((id) => {
      const site = catalog.get(id);
      if (!site) return;
      const line = (site.line ?? 0) - offset;
      if (!Number.isInteger(line) || !rows[line - 1]?.trim()) return;
      link(i, line);
      // One site may contribute to disjoint ranges or share a fused gate.
      const group = groups.get(id) ?? { site, line, gates: new Set<number>() };
      if (group.gates.has(i)) return;
      group.gates.add(i);
      groups.set(id, group);
      sitesByGate.set(i, [...(sitesByGate.get(i) ?? []), id]);
    }),
  );
  // Scheduling can move an independent addition gate ahead of a multiply.
  // Keep the compiler's semantic order and skip sites optimized away.
  const operations = [...catalog.keys()].flatMap((id) => groups.get(id) ?? []);
  return { byLine, byGate, operations, sitesByGate };
}

export type CircuitLevel = "semantic" | "logical" | "physical";
export type SemanticOperation = ReturnType<
  typeof synthesisLinks
>["operations"][number];

export function gateResources(gates: CompiledProgram["instructions"]) {
  const layers = new Map<number, number>();
  let depth = 0,
    pairs = 0,
    routing = 0;
  for (const gate of gates) {
    const layer = 1 + Math.max(0, ...gate.wires.map((q) => layers.get(q) ?? 0));
    for (const wire of gate.wires) layers.set(wire, layer);
    depth = Math.max(depth, layer);
    if (gate.wires.length === 2) pairs++;
    if (gate.generated === "routing") routing++;
  }
  return {
    depth,
    pairs,
    routing,
    count: gates.length,
    wires: [...layers.keys()].sort((a, b) => a - b),
  };
}

export function moduleResources(
  compiled: CompiledProgram,
  ops: SemanticOperation[],
) {
  const logical = new Map<string, Set<number>>();
  for (const g of compiled.synthesis_logical ?? [])
    for (const id of g.source_ids ?? []) {
      const wires = logical.get(id) ?? new Set<number>();
      for (const wire of g.wires) wires.add(wire);
      logical.set(id, wires);
    }
  const ports = compiled.synthesis_ports;
  const costs = new Map<
    string,
    { compute: Set<number>; cleanup: Set<number> }
  >();
  return ops.map((op) => {
    const { site } = op;
    const resource = gateResources(
      [...op.gates].map((i) => compiled.instructions[i]),
    );
    const registers = logical.get(site.id);
    const aux =
      ports && registers
        ? [...registers].filter((w) => !ports.includes(w)).length
        : undefined;
    const key = JSON.stringify([
      site.line,
      site.column,
      site.operation ?? site.label,
    ]);
    const cost = costs.get(key) ?? {
      compute: new Set<number>(),
      cleanup: new Set<number>(),
    };
    costs.set(key, cost);
    const target =
      site.action === "uncompute" || site.action === "phase_inverse"
        ? cost.cleanup
        : cost.compute;
    for (const gate of op.gates) target.add(gate);
    return {
      ...resource,
      aux,
      cost,
      logicalWires: registers ? [...registers] : undefined,
    };
  });
}
