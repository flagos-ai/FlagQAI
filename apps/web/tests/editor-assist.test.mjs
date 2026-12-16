import test from "node:test";
import assert from "node:assert/strict";
import { suggestions } from "../src/state/editor-assist.ts";
test("FlagQuantum completions respect aliases, receiver and context", () => {
  const before = "import flagquantum as quantum\nq = quantum.Circuit(2)\n";
  const match = suggestions(before + "quantum.ru", "python");
  assert.equal(match.items[0].text, "run(circuit, outputs=quantum.counts())");
  assert.equal(match.start, before.length + 8);
  assert.equal(
    suggestions(before + "q.cx", "python").items[0].text,
    "cx(0, 1)",
  );
  for (const suffix of ["# q.", '"q.', "other."])
    assert.equal(suggestions(before + suffix, "python"), undefined);
  assert.equal(suggestions("fq.", "qasm"), undefined);
});
