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
  assert.equal(s.editorLink.base, "base");
  assert.deepEqual(s.editorLink.incoming, { source: "partial", revision: "partial" });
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

test("switching local projects restores unsaved files and review settings, ignoring stale refreshes", () => {
  const second = { ...project, id: "b".repeat(32), path: "two", root: "/workspace/two" };
  let state = open(initial(), "main.py", "disk");
  state = reduce(state, { type: "edit", source: "first draft" });
  state = { ...state, agentOpen: true, page: "jobs", shots: 128, seed: 7, jobName: "check",
    selectedJobId: "one", runHost: "jobs", pendingCircuitId: "old" };
  state = reduce(state, { type: "project-select", project: second });
  assert.equal(state.page, "model");
  assert.equal(state.runHost, undefined);
  assert.equal(state.pendingCircuitId, undefined);
  assert.equal(state.selectedJobId, null);
  assert.equal(state.activeProjectTab, undefined);
  assert.equal(state.editorLink, undefined);
  assert.equal(state.shots, 2048);
  state = reduce(state, { type: "agent", open: false });
  state = reduce(state, { type: "edit", source: "second draft" });
  state = reduce(state, { type: "project-select", project, refresh: true });
  assert.equal(state.project.id, second.id);
  assert.equal(state.source, "second draft");
  state = reduce(state, { type: "project-select", project });
  assert.equal(state.source, "first draft");
  assert.deepEqual(state.undo, ["disk"]);
  assert.equal(state.agentOpen, true);
  assert.equal(state.selectedJobId, "one");
  assert.deepEqual([state.shots, state.seed, state.jobName], [128, 7, "check"]);
  assert.equal(state.activeProjectTab, file("main.py").id);
  assert.equal(state.execution, null);
  state = reduce(state, { type: "project-select", project: second });
  assert.equal(state.source, "second draft");
  assert.equal(state.agentOpen, false);
});

test("identical OpenQASM in different projects keeps independent circuits and job ownership", async () => {
  const { circuitProject, jobProject } = await import("../src/state/project-session.ts");
  const second = { ...project, id: "other", path: "other" };
  const program = { id: "first", source: "same", name: "main", compiled: { instructions: [] } };
  let state = reduce({ ...initial(), project }, { type: "compiled", program });
  state = reduce(state, { type: "project-select", project: second });
  state = reduce(state, { type: "compiled", program: { ...program, id: "second" } });
  assert.deepEqual(state.programs.map(p => circuitProject(state, p)), [second.id, project.id]);
  const job = { id: "job", request: { source: "same" } };
  state = reduce(state, { type: "submitted", job, program: state.programs[1] });
  assert.equal(jobProject(state, job), project.id);
  state = reduce(state, { type: "python-run", id: "python", projectId: second.id });
  assert.equal(circuitProject(state, { origin: { run_id: "python" } }), second.id);
  assert.equal(jobProject(state, { id: "unknown", request: job.request }), undefined);
});

test("legacy tabs from another folder migrate with unsaved text and export as detached drafts", async () => {
  const { backupDrafts } = await import("../src/state/backup-import.ts");
  const first = open(initial(), "main.py", "first");
  const second = { ...project, id: "other", path: "other" };
  const tab = first.projectTabs[0];
  const other = { ...tab, project: second, id: "other:main", source: "pending second",
    editorLink: { ...tab.editorLink, project: { id: second.id, path: tab.path } } };
  const legacy = JSON.stringify({ ...first, projectTabs: [tab, other] });
  const state = restoreWorkspace({
    getItem: key => key === "fq-react-workspace-v1" ? legacy : null,
  }, "model");
  assert.equal(state.projectTabs.length, 1);
  const storage = new Map();
  persistWorkspace({ setItem: (key, value) => storage.set(key, value) }, state);
  const drafts = backupDrafts(storage.get("fq-react-workspace-v1"));
  assert.ok(drafts.some(d => d.source === "pending second" && !d.editorLink));
  const restored = restoreWorkspace({ getItem: key => storage.get(key) }, "model");
  const next = reduce(restored, { type: "project-select", project: second });
  assert.equal(next.source, "pending second");
  assert.equal(next.editorLink.project.id, "other");
});

test("editor groups follow focus without swapping sides and stay local to each project", () => {
  let s = open(open(initial(), "left.py", "a"), "right.py", "b");
  const left = file("left.py").id, right = file("right.py").id;
  s = reduce(s, {type:"project-layout",layout:{pins:[left],split:{id:left,left:true,ratio:.4}}});
  s = reduce(s, {type:"project-tab",id:left});
  assert.deepEqual(s.editorLayout.split,{id:right,left:false,ratio:.4});
  assert.deepEqual(s.editorLayout.recent,["left.py","right.py"]);
  s = reduce(s, {type:"edit",source:"new left"});
  s = reduce(s, {type:"project-select",project:{...project,id:"b".repeat(32),path:"other"}});
  assert.equal(s.editorLayout?.split,undefined);
  const storage = new Map();
  persistWorkspace({setItem:(k,v) => storage.set(k,v)},s);
  s = restoreWorkspace({getItem:k => storage.get(k)},"model");
  s = reduce(s,{type:"project-select",project});
  assert.deepEqual(s.editorLayout.split,{id:right,left:false,ratio:.4});
  assert.deepEqual(s.editorLayout.pins,[left]);
  assert.equal(s.source,"new left");
  s = reduce(s,{type:"project-close-tab",id:right});
  assert.equal(s.editorLayout.split,undefined);
  assert.equal(s.editorLayout.closed[0].path,"right.py");
  assert.equal(s.source,"new left");
});

test("groups keep siblings, close locally and merge when one side empties", () => {
  let s = initial();
  const [a,b,c,d] = ["a.py","b.py","c.py","d.py"].map(p => file(p).id);
  for (const path of ["a.py","b.py","c.py","d.py"]) s = open(s,path,path);
  s = reduce(s,{type:"project-layout",layout:{split:{id:b,left:true,ratio:.5,members:[a,b]}}});
  s = reduce(s,{type:"project-tab",id:a});
  assert.equal(s.editorLayout.split.id,d);
  assert.deepEqual(s.editorLayout.split.members,[c,d]);
  s = reduce(s,{type:"project-close-tab",id:d});
  assert.equal(s.editorLayout.split.id,c);
  assert.equal(s.activeProjectTab,a);
  s = reduce(s,{type:"project-close-tab",id:a});
  assert.equal(s.activeProjectTab,b);
  assert.equal(s.editorLayout.split.id,c);
  s = reduce(s,{type:"project-close-tab",id:c});
  assert.equal(s.editorLayout.split,undefined);
  assert.equal(s.activeProjectTab,b);
});

test("inactive drafts clear conflicts on disk rollback and preserve consecutive changes", () => {
  let s = open(initial(), "a.py", "old");
  s = reduce(s, {type:"edit", source:"draft"});
  s = open(s, "b.py", "base");
  const update = (path, source) => {
    s = reduce(s, {type:"project-file-update", file:file(path, source)});
  };
  update("a.py", "external");
  assert.equal(s.projectTabs[0].editorLink.incoming.source, "external");
  update("a.py", "old");
  assert.equal(s.projectTabs[0].editorLink.incoming, undefined);
  assert.equal(s.projectTabs[0].source, "draft");
  update("a.py", "external");
  s = reduce(s, {type:"project-tab", id:file("a.py").id});
  update("b.py", "first");
  update("b.py", "second");
  assert.equal(s.projectTabs[1].editorLink.change.before, "base");
  assert.equal(s.projectTabs[1].source, "second");
});
