import assert from "node:assert/strict";
import test from "node:test";
import {
  hardwareArgs,
  parseHardware,
  fabricEdges,
  hardwareError,
  routingMap,
} from "../src/state/synthesis-hardware.ts";
const line = { line: true, basis: false };
test("all device profiles use undirected edges including incomplete grid rows", () => {
  assert.equal(fabricEdges({ line: false }, 5).length, 10);
  assert.equal(fabricEdges(line, 5).length, 4);
  assert.equal(fabricEdges({ ...line, fabric: "ring" }, 5).length, 5);
  assert.deepEqual(fabricEdges({ ...line, fabric: "grid" }, 5), [
    [0, 1],
    [1, 2],
    [0, 3],
    [3, 4],
    [1, 4],
  ]);
});
test("custom graph and gate basis round trip as literal Python data", () => {
  const s = {
    line: true,
    fabric: "custom",
    edges: "0-1, 0-2, 0-3",
    basis: true,
    native: "h cx rz u3",
  };
  const { topology, basis } = hardwareArgs(s);
  assert.deepEqual(parseHardware(topology, basis), s);
  assert.equal(hardwareError(s, false, 4), undefined);
  for (const edges of ["0-0", "0-1,1-0", "0-1,2-3", "0-16", "0-1)"])
    assert.ok(hardwareError({ ...s, edges }, false));
  assert.ok(hardwareError({ ...s, native: 'cx")' }, false));
  assert.ok(hardwareError(s, false, 5));
});
test("replay ignores program SWAPs and counts disjoint routing CX triples once", () => {
  const cx = (a, b) => ({ name: "cx", generated: "routing", wires: [a, b] });
  const circuit = {
    qubits: 4,
    synthesis_sources: [{}],
    instructions: [
      { name: "swap", wires: [1, 2] },
      cx(0, 1),
      { name: "swap", wires: [2, 3], generated: "routing" },
      cx(1, 0),
      cx(0, 1),
    ],
  };
  const m = routingMap(circuit, line);
  assert.equal(m.swaps, 2);
  assert.equal(m.routing, 4);
  assert.deepEqual(m.layout, [1, 0, 3, 2]);
  assert.equal(m.ranked[0].routing.length, 3);
  assert.equal(
    routingMap({ ...circuit, instructions: [cx(0, 1)] }, line).layout,
    null,
  );
  assert.equal(
    routingMap(
      {
        ...circuit,
        instructions: [cx(0, 1), { name: "x", wires: [1] }, cx(1, 0), cx(0, 1)],
      },
      line,
    ).layout,
    null,
  );
});
