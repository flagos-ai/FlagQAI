import test from "node:test";
import assert from "node:assert/strict";
import {
  analyze,
  matches,
  replaceOffsets,
  wordAt,
} from "../src/state/source-tools.ts";
import { cleanInsertion, validModel } from "../src/state/ai-tab.ts";
import { workspaceReducer as reduce } from "../src/state/reducer.ts";
import { restoreWorkspace } from "../src/state/persistence.ts";
import { editFiles } from "../src/state/edit-batch.ts";
test("symbols exclude comments and strings; literal matches do not interpret regex", () => {
  const s = 'def f(x): return x\nf(1) # f\n"f"';
  assert.deepEqual(matches(s, "f", "Definitions", true, true), [4]);
  assert.deepEqual(matches(s, "f", "References", true, true), [
    4,
    s.indexOf("f(1)"),
  ]);
  assert.deepEqual(matches("a+B A+b", "a+b", "Text", true, false), [0, 4]);
  assert.equal(wordAt("foo.x", 5), "x");
  assert.equal(replaceOffsets("a+b a+b", [0, 4], 3, "$1"), "$1 $1");
  assert.equal(analyze("def f(x):\n return x").issues.length, 0);
  assert.deepEqual(
    matches("gate h q {} // h", "h", "References", false, true),
    [5],
  );
});
test("replace unopened files as reversible drafts and reject stale search hits", () => {
  const project = {
    id: "a".repeat(32),
    path: "demo",
    name: "demo",
    root: "/demo",
  };
  const s = {
    ...restoreWorkspace({ getItem: () => null }, "model"),
    project,
    source: "x = 1",
  };
  const file = {
    id: "project:" + project.id + ":a.py",
    path: "a.py",
    workspace_path: "demo/a.py",
    project: { id: project.id, path: "a.py" },
    source: "print(x)",
    revision: "rev",
  };
  const changes = [
    { ...editFiles(s)[0], after: "y = 1" },
    { file, id: file.id, source: file.source, after: "print(y)" },
  ];
  const action = { type: "replace-drafts", changes };
  const changed = reduce(s, action);
  assert.deepEqual(
    editFiles(changed).map((f) => f.source),
    ["y = 1", "print(y)"],
  );
  const restored = reduce(changed, {
    type: "restore-checkpoint",
    id: changed.checkpoints[0].id,
  });
  assert.deepEqual(
    editFiles(restored).map((f) => f.source),
    ["x = 1", "print(x)"],
  );
  const stale = reduce({ ...s, source: "x = 3" }, action);
  assert.equal(stale.source, "x = 3");
  assert.equal(stale.projectTabs?.length ?? 0, 0);
  assert.ok(stale.error);
});
test("Tab does not duplicate prefix or insert excessive responses", () => {
  assert.equal(cleanInsertion("return x *", 10, "return x * x\n"), " x");
  assert.equal(cleanInsertion("abc", 3, "abc"), "");
  assert.equal(cleanInsertion("x", 1, "a".repeat(701)), "");
  assert.equal(validModel('["a","b"]'), true);
  assert.equal(validModel("{}"), false);
});
