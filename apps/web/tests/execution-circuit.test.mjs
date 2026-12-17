import test from "node:test";
import assert from "node:assert/strict";
import { workspaceReducer } from "../src/state/reducer.ts";
import { restoreWorkspace } from "../src/state/persistence.ts";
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
