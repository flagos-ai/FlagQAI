import test from "node:test";
import assert from "node:assert/strict";
import {
  synthesisLinks,
  moduleResources,
  gateResources,
} from "../src/state/synthesis-links.ts";

test("source links account for the Python wrapper, merged gates and missing IDs", () => {
  const links = synthesisLinks(
    {
      synthesis_sources: [
        { id: "a", line: 6 },
        { id: "b", line: 7 },
        { id: "wrapper", line: 2 },
      ],
      instructions: [
        { source_ids: ["a"] },
        { source_ids: ["a", "b", "a"] },
        { source_ids: ["wrapper", "missing"] },
        {},
      ],
    },
    "def main():\n  h(x)\n  z(x)",
    4,
  );
  assert.deepEqual([...links.byLine.get(2)], [0, 1]);
  assert.deepEqual(links.byGate.get(1), [2, 3]);
  assert.equal(links.byGate.size, 2);
  assert.equal(links.byLine.size, 2);
});
test("archives without source evidence never select the whole function", () => {
  const links = synthesisLinks(
    { instructions: [{}, {}] },
    "def main():\n  return x+y",
    3,
  );
  assert.equal(links.byGate.size, 0);
  assert.equal(links.byLine.size, 0);
});

test("semantic order survives scheduling, disjoint gates and fusion", () => {
  const links = synthesisLinks(
    {
      synthesis_sources: [
        { id: "multiply", line: 2 },
        { id: "unused", line: 3 },
        { id: "add", line: 3 },
        { id: "cleanup", line: 2 },
      ],
      instructions: [
        { source_ids: ["add"] },
        { source_ids: ["multiply"] },
        { source_ids: ["add", "multiply"] },
        { source_ids: ["cleanup"] },
      ],
    },
    "def f():\n    a=x*x\n    return a+y",
    0,
  );
  assert.deepEqual(
    links.operations.map((o) => [o.site.id, ...o.gates]),
    [
      ["multiply", 1, 2],
      ["add", 0, 2],
      ["cleanup", 3],
    ],
  );
});

test("module resources separate physical routing and logical workspace", () => {
  const compiled = {
    synthesis_sources: [
      { id: "mul", operation: "qint.multiply", line: 1, action: "compute" },
      { id: "inv", operation: "qint.multiply", line: 1, action: "uncompute" },
    ],
    instructions: [
      { wires: [0], source_ids: ["mul"] },
      { wires: [1], source_ids: ["mul"] },
      { wires: [0, 1], generated: "routing", source_ids: ["mul"] },
      { wires: [0, 1, 2], source_ids: ["inv"] },
    ],
    synthesis_logical: [{ wires: [0, 2], source_ids: ["mul"] }],
    synthesis_ports: [0, 1],
  };
  const { operations } = synthesisLinks(compiled, "return x*x", 0);
  const [mul, inv] = moduleResources(compiled, operations);
  assert.deepEqual(
    [mul.aux, mul.count, mul.pairs, mul.depth, mul.routing],
    [1, 3, 1, 2, 1],
  );
  assert.deepEqual(
    [inv.aux, inv.pairs, inv.cost.compute.size, inv.cost.cleanup.size],
    [undefined, 0, 3, 1],
  );
  assert.equal(gateResources(compiled.instructions).depth, 3);
});
