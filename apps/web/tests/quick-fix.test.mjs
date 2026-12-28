import test from "node:test";
import assert from "node:assert/strict";
import { applyFix, quickFix } from "../src/state/quick-fix.ts";

test("local punctuation edits respect trailing comments and skip ambiguous syntax", () => {
  const source = "if True  # branch\n    pass";
  const issue = { start: 7, column: 8, message: "expected ':'" };
  assert.equal(applyFix(source, quickFix(source, issue, true)), "if True:  # branch\n    pass");
  assert.equal(quickFix("if True print(1)", issue, true), undefined);
  assert.equal(quickFix("if True:", issue, true), undefined);
  const qasm = "h q[0] // note";
  const semicolon = { start: 5, message: "Missing semicolon at the end of this statement." };
  assert.equal(applyFix(qasm, quickFix(qasm, semicolon, false)), "h q[0]; // note");
});

test("apply non-overlapping Ruff edits in original UTF-16 coordinates or leave the draft intact", () => {
  const source = "🌙abc";
  const first = { start: 2, end: 3, text: "" };
  const second = { start: 4, end: 5, text: "!" };
  assert.equal(applyFix(source, { edits: [first, second] }), "🌙b!");
  for (const invalid of [{ ...first, end: 5 }, { ...first, start: -1 }, { ...first, end: 9 }])
    assert.equal(applyFix(source, { edits: [invalid, second] }), source);
});
