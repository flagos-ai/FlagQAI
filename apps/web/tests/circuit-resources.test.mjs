import { test } from "node:test";
import assert from "node:assert/strict";
import {
  gateIndex,
  resourceTotals,
  resourceDelta,
  revealGate,
} from "../src/state/circuit-resources.ts";
const instructions = [
  { name: "H", wires: [0] },
  { name: "cx", wires: [0, 1] },
  { name: "h", wires: [1] },
  { name: "ccx", wires: [0, 1, 2] },
];
test("gate filters preserve original indices and count multi-wire operations once", () => {
  assert.deepEqual(gateIndex(instructions).get("H"), [0, 2]);
  assert.deepEqual(gateIndex(instructions, 1).get("H"), [2]);
  assert.deepEqual(gateIndex(instructions, 0).get("CX"), [1]);
  assert.equal(gateIndex(instructions, 3).size, 0);
  assert.deepEqual(resourceTotals({ instructions, qubits: 3, depth: 4 }), {
    Qubits: 3,
    Depth: 4,
    Gates: 4,
    "Multi-qubit": 2,
  });
});
test("comparisons account for added and removed gates without dividing by zero", () => {
  assert.equal(resourceDelta(0, 0), "0");
  assert.equal(resourceDelta(3, 0), "+3");
  assert.equal(resourceDelta(0, 3), "−3 (100%)");
  assert.equal(resourceDelta(4, 3), "+1 (33.3%)");
});
test("gate lookup reveals only its path while preserving open branches", () => {
  const leaf = (id, i) => ({ id, gate_indices: [i], children: [] });
  const root = {
    id: "root",
    children: [
      leaf("first", 0),
      {
        id: "second",
        gate_indices: [1, 2],
        children: [leaf("a", 1), leaf("b", 2)],
      },
    ],
  };
  const visible = new Set(["first"]);
  assert.deepEqual(
    [...revealGate(root, visible, 2)],
    ["first", "root", "second", "b"],
  );
  assert.deepEqual([...visible], ["first"]);
});
