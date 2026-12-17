import test from "node:test";
import assert from "node:assert/strict";
import { workspaceReducer as reduce } from "../src/state/reducer.ts";
import {
  restoreWorkspace,
  persistWorkspace,
} from "../src/state/persistence.ts";
const project = {
  id: "a".repeat(32),
  name: "bell",
  root: "/workspace/bell",
  path: "bell",
  files: [],
};
const file = (path, source, revision = source) => ({
  id: "project:" + project.id + ":" + path,
  path,
  source,
  revision,
  workspace_path: "bell/" + path,
  project: { id: project.id, path },
});
const open = (state, path, source, revision) =>
  reduce(state, {
    type: "project-open-file",
    project,
    file: file(path, source, revision),
  });
const initial = () => restoreWorkspace({ getItem: () => null }, "model");
test("project tabs preserve independent drafts, undo, selected run and scratch across refresh", () => {
  const scratch = initial();
  let state = open(scratch, "main.py", "main");
  state = reduce(state, { type: "language", language: "python" });
  assert.equal(state.activeProjectTab, file("main.py").id);
  state = reduce(state, { type: "edit", source: "unsaved main" });
  state = reduce(state, { type: "python-run", id: "main-run" });
  state = open(state, "helper.py", "helper");
  state = reduce(state, { type: "edit", source: "unsaved helper" });
  state = reduce(state, { type: "project-tab", id: file("main.py").id });
  assert.equal(state.source, "unsaved main");
  assert.equal(state.pythonRunId, "main-run");
  assert.deepEqual(state.undo, ["main"]);
  const storage = new Map();
  persistWorkspace({ setItem: (key, value) => storage.set(key, value) }, state);
  state = restoreWorkspace({ getItem: (key) => storage.get(key) }, "model");
  assert.equal(state.editorLink.project.path, "main.py");
  state = reduce(state, { type: "project-tab", id: file("helper.py").id });
  assert.equal(state.source, "unsaved helper");
  state = reduce(state, { type: "project-tab" });
  assert.equal(state.source, scratch.source);
});
test("inactive Agent edits protect dirty drafts; late polls cannot undo a local save", () => {
  let state = open(initial(), "main.py", "old");
  state = reduce(state, { type: "edit", source: "my draft" });
  state = open(state, "helper.py", "helper");
  state = reduce(state, {
    type: "project-file-update",
    file: file("main.py", "Agent version", "r2"),
  });
  assert.equal(state.source, "helper");
  state = reduce(state, { type: "project-tab", id: file("main.py").id });
  assert.equal(state.source, "my draft");
  assert.equal(state.editorLink.incoming.source, "Agent version");
  state = reduce(state, {
    type: "resolve-file",
    id: state.editorLink.id,
    revision: "r2",
    expectedSource: "my draft",
    source: "my draft",
  });
  state = reduce(state, {
    type: "project-file-saved",
    file: file("main.py", "my draft", "r3"),
    source: "my draft",
  });
  assert.equal(state.editorLink.base, "my draft");
  state = reduce(state, {
    type: "file-changed",
    id: state.editorLink.id,
    source: "stale poll",
    revision: "r2",
    time: 1,
  });
  assert.equal(state.source, "my draft");
});
test("closing a dirty tab retains the draft and saving it late does not replace another tab", () => {
  let state = open(initial(), "main.py", "old");
  state = reduce(state, { type: "edit", source: "new draft" });
  state = reduce(state, { type: "project-close-tab", id: file("main.py").id });
  state = open(state, "helper.py", "helper");
  state = reduce(state, {
    type: "project-file-saved",
    file: file("main.py", "old", "r2"),
    source: "old",
  });
  assert.equal(state.source, "helper");
  state = open(state, "main.py", "old", "r2");
  assert.equal(state.source, "new draft");
});
test("closed drafts restore from browser state with incoming changes and other drafts intact", () => {
  let state = open(initial(), "main.py", "old");
  state = reduce(state, { type: "edit", source: "my main draft" });
  state = open(state, "helper.py", "helper");
  state = reduce(state, { type: "edit", source: "my helper draft" });
  state = reduce(state, { type: "project-close-tab", id: file("main.py").id });
  state = reduce(state, {
    type: "project-file-update",
    file: file("main.py", "Agent update", "r2"),
  });
  const storage = new Map();
  persistWorkspace({ setItem: (key, value) => storage.set(key, value) }, state);
  state = restoreWorkspace({ getItem: (key) => storage.get(key) }, "model");
  assert.equal(
    state.projectTabs.find((tab) => tab.path === "main.py").closed,
    true,
  );
  state = reduce(state, { type: "project-tab", id: file("main.py").id });
  assert.equal(state.source, "my main draft");
  assert.equal(state.editorLink.incoming.source, "Agent update");
  assert.equal(
    state.projectTabs.find((tab) => tab.path === "main.py").closed,
    false,
  );
  state = reduce(state, { type: "project-tab", id: file("helper.py").id });
  assert.equal(state.source, "my helper draft");
});
test("disk decisions update multiple open files while preserving dirty drafts and suppressing late polls", () => {
  let s = open(initial(), "a.py", "base");
  s = reduce(s, { type: "edit", source: "my draft" });
  s = open(s, "b.py", "old");
  s = reduce(s, {
    type: "project-file-update",
    file: file("a.py", "incoming"),
  });
  s = reduce(s, {
    type: "file-changed",
    id: file("b.py").id,
    time: 5,
    revision: "b2",
    source: "new",
  });
  s = reduce(s, {
    type: "disk-reviewed",
    time: 20,
    files: [
      { ...file("b.py", "old"), expected: "b2" },
      { ...file("a.py", "partial"), expected: "incoming" },
    ],
  });
  assert.equal(s.source, "old");
  assert.equal(s.editorLink.change, undefined);
  s = reduce(s, {
    type: "file-changed",
    id: file("b.py").id,
    time: 9,
    revision: "b2",
    source: "new",
  });
  assert.equal(s.source, "old");
  s = reduce(s, { type: "project-tab", id: file("a.py").id });
  assert.equal(s.source, "my draft");
  assert.equal(s.editorLink.base, "partial");
  assert.equal(s.editorLink.incoming, undefined);
});
test("reordering open tabs preserves active draft and order across reload", () => {
  let state = open(open(initial(), "first.py", "one"), "second.py", "two");
  state = reduce(state, { type: "edit", source: "pending" });
  state = reduce(state, {
    type: "project-reorder",
    id: file("first.py").id,
    target: file("second.py").id,
  });
  const map = new Map();
  persistWorkspace({ setItem: (k, v) => map.set(k, v) }, state);
  const reloaded = restoreWorkspace({ getItem: (k) => map.get(k) }, "model");
  assert.deepEqual(
    reloaded.projectTabs.map((t) => t.path),
    ["second.py", "first.py"],
  );
  assert.equal(reloaded.source, "pending");
  assert.equal(reloaded.activeProjectTab, file("second.py").id);
});
test("mixed preview tabs never replace retained or edited drafts", () => {
  const example = (name) => ({
    type: "model",
    tab: "preview",
    model: { name, source: "pass", language: "python" },
  });
  const disk = (path) => ({
    type: "project-open-file",
    project,
    file: file(path, "main"),
    preview: true,
  });
  let s = reduce(initial(), example("one.py"));
  const id = s.activeLibraryTab;
  s = reduce(s, { type: "edit", source: "unsaved" });
  s = reduce(s, { type: "project-close-tab", id });
  s = reduce(s, example("one.py"));
  assert.equal(s.source, "unsaved");
  assert.equal(s.previewTab, undefined);
  s = reduce(s, disk("two.py"));
  const main = s.activeProjectTab;
  s = reduce(s, { type: "project-pin", id: main });
  s = reduce(s, example("three.py"));
  s = reduce(s, disk("four.py"));
  assert.deepEqual(
    s.libraryTabs.map((t) => t.path),
    ["one.py"],
  );
  s = reduce(s, { type: "project-tab", id });
  assert.equal(s.source, "unsaved");
  assert.equal(s.editorLink, undefined);
  s = reduce(s, { type: "project-tab", id: main });
  assert.equal(s.editorLink.id, main);
});
test("scratch remains editable across library tab changes without a project", () => {
  let s = reduce(initial(), {
    type: "model",
    tab: "pinned",
    model: { name: "one.py", source: "pass", language: "python" },
  });
  const id = s.activeLibraryTab;
  s = reduce(s, { type: "project-tab" });
  s = reduce(s, { type: "edit", source: "second draft" });
  s = reduce(s, { type: "project-tab", id });
  s = reduce(s, { type: "project-tab" });
  assert.equal(s.source, "second draft");
});
