import test from "node:test";
import assert from "node:assert/strict";
import { contextUsage } from "../src/state/agent-context.ts";
import { applyAgentRecord, emptyAgentView } from "../src/state/agent-view.ts";
test("ctx consumes native occupancy, not accumulated billed tokens, and clears absent snapshots", () => {
  let view = applyAgentRecord(emptyAgentView(), {
    id: 1,
    event: {
      type: "session.view",
      reset: true,
      rows: [],
      order: [],
      working: false,
      contextWindow: 128000,
      tokens: { input: 900000, output: 300000 },
      context: {
        compactSupported: false,
        occupancy: { usedTokens: 24800, source: "backend" },
      },
    },
  });
  assert.equal(contextUsage(view).percent, 19);
  assert.equal(contextUsage(view).used, 24800);
  view = applyAgentRecord(view, {
    id: 2,
    event: {
      type: "session.view",
      reset: false,
      rows: [],
      order: [],
      working: false,
    },
  });
  assert.equal(contextUsage(view).percent, undefined);
  assert.equal(contextUsage(view).used, undefined);
});
test("ctx distinguishes unknown capacity, zero, sampled readings, overflow and compaction", () => {
  assert.equal(contextUsage({}).percent, undefined);
  const make = (usedTokens, contextWindow, source = "projection") => ({
    context: { occupancy: { usedTokens, contextWindow, source } },
  });
  assert.equal(contextUsage(make(0, 128000)).percent, 0);
  assert.equal(contextUsage(make(450, undefined)).used, 450);
  assert.equal(contextUsage(make(450, undefined)).percent, undefined);
  assert.equal(contextUsage(make(1200, 1000)).percent, 120);
  assert.equal(contextUsage(make(1200, 1000)).remaining, 0);
  assert.equal(contextUsage(make(200, 1000)).remaining, 800);
  assert.equal(contextUsage(make(200, undefined)).remaining, undefined);
  assert.equal(contextUsage(make(1200, 1000)).fill, 100);
  assert.equal(contextUsage(make(200, 1000, "sample")).sampled, true);
  for (const used of [NaN, Infinity, -1])
    assert.equal(contextUsage(make(used, 1000)).percent, undefined);
  for (const capacity of [NaN, Infinity, 0, -1])
    assert.equal(contextUsage(make(100, capacity)).percent, undefined);
  assert.equal(
    contextUsage({ context: { compaction: { phase: "summary" } } }).compacting,
    true,
  );
});

import { taskNotice } from "../src/state/agent-notifications.ts";

test("notifications ignore replay, repeats and user stops, and follow pending decisions", () => {
  const live = { task: { turn: 1, startedAt: 10 }, waiting: false };
  const pending = { ...live, waiting: true };
  const ended = outcome => ({ ...live, task: { ...live.task, outcome, endedAt: 15 } });
  assert.equal(taskNotice(undefined, ended("completed"), 20), undefined);
  assert.equal(taskNotice(live, ended("completed"), 20), undefined);
  assert.equal(taskNotice(live, ended("completed"), 1), "completed");
  assert.equal(taskNotice(ended("completed"), ended("completed"), 1), undefined);
  assert.equal(taskNotice(live, ended("error"), 1), "failed");
  assert.equal(taskNotice(live, ended("aborted"), 1), undefined);
  assert.equal(taskNotice(live, pending, 1), "input");
  assert.equal(taskNotice(pending, pending, 1), undefined);
});

test("usage survives incremental views and resets on session replacement", () => {
  const metrics = { session: { input: 100, output: 10 }, turns: [], compactions: [] };
  const snapshot = (id, reset, data) => ({ id, event: { type: "session.view", reset, rows: [], order: [], metrics: data } });
  let view = applyAgentRecord(emptyAgentView(), snapshot(1, true, metrics));
  view = applyAgentRecord(view, snapshot(2, false));
  assert.equal(view.metrics, metrics);
  assert.equal(applyAgentRecord(view, snapshot(3, true)).metrics, undefined);
});

test("background budget warnings are scoped to the turn and do not repeat on replay", () => {
  const task = {turn:2, startedAt:1000};
  const warning = {task, waiting:false, budget:{state:"warning"}};
  assert.equal(taskNotice(undefined, warning, 900), "budget-warning");
  assert.equal(taskNotice(undefined, warning, 1200), undefined);
  assert.equal(taskNotice(warning, warning, 900), undefined);
  assert.equal(taskNotice(warning, {...warning,budget:{state:"unconfirmed"}}, 900), "budget-unconfirmed");
  const stopped = {...warning,task:{...task,outcome:"aborted"},budget:{state:"stopped"}};
  assert.equal(taskNotice(warning, stopped, 900), "budget-limit");
  assert.equal(taskNotice(stopped, stopped, 900), undefined);
});
