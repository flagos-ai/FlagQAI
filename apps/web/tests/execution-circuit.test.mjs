import test from "node:test";
import assert from "node:assert/strict";
import { workspaceReducer } from "../src/state/reducer.ts";
import { linkedCircuit, jobCircuit } from "../src/state/circuit-context.ts";
import { workspaceBackup, restoreWorkspace } from "../src/state/persistence.ts";
import { executionSourceBlockedReason } from "../src/state/execution-source.ts";

function fixture() {
  const state = restoreWorkspace(
    { getItem: () => null, setItem: () => {} },
    "execution",
  );
  return {
    ...state,
    jobName: "Keep job name",
    shots: 1024,
    programs: [
      {
        id: "baseline",
        name: "QAOA baseline",
        source: "OPENQASM 2.0;",
        compiled: { qubits: 4, instructions: [] },
        created: 1,
      },
      {
        id: "candidate",
        name: "QAOA candidate",
        source: "OPENQASM 3.0;",
        compiled: { qubits: 4, instructions: [] },
        created: 2,
      },
    ],
  };
}
test("choosing an execution circuit preserves draft, undo, archived records and run settings", () => {
  const state = fixture();
  const next = workspaceReducer(state, {
    type: "execution-circuit",
    id: "candidate",
  });
  assert.equal(next.execution, state.programs[1]);
  for (const key of [
    "source",
    "name",
    "language",
    "undo",
    "editorLink",
    "programs",
    "shots",
    "seed",
    "jobName",
    "page",
  ])
    assert.deepEqual(next[key], state[key]);
  assert.equal(executionSourceBlockedReason(next), "");
  const draft = workspaceReducer(next, { type: "execution-circuit", id: null });
  assert.equal(draft.execution, null);
  assert.equal(draft.source, state.source);
  assert.match(executionSourceBlockedReason(draft), /Run Python in Editor/);
});
test("missing circuit IDs and selection during submission cannot change execution source", () => {
  const state = fixture();
  assert.equal(
    workspaceReducer(state, { type: "execution-circuit", id: "missing" }),
    state,
  );
  const busy = { ...state, busy: true, execution: state.programs[0] };
  assert.equal(
    workspaceReducer(busy, { type: "execution-circuit", id: "candidate" }),
    busy,
  );
  assert.equal(
    workspaceReducer(busy, { type: "execution-circuit", id: null }),
    busy,
  );
  assert.equal(
    executionSourceBlockedReason({ execution: null, language: "qasm" }),
    "",
  );
});

test("pending execution never defaults to draft and a restored rerun preserves edits", () => {
  const job = {
    id: "job1",
    name: "original",
    status: "completed",
    result: { qubits: 2 },
    request: { source: "x q[0];", seed: 0, shots: 128 },
  };
  const state = {
    ...fixture(),
    jobs: [job],
    pendingCircuitId: "job-circuit:job1",
  };
  assert.match(executionSourceBlockedReason(state), /previous circuit/);
  const restore = workspaceReducer(state, {
    type: "prepare-rerun",
    id: "job1",
    created: 1,
    restore: true,
  });
  assert.equal(restore.execution.source, job.request.source);
  assert.equal(restore.shots, 1024);
  assert.equal(restore.pendingCircuitId, undefined);
  assert.equal(executionSourceBlockedReason(restore), "");
  const next = workspaceReducer(state, {
    type: "prepare-rerun",
    id: "job1",
    created: 1,
  });
  assert.equal(next.shots, 128);
  assert.equal(next.seed, 0);
  assert.equal(next.source, state.source);
  assert.equal(
    workspaceReducer(state, { type: "execution-circuit", id: null })
      .pendingCircuitId,
    undefined,
  );
});

test("a restored synthesis output replaces a prior selection without changing the editor or starting a job", () => {
  const state = { ...fixture(), page: "synthesis", pendingCircuitId: "old" };
  const program = { ...state.programs[1], id: "restored" };
  const action = { type: "prepare-circuit-run", program };
  const next = workspaceReducer(state, action);
  assert.equal(next.page, "synthesis");
  assert.equal(next.runHost, "synthesis");
  assert.equal(next.execution, program);
  assert.equal(next.pendingCircuitId, undefined);
  for (const key of ["source", "language", "undo", "programs", "jobs", "shots", "seed"])
    assert.equal(next[key], state[key]);
  const busy = { ...state, busy: true };
  assert.equal(workspaceReducer(busy, action), busy);
});

test("closing a docked run keeps the host page, and switching programs clears its source", () => {
  for (const page of ["program", "synthesis"]) {
    const state = { ...fixture(), page, selectedProgramId: "baseline" };
    const opened = workspaceReducer(state, {
      type: "prepare-circuit-run", program: state.programs[0],
    });
    assert.equal(opened.runHost, page);
    assert.equal(opened.page, page);
    const closed = workspaceReducer(opened, { type: "close-run" });
    assert.equal(closed.page, page);
    assert.equal(closed.execution, null);
    assert.equal(closed.runHost, undefined);
    const switched = workspaceReducer(opened, page === "program"
      ? { type: "program", id: "candidate" }
      : { type: "navigate", page: "model" });
    assert.equal(switched.runHost, undefined);
    assert.equal(switched.execution, null);
  }
});

test("changing job source clears rerun and comparison context without touching the draft", () => {
  const state = {
    ...fixture(), page: "jobs", runHost: "jobs",
    execution: fixture().programs[0], selectedResearchRunId: "run",
    comparison: { left: "a", right: "b" },
  };
  const history = workspaceReducer(state, {type: "job-source", source:"hardware"});
  assert.equal(history.jobSource,"hardware");
  assert.equal(history.execution,null);
  assert.equal(history.runHost,undefined);
  assert.equal(history.selectedResearchRunId,undefined);
  assert.equal(history.comparison,undefined);
  assert.equal(history.source,state.source);
  const result = workspaceReducer(history,{type:"job",id:"circuit-1"});
  assert.equal(result.jobSource,"circuits");
});

test("opening a restored synthesis output selects that exact circuit and closes stale setup", () => {
  const state = { ...fixture(), page: "synthesis", runHost: "synthesis" };
  const program = { ...state.programs[1], id: "restored" };
  const next = workspaceReducer({ ...state, execution: state.programs[0] }, {
    type: "open-circuit", program,
  });
  assert.equal(next.page, "program");
  assert.equal(next.selectedProgramId, program.id);
  assert.equal(next.programs[0], program);
  assert.equal(next.source, state.source);
  assert.equal(next.undo, state.undo);
  assert.equal(next.execution, null);
  assert.equal(next.runHost, undefined);
});

test("submit, refresh and rerun retain Python lineage even for identical QASM", () => {
  const state = fixture();
  const original = {
    ...state.programs[0], origin: { language: "python", source: "original()" },
  };
  const other = {
    ...original, id: "other", origin: { language: "python", source: "other()" },
  };
  const job = {
    id: "first", name: "validation", status: "completed",
    request: { source: original.source, shots: 128, seed: 5 },
    result: original.compiled,
  };
  const submitted = workspaceReducer({
    ...state, programs: [other, original], jobSource: "python",
  }, { type: "submitted", job, program: original });
  assert.equal(submitted.page, "jobs");
  assert.equal(submitted.jobSource, "circuits");
  assert.equal(submitted.selectedJobId, job.id);
  const backup = workspaceBackup(submitted);
  const restored = restoreWorkspace({
    getItem: (key) => key === "fq-react-workspace-v1" ? backup : null,
  }, "jobs");
  const refreshed = workspaceReducer(restored, { type: "jobs", jobs: [job] });
  assert.equal(linkedCircuit(refreshed, job).id, original.id);
  const review = workspaceReducer(refreshed, {
    type: "prepare-rerun", id: job.id, created: 2,
  });
  assert.deepEqual(review.execution.origin, original.origin);
  const repeat = { ...job, id: "repeat" };
  const next = workspaceReducer(review, {
    type: "submitted", job: repeat, program: review.execution,
  });
  assert.equal(linkedCircuit(next, repeat).id, original.id);
  assert.equal(next.source, state.source);
  const missing = { ...next, programs: [other] };
  assert.equal(linkedCircuit(missing, repeat), undefined);
  assert.equal(jobCircuit(missing, repeat, 3).origin, undefined);
  assert.equal(linkedCircuit(next, { ...job, request: { source: "changed" } }), undefined);
  assert.equal(linkedCircuit(next, { ...job, id: "unrelated" }), undefined);
});

test("returning to Jobs keeps the selected history until an explicit job is opened", () => {
  const state = { ...fixture(), page: "jobs", jobSource: "python" };
  const editor = workspaceReducer(state, { type: "navigate", page: "model" });
  const back = workspaceReducer(editor, { type: "navigate", page: "jobs" });
  assert.equal(back.jobSource, "python");
  assert.equal(workspaceReducer(back, { type: "job", id: "next" }).jobSource, "circuits");
});
