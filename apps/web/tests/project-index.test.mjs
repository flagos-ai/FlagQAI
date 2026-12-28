import test from "node:test";
import assert from "node:assert/strict";
import {
  projectIndex,
  relatedCode,
  manifest,
} from "../src/state/project-index.ts";
import { attachmentMessage } from "../src/state/agent-attachments.ts";
const doc = (id, source, projectId = "demo") => ({
  id,
  name: id + ".py",
  source,
  python: true,
  projectId,
});
const files = [
  doc("main", "def start():\n    return bell()"),
  doc(
    "states",
    "import fq\n\ndef create_bell():\n    circuit.h(0)\n    circuit.cx(0,1)\n    return circuit",
  ),
  doc("output", "def histogram(shots):\n    return counts(shots)"),
  doc("unrelated", "class Bell: pass", "second"),
];
test("local retrieval links bilingual concepts to code and reports exact lines", () => {
  const index = projectIndex(files);
  const snippet = index.search("测量后的采样次数")[0].block;
  assert.equal(snippet.doc.id, "output");
  assert.equal(index.search("zqx314159").length, 0);
  const result = relatedCode(
    index,
    "创建纠缠态",
    "demo",
    "main",
    [],
    new Set(),
  );
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].selection, { startLine: 3, endLine: 6 });
  const text = attachmentMessage("test", result);
  assert.ok(text.includes("def create_bell"));
  assert.ok(!text.includes("class Bell"));
  assert.equal(
    relatedCode(index, "创建纠缠态", "demo", "main", [], new Set(["states"]))
      .length,
    0,
  );
});
test("context never crosses projects or exceeds the attachment budget", () => {
  const index = projectIndex([
    ...files,
    doc("a", "bell()"),
    doc("b", "bell()"),
  ]);
  const manual = { id: "manual", source: "x", name: "x", kind: "model" };
  const pick = (n) =>
    relatedCode(
      index,
      "bell",
      "demo",
      "main",
      Array(n).fill(manual),
      new Set(),
    );
  assert.equal(pick(0).length, 2);
  assert.equal(pick(3).length, 1);
  assert.equal(pick(4).length, 0);
  assert.ok(pick(0).every((r) => !["main", "unrelated"].includes(r.id)));
  assert.notEqual(
    manifest({ id: "a", files: [{ kind: "source", revision: "v1" }] }),
    manifest({ id: "a", files: [{ kind: "source", revision: "v2" }] }),
  );
});

import { turnImpact } from "../src/state/project-links.ts";
const library = [
  doc(
    "pkg/solver",
    "def solve_qaoa(theta):\n    return theta\n\nclass Circuit: pass",
  ),
  doc(
    "pkg/main",
    "from .solver import (solve_qaoa as build, Circuit)\n# build(0)\nprint(build(1), Circuit())",
  ),
  doc(
    "tests/test_run",
    "import pkg.solver as solver\nassert solver.solve_qaoa(1)",
  ),
  doc("example", "from elsewhere import solve_qaoa\nsolve_qaoa(0)"),
  doc("outside", "from pkg.solver import solve_qaoa\nsolve_qaoa(0)", "other"),
];
test("project references connect local symbols, module aliases, callers and tests", () => {
  const index = projectIndex(library);
  assert.deepEqual(
    index.graph("demo").links.map((l) => [l.from.name, l.symbol.name, l.line]),
    [
      ["pkg/main.py", "solve_qaoa", 3],
      ["pkg/main.py", "Circuit", 3],
      ["tests/test_run.py", "solve_qaoa", 2],
    ],
  );
  const results = relatedCode(
    index,
    "优化 solve_qaoa",
    "demo",
    "scratch",
    [],
    new Set(),
  );
  assert.deepEqual(
    results.map((r) => r.id),
    ["pkg/solver", "pkg/main"],
  );
  assert.deepEqual(
    results[0].references.map((r) => r.role),
    ["Definition", "Caller", "Test"],
  );
  const message = attachmentMessage("optimize", results, true);
  assert.match(message, /tests\/test_run.py/);
  assert.doesNotMatch(message, /assert solver|outside|example.py/);
  const without = relatedCode(
    index,
    "solve_qaoa",
    "demo",
    "scratch",
    [],
    new Set(["pkg/main", "tests/test_run"]),
  );
  assert.doesNotMatch(
    attachmentMessage("solve", without, true),
    /test_run|pkg\/main/,
  );
});
test("turn impact checks old definitions, callers changed in the same turn and unchanged tests", () => {
  const docs = library.slice(0, 4);
  const change = {
    path: "pkg/solver.py",
    before: docs[0].source,
    after:
      "def solve_qaoa(theta, depth):\n    return theta\n\nclass Circuit: pass",
    ranges: [[0, 1, 0, 1]],
  };
  const result = turnImpact(docs, [
    change,
    {
      path: "pkg/main.py",
      before: docs[1].source,
      after: "",
      ranges: [[0, 3, 0, 1]],
    },
  ]);
  assert.deepEqual(
    result.map((r) => [r.path, r.test, r.status]),
    [
      ["tests/test_run.py", true, "Signature changed"],
      ["pkg/main.py", false, "Changed in turn"],
    ],
  );
  assert.ok(
    turnImpact(docs, [
      { ...change, after: null, ranges: [[0, 4, 0, 1]] },
    ]).every((r) => r.status === "Definition removed"),
  );
});
import { splitWorkspaceContext } from "../src/state/agent-view.ts";
test("active imports disambiguate same-named definitions without changing visible chat", () => {
  const index = projectIndex([
    doc("other", "def solve_qaoa(n): return n"),
    ...library,
  ]);
  for (const query of ["调用 solve_qaoa", "修改 build"]) {
    const picked = relatedCode(index, query, "demo", "pkg/main", [], new Set());
    assert.equal(picked[0].id, "pkg/solver");
    const text = attachmentMessage(query, picked, true);
    assert.equal(splitWorkspaceContext(text).text, query);
    assert.doesNotMatch(text, /other.py/);
  }
});

test("related context can follow a selected call when the request names no symbol", () => {
  const index = projectIndex(library);
  const selection = { id: "selection", source: "build(1)", selection: { startLine: 3, endLine: 3 } };
  const pick = (editor, skip = []) => relatedCode(index, "fix this", "demo", "pkg/main",
    [selection], new Set(skip), editor);
  assert.equal(pick(selection)[0].id, "pkg/solver");
  assert.equal(pick({ diagnostics: [{ line: 3 }] })[0].id, "pkg/solver");
  assert.equal(pick(selection, ["pkg/solver"]).length, 0);
  assert.equal(pick(undefined).length, 0);
});
