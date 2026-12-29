import test from "node:test";
import assert from "node:assert/strict";
import { agentRunStatus, backgroundTask, interruptedTask, stopFeedback } from "../src/state/agent-run-status.ts";
import { applyAgentRecord, emptyAgentView } from "../src/state/agent-view.ts";
const connected = (patch = {}) => ({
  phase: "connected",
  view: { ...emptyAgentView(), projected: true, ...patch },
});
test("a late snapshot restores the background step after the event buffer rolls over", () => {
  const event = {
    type: "session.view", reset: true, working: true, order: [1],
    rows: [{ id: 1, kind: "tool", tool: { name: "Read", status: "running" } }],
    task: { turn: 3, startedAt: 42, userSeq: 7 },
    todos: [{content: "Review circuit", status: "in_progress"}],
  };
  const view = applyAgentRecord(emptyAgentView(), {id: 5000, event});
  const t = text => text;
  assert.deepEqual(backgroundTask(connected(view), t), { badge: "0/1", label: "Working · 0/1 · Review circuit · Read" });
  assert.equal(backgroundTask(connected({...view, permissions: { p: {} }}), t).badge, "!");
  assert.equal(backgroundTask({...connected(view), phase: "reconnecting"}, t), undefined);
  const stopped = applyAgentRecord(view, {id: 5001, event: {...event, working: false,
    task: {...event.task, outcome: "interrupted"}}});
  assert.equal(interruptedTask(stopped), true);
  assert.equal(backgroundTask(connected(stopped), t), undefined);
  assert.equal(backgroundTask(connected(stopped), t, true).label, "Interrupted");
  const done = {...stopped, task: {...event.task, outcome: "completed"}};
  assert.equal(interruptedTask(done), false);
  assert.equal(backgroundTask(connected(done), t, true).label, "Completed");
  assert.equal(backgroundTask(connected(done), t), undefined);
});
test("pending native decisions replace Working, while disconnected state takes precedence", () => {
  const agent = connected({ working: true, permissions: { p: {} } });
  assert.equal(agentRunStatus(agent), "Waiting for permission");
  assert.equal(
    agentRunStatus(connected({ working: true, questions: { q: {} } })),
    "Waiting for your answer",
  );
  assert.equal(
    agentRunStatus({ ...agent, phase: "reconnecting" }),
    "Reconnecting…",
  );
  assert.equal(
    agentRunStatus({ ...agent, view: { ...agent.view, projected: false } }),
    "Synchronizing…",
  );
});
test("HTTP stop in flight and native stopping remain pending even if execution looks idle", () => {
  assert.equal(agentRunStatus({ ...connected(), stopping: true }), "Stopping…");
  assert.equal(agentRunStatus(connected({ stop: "stopping" })), "Stopping…");
  assert.equal(
    agentRunStatus({ ...connected({ working: true }), busy: true }),
    "Working",
  );
  assert.equal(agentRunStatus({ ...connected(), sending: true }), "Sending…");
});
test("unknown or failed cancellation cannot claim a stopped turn or hide ongoing work", () => {
  for (const stop of ["unknown", "failed"]) {
    assert.equal(agentRunStatus(connected({ working: true, stop })), "Working");
    assert.match(stopFeedback(stop), /may still be running/);
    assert.doesNotMatch(stopFeedback(stop), /Agent stopped/);
  }
  assert.match(stopFeedback("stopping"), /Waiting for the native Agent/);
  assert.match(stopFeedback("stopped"), /Agent stopped/);
  assert.equal(stopFeedback("none"), "");
});
test("native cancellation queue receipts survive projection and clear with a new control", () => {
  let view = emptyAgentView();
  const apply = (id, event) =>
    (view = applyAgentRecord(view, {
      id,
      session: "s",
      meta: { wake: "sync" },
      event,
    }));
  apply(1, {
    type: "session.control",
    state: "unknown",
    stillQueued: ["a", "b"],
  });
  assert.equal(view.stopQueued, 2);
  assert.match(
    stopFeedback(view.stop, view.stopQueued),
    /2 messages remain queued/,
  );
  apply(2, { type: "session.view", working: true, rows: [], order: [] });
  assert.equal(view.stop, "unknown");
  assert.equal(view.stopQueued, 2);
  apply(3, { type: "session.control", state: "none" });
  assert.equal(view.stopQueued, 0);
  assert.equal(stopFeedback(view.stop, view.stopQueued), "");
});
