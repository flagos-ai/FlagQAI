import test from "node:test";
import assert from "node:assert/strict";
import { verifyRewrite } from "../src/state/synthesis-verify.ts";
const fn = "def main(x: int, y: int) -> int:\n    return ";
const s = { input: "polynomial", x: 4, y: 4 };
test("checked UInt rewrites cover all inputs and produce counterexamples", () => {
  assert.equal(verifyRewrite(fn + "x*x+y", fn + "(x ** 2) + y", s), 256);
  assert.throws(
    () => verifyRewrite(fn + "x+y", fn + "(x+y)%16", s),
    /x=1, y=15/,
  );
});
test("unchecked code cannot enter compilation", () => {
  for (const body of [
    "f(x)",
    "x or y",
    "x+y\nprint(1)",
    "x ** 9999",
    "x.__class__",
    "x+y;pass",
    "x[0]",
  ])
    assert.throws(() => verifyRewrite(fn + "x+y", fn + body, s));
});

import { verifyPreparedState } from "../src/state/synthesis-verify.ts";
const gate = (name, ...wires) => ({ name, wires });
const circuit = {
  qubits: 4,
  registers: [
    { name: "x", wires: [0] },
    { name: "y", wires: [1] },
    { name: "result", wires: [2] },
  ],
  instructions: [gate("h", 0), gate("h", 1), gate("ccx", 0, 1, 2)],
};
const check = (c) => verifyPreparedState(c, fn + "x*y", { ...s, x: 1, y: 1 });
test("physical output verification respects final placement and global phase", () => {
  assert.ok(check(circuit) > 0.999999);
  assert.ok(
    check({
      ...circuit,
      registers: [
        ...circuit.registers.slice(0, 2),
        { name: "result", wires: [3] },
      ],
      instructions: [
        ...circuit.instructions,
        gate("swap", 2, 3),
        gate("x", 2),
        gate("z", 2),
        gate("x", 2),
      ],
    }) > 0.999999,
  );
});
test("wrong result, phase, dirty scratch or unsupported operations block acceptance", () => {
  for (const extra of [
    gate("x", 2),
    gate("z", 0),
    gate("t", 2),
    gate("x", 3),
    gate("cx", 1, 1),
    gate("unknown", 2),
  ])
    assert.throws(() =>
      check({ ...circuit, instructions: [...circuit.instructions, extra] }),
    );
  assert.throws(() => check({ ...circuit, registers: [] }));
  assert.throws(() => check({ ...circuit, qubits: 17 }));
});

test("an input swap cannot hide behind uniform state symmetry", () => {
  assert.throws(
    () =>
      check({
        ...circuit,
        instructions: [...circuit.instructions, gate("swap", 0, 1)],
      }),
    /Input mapping/,
  );
});
test("native basis rotations preserve relative phases and reject malformed gates", () => {
  const u = {
    name: "u3",
    wires: [0],
    params: { theta: Math.PI / 2, phi: 0, lbd: Math.PI },
  };
  const inv = { ...u, params: { theta: -Math.PI / 2, phi: -Math.PI, lbd: 0 } };
  const run = (...gates) =>
    check({ ...circuit, instructions: [...circuit.instructions, ...gates] });
  assert.ok(run(u, inv) > 0.999999);
  assert.throws(() => run(u));
  assert.throws(() => run({ ...u, params: { theta: NaN, phi: 1, lbd: 2 } }));
  assert.throws(() => run({ ...u, name: "rz", params: { theta: 1 } }));
  assert.ok(
    run({ ...u, name: "ry", params: { theta: 2 * Math.PI } }) > 0.999999,
  );
});
