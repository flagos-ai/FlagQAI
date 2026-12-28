import test from "node:test";
import assert from "node:assert/strict";
import { projectTarget, pathIssue } from "../src/state/project-picker.ts";

test("folder targets stay relative to the workspace and support absolute paths", () => {
  const pick = (input) => projectTarget("/work", "examples", input);
  assert.equal(pick(""), "examples");
  assert.equal(pick("Bell pair/"), "examples/Bell pair");
  assert.equal(pick("/work/projects/量子"), "projects/量子");
  assert.equal(pick("/work/"), ".");
  assert.equal(pathIssue(pick("/work-copy/other")), "outside");
  assert.equal(pathIssue(pick("/work/../hidden")), "invalid");
});
test("invalid file names and reserved directories are caught before submission", () => {
  for (const value of [
    "../test.py",
    "test//x.py",
    ".env",
    "src/node_modules/y",
    "dist/x",
    "a:b",
    "x\\y",
  ])
    assert.equal(pathIssue(value), "invalid");
  assert.equal(pathIssue("a".repeat(241)), "length");
  assert.equal(pathIssue("notes.txt", true), "extension");
  assert.equal(pathIssue("src/main.py", true), undefined);
  assert.equal(pathIssue("实验/main.qasm", true), undefined);
});
