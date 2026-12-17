import test from "node:test";
import assert from "node:assert/strict";
import { agentTarget } from "../src/state/agent-target.ts";

test("visible object metadata follows editor, synthesis, circuit and jobs without attaching source", () => {
  const circuit = {
    id: "current",
    name: "QFT",
    projectId: "one",
    source: "private",
    compiled: { qubits: 5, depth: 12 },
  };
  const state = {
    page: "model",
    project: { id: "one" },
    language: "python",
    source: "private",
    editorLink: { project: { path: "main.py" } },
    selectedProgramId: circuit.id,
    programs: [circuit],
    selectedJobId: "j",
    jobs: [
      {
        id: "j",
        name: "QFT",
        status: "failed",
        error: "private",
        request: { source: "private" },
      },
    ],
  };
  assert.equal(agentTarget(state).name, "main.py");
  assert.equal(agentTarget({ ...state, page: "synthesis" }), undefined);
  const target = agentTarget({ ...state, page: "synthesis" }, circuit);
  assert.deepEqual(target, agentTarget({ ...state, page: "program" }));
  assert.equal(target.depth, 12);
  const jobs = { ...state, page: "jobs" };
  assert.equal(agentTarget(jobs).status, "failed");
  assert.equal(agentTarget({ ...jobs, jobSource: "hardware" }), undefined);
  assert.equal(
    agentTarget({ ...jobs, pendingCircuitId: "missing" }),
    undefined,
  );
  assert.deepEqual(agentTarget({ ...jobs, execution: circuit }), target);
  assert.doesNotMatch(
    JSON.stringify([agentTarget(state), target, agentTarget(jobs)]),
    /private/,
  );
});
