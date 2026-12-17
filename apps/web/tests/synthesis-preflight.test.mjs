import assert from "node:assert/strict";
import test from "node:test";
import { preflight, compilerIssue } from "../src/state/synthesis-preflight.ts";
const settings = { input: "polynomial", width: 16, x: 1, y: 2, size: 4 };
const entry = "def main(x: int, y: int) -> int:\n    ";
test("UInt inputs and outputs use tight bounds and local widths stay separate", () => {
  const body = entry + "square = x * x\n    return square + y";
  const a = preflight(body, settings);
  assert.deepEqual(
    a.registers.map((r) => [r.name, r.width, r.range.hi]),
    [
      ["x", 1, 1n],
      ["y", 2, 3n],
      ["square", 1, 1n],
      ["return", 3, 4n],
    ],
  );
  assert.equal(a.minimum, 6);
  assert.equal(a.temporary, 1);
  assert.equal(preflight(body, { ...settings, width: 5 }).issues[0].line, 3);
  assert.equal(preflight(body, { ...settings, width: 6 }).issues.length, 0);
});
test("constant bounds, powers, caps and exact operator positions", () => {
  const calc = (expr) => preflight(entry + "return " + expr, settings);
  assert.deepEqual(calc("(x + 2) ** 3").registers.at(-1).range, {
    lo: 8n,
    hi: 27n,
  });
  for (const [expr, token] of [
    ["x - y", "-"],
    ["x / y", "/"],
    ["x ** 9", "9"],
    ["z + y", "z"],
  ]) {
    const d = calc(expr).issues[0];
    assert.equal(
      (entry + "return " + expr).slice(d.start, d.start + d.length),
      token,
    );
  }
  assert.match(calc("((y ** 8) ** 8) ** 8").issues[0].message, /256/);
  assert.equal(calc("helper(x)").temporary, undefined);
  assert.equal(calc("x % 4").issues.length, 0);
  assert.equal(preflight("def main(:", settings).issues.length, 0);
});
test("QFT and GHZ use literal or configured register sizes", () => {
  for (const call of ["allocate(SIZE, x)", "prepare_ghz_state(4, x)"]) {
    const a = preflight(
      "@qfunc\ndef main(x: Output[QNum]) -> None:\n    " + call,
      { ...settings, input: "qft", width: 3 },
    );
    assert.equal(a.minimum, 4);
    assert.equal(a.issues[0].line, 3);
  }
});
test("SDK byte offsets resolve to editor offsets and skip wrapper lines", () => {
  const body = entry + "值 = helper(x)";
  const d = compilerIssue(body, 4, "main.py:6:11: unknown helper");
  assert.equal(body.slice(d.start, d.start + d.length), "helper");
  assert.equal(compilerIssue(body, 4, "main.py:3:1: wrapper"), undefined);
});
