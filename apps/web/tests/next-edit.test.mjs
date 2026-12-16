import test from "node:test";
import assert from "node:assert/strict";
import { nextWord } from "../src/state/ai-tab.ts";
import { nextEdits, completionContext } from "../src/state/next-edit.ts";
import { projectIndex } from "../src/state/project-index.ts";
import { suggestions } from "../src/state/editor-assist.ts";
const doc = (name, source, projectId = "demo") => ({
  name,
  source,
  id: name,
  projectId,
  python: true,
});
const tab = {
  id: "gates.py",
  path: "gates.py",
  editorLink: { base: "def bell(x): return x" },
};
test("Next edit only locates newly incompatible calls in the same project", () => {
  const caller = doc(
    "main.py",
    "from gates import bell as pair\npair(0)\npair(0,1)\npair(*args)\n# pair(0)\nprint('pair(0)')",
  );
  const module = doc("other.py", "import gates as g\ng.bell(x=2)");
  const lib = doc("gates.py", "def bell(x,y): return x+y\nbell(1)");
  const result = nextEdits(
    [
      lib,
      caller,
      module,
      doc("else.py", "from gates import bell\nbell(1)", "another"),
      doc("unrelated.py", "bell(1)"),
    ],
    [tab],
    "demo",
  );
  assert.deepEqual(
    result.map((r) => r.doc.source.slice(r.start, r.start + r.length)),
    ["1", "0", "x=2"],
  );
  assert.deepEqual(
    nextEdits(
      [doc("gates.py", "def bell(x,y=0): return x+y"), caller],
      [tab],
      "demo",
    ),
    [],
  );
  assert.equal(
    nextEdits(
      [doc("gates.py", "def bell(wire): return wire"), module],
      [tab],
      "demo",
    ).length,
    1,
  );
});
test("Project snippets exclude active file, scratch buffers and other projects", () => {
  const index = projectIndex([
    doc("active.py", "bell"),
    doc("helper.py", "def bell(): return 42"),
    doc("secrets.py", "bell", "wrong"),
    doc("scratch", "bell", ""),
  ]);
  assert.deepEqual(completionContext(index, "active.py", "demo", "bell("), [
    { path: "helper.py", code: "def bell(): return 42" },
  ]);
  assert.deepEqual(completionContext(index, "scratch", "demo", "bell("), []);
});
test("Accept a word includes leading whitespace and retains punctuation", () => {
  assert.equal(nextWord("  calculate(42)"), "  calculate");
  assert.equal(nextWord("\n    return x"), "\n    return");
  assert.equal(nextWord("(theta)"), "(");
});
test("Quantum suggestions use the correct receiver", () => {
  assert.equal(
    suggestions("import flagquantum.algorithms as alg\nalg.qa", "python")
      .items[0].name,
    "qaoa_circuit",
  );
  assert.equal(
    suggestions("import flagquantum as f\nq = f.Circuit(3)\nq.rz", "python")
      .items[0].text,
    "rz(0, theta=0.5)",
  );
  assert.equal(suggestions("other.rz", "python"), undefined);
});

test("Quantum suggestions respect direct Python imports", () => {
  assert.equal(
    suggestions(
      "from flagquantum import Circuit as QC\nq = QC(2)\nq.cx",
      "python",
    ).items[0].name,
    "cx",
  );
  for (const source of [
    "import flagquantum.algorithms\nflagquantum.algorithms.qa",
    "from flagquantum import algorithms\nalgorithms.qa",
  ])
    assert.equal(suggestions(source, "python").items[0].name, "qaoa_circuit");
});
test("predict only unambiguous keyword edits, preserve nested expressions", () => {
  const predict = (params, code) =>
    nextEdits(
      [
        doc("gates.py", "def bell(" + params + "): pass"),
        doc("m.py", "from gates import bell\n" + code),
      ],
      [tab],
      "demo",
    )[0]?.replacement;
  assert.equal(predict("value", "bell(x = fn(x=1))"), "value = fn(x=1)");
  assert.equal(predict("x, shots", "shots = 8\nbell(2)"), "2, shots=shots");
  assert.equal(predict("x, shots", "bell(2)\nshots = 8"), undefined);
  assert.equal(predict("shots,x", "shots=2\nbell(1)"), undefined);
  assert.equal(predict("", "bell(1)"), undefined);
});
