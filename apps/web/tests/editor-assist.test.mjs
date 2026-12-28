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

test("complete only visible Python bindings outside strings and comments", () => {
  const names = (source) => suggestions(source, "python")?.items.map((item) => item.name);
  const code = "import math as maths\ndef sample(shots):\n    local_result = shots\n";
  assert.deepEqual(names(code + "    sho"), ["shots"]);
  assert.deepEqual(names(code + "    loc"), ["local_result"]);
  assert.deepEqual(names(code + "sam"), ["sample"]);
  assert.deepEqual(names(code + "ma"), ["maths"]);
  for (const suffix of ["sho", "loc", "# sam", "'sam", '"""doc\nfq.', "obj.sam"])
    assert.equal(names(code + suffix), undefined);
  assert.ok(suggestions(code + "s", "python", true).items.some((item) => item.name === "sample"));
});

test("suggest declared OpenQASM operands without reading comments", () => {
  const code = "qubit[2] data; // qreg bogus[1];\nbit[2] result;\n";
  assert.equal(suggestions(code + "h da", "qasm").items[0].name, "data");
  assert.equal(suggestions(code + "measure data -> re", "qasm").items[0].name, "result");
  for (const suffix of ["h bo", "// da", "/* da", 'include "da'])
    assert.equal(suggestions(code + suffix, "qasm"), undefined);
});

test("an exact binding does not steal Enter from an ordinary newline", () => {
  const code = "shots = 100\nshots_total = 200\nshots";
  assert.equal(suggestions(code, "python"), undefined);
  assert.equal(suggestions(code, "python", true).items[0].name, "shots_total");
});
