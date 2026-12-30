import { workbenchActivity } from "../src/state/workbench-activity.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyAgentView, applyAgentRecord } from "../src/state/agent-view.ts";
import {
  teamReview,
  mergeChildren,
  childTranscript,
  currentTurnActivity,
} from "../src/state/agent-progress.ts";
import { transcriptTurns } from "../src/state/agent-turns.ts";
const record = (id, event) => ({
  id,
  session: "test",
  event,
  meta: { wake: "sync", replay: true },
});
test("Todo snapshots and child lifecycles replay per turn without leaking completed tasks", () => {
  let view = emptyAgentView(),
    id = 0;
  const apply = (event) => {
    view = applyAgentRecord(view, record(++id, event));
  };
  apply({ type: "user.message", seq: 10 });
  apply({ type: "turn.start", turn: 1, time: 100 });
  apply({
    type: "todo.write",
    items: [{ content: "Inspect", status: "in_progress" }],
  });
  apply({
    type: "subagent.start",
    agentId: "child",
    description: "Review",
    time: 150,
  });
  apply({
    type: "subagent.progress",
    agentId: "child",
    summary: "Reading",
    lastTool: "Read",
  });
  apply({
    type: "todo.write",
    items: [{ content: "Inspect", status: "completed" }],
  });
  apply({
    type: "subagent.end",
    agentId: "child",
    status: "failed",
    summary: "Permission denied",
    time: 450,
  });
  apply({ type: "turn.end", turn: 1, time: 500 });
  assert.equal(view.progress[10].todos[0].status, "completed");
  assert.equal(view.progress[10].children.child.status, "failed");
  assert.equal(view.progress[10].children.child.durationMs, 300);
  apply({ type: "user.message", seq: 20 });
  apply({ type: "turn.start", turn: 2, time: 600 });
  apply({
    type: "session.view",
    reset: true,
    rows: [],
    order: [],
    working: true,
    todos: [{ content: "Inspect", status: "completed" }],
  });
  assert.equal(view.progress[20], undefined);
  // An unchanged native list must not carry into a new task.
  apply({ type: "user.message", seq: 30 });
  apply({ type: "turn.start", turn: 3, time: 700 });
  apply({
    type: "session.view",
    reset: false,
    rows: [],
    order: [],
    working: true,
    todos: [{ content: "Inspect", status: "completed" }],
  });
  assert.equal(view.progress[30], undefined);
  apply({ type: "todo.write", items: [] });
  assert.deepEqual(view.progress[30].todos, []);
  assert.equal(view.progress[10].children.child.lastTool, "Read");
});
test("projection-only Todo updates remain live and child rows fold before the final answer", () => {
  let state = applyAgentRecord(
    emptyAgentView(),
    record(1, { type: "user.message", seq: 10 }),
  );
  for (const [id, status] of [
    [2, "in_progress"],
    [3, "completed"],
  ])
    state = applyAgentRecord(
      state,
      record(id, {
        type: "session.view",
        rows: [],
        order: [],
        todos: [{ content: "Inspect", status }],
        working: false,
      }),
    );
  assert.equal(state.progress[10].todos[0].status, "completed");
  state.rows = {
    1: { id: 1, kind: "user", seq: 10, text: "Review" },
    2: {
      id: 2,
      kind: "subagent",
      text: "Child",
      subagent: { agentId: "a", status: "completed", description: "Child" },
    },
    3: { id: 3, kind: "assistant", text: "Done" },
  };
  state.order = [1, 2, 3];
  const turn = transcriptTurns(state)[0];
  assert.deepEqual(
    turn.work.map((row) => row.id),
    [2],
  );
  assert.deepEqual(
    turn.visible.map((row) => row.id),
    [1, 3],
  );
  const merged = mergeChildren(undefined, turn.rows, [
    { id: "a", description: "Child", status: "unknown", createdAt: 1 },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, "completed");
});
test("child history paints readable messages/tools and leaves model HTML as data", () => {
  assert.deepEqual(
    childTranscript([
      { type: "assistant.message", blocks: [{ type: "text", text: "Result" }] },
      { type: "tool.call", name: "Read", argsJson: "{}" },
      { type: "assistant.delta", delta: {} },
    ]).map((row) => row.label),
    ["Subagent", "Read"],
  );
});
const root = fileURLToPath(new URL("../", import.meta.url));
async function renderModule(name) {
  const temp = await mkdtemp(root + "node_modules/.agent-progress-test-");
  try {
    const outfile = temp + "/render.mjs";
    await build({
      entryPoints: [root + "src/components/" + name + ".tsx"],
      bundle: true,
      format: "esm",
      platform: "node",
      jsx: "automatic",
      external: ["react", "react-dom", "react/jsx-runtime"],
      outfile,
    });
    return await import(pathToFileURL(outfile));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
const { AgentProgress } = await renderModule("AgentProgress");
test("compact progress exposes pending work and failures without falsely completing them", () => {
  const html = renderToStaticMarkup(
    React.createElement(AgentProgress, {
      todos: [
        { content: "Review <script>", status: "completed" },
        { content: "Verify", status: "in_progress" },
      ],
      children: [
        {
          id: "child",
          description: "Audit",
          status: "failed",
          error: "Denied",
        },
      ],
    }),
  );
  assert.match(html, /Tasks 1\/2/);
  assert.match(html, /1 of 2 tasks completed/);
  assert.match(html, /Failed/);
  assert.match(html, /Denied/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("collapsed progress names the current task only while its turn is active", () => {
  const todos = [
    { content: "Read source", status: "completed" },
    { content: "Check <outputs>", status: "in_progress" },
    { content: "Save report", status: "pending" },
  ];
  const render = (active, items = todos) =>
    renderToStaticMarkup(
      React.createElement(AgentProgress, {
        active,
        todos: items,
        children: [],
      }),
    );
  const summary = (html) => html.match(/<summary>(.*?)<\/summary>/s)?.[1];
  const live = render(true);
  assert.match(summary(live), /Tasks 1\/3/);
  assert.match(summary(live), /title="Check &lt;outputs&gt;"/);
  assert.doesNotMatch(summary(live), /Read source|Save report/);
  const history = render(false);
  assert.doesNotMatch(summary(history), /Check &lt;outputs&gt;/);
  assert.match(history, /<li class="in_progress">.*Check &lt;outputs&gt;/);
  assert.doesNotMatch(
    summary(render(true, [todos[0], todos[2]])),
    /fq-progress-title/,
  );
});

test("a background child after the final reply never folds the final answer", () => {
  const state = {
    ...emptyAgentView(),
    order: [1, 2, 3],
    rows: {
      1: { id: 1, kind: "user", text: "Review" },
      2: { id: 2, kind: "assistant", text: "Final answer" },
      3: { id: 3, kind: "subagent", text: "Background work" },
    },
  };
  const turn = transcriptTurns(state)[0];
  assert.deepEqual(
    turn.visible.map((row) => row.id),
    [1, 2],
  );
  assert.deepEqual(
    turn.work.map((row) => row.id),
    [3],
  );
});

test("a continued child updates its latest turn while preserving earlier results", () => {
  let state = emptyAgentView(),
    id = 0;
  const apply = (event) => {
    state = applyAgentRecord(state, record(++id, event));
  };
  apply({ type: "user.message", seq: 1 });
  apply({
    type: "subagent.start",
    agentId: "child",
    description: "First task",
    time: 100,
  });
  apply({
    type: "subagent.end",
    agentId: "child",
    status: "completed",
    time: 200,
  });
  apply({ type: "user.message", seq: 2 });
  apply({
    type: "subagent.start",
    agentId: "child",
    description: "Follow-up task",
    time: 300,
  });
  apply({
    type: "subagent.end",
    agentId: "child",
    status: "failed",
    time: 400,
  });
  assert.equal(state.progress[1].children.child.status, "completed");
  assert.equal(state.progress[2].children.child.status, "failed");
});

test("the composer counter includes parallel and older background children but clears settled work", async () => {
  const { dockProgress } = await import("../src/state/agent-progress.ts");
  const state = {
    ...emptyAgentView(),
    working: true,
    order: [1, 2],
    rows: {
      1: { id: 1, kind: "user", seq: 10, text: "Old task" },
      2: { id: 2, kind: "user", seq: 20, text: "Current task" },
    },
    progress: {
      10: {
        children: {
          a: { id: "a", description: "Background", status: "running" },
          b: { id: "b", description: "Done", status: "completed" },
        },
      },
      20: {
        children: { c: { id: "c", description: "Current", status: "running" } },
      },
    },
  };
  assert.deepEqual(
    dockProgress(state, []).children.map((child) => child.id),
    ["a", "c"],
  );
  state.progress[20].todos = [{ content: "Review", status: "in_progress" }];
  assert.deepEqual(dockProgress(state, []).todos, state.progress[20].todos);
  state.working = false;
  state.progress[10].children.a.status = "completed";
  state.progress[20].children.c.status = "completed";
  assert.deepEqual(dockProgress(state, []), {children: [], todos: []});
});

const { AgentSubagentDock } = await renderModule("AgentSubagentDock");
test("the footer always shows a gray idle dot or a colored parallel count", () => {
  const render = (children) =>
    renderToStaticMarkup(React.createElement(AgentSubagentDock, { children }));
  const idle = render([]);
  assert.match(idle, /fq-subagent-indicator idle/);
  assert.match(idle, /No subagents running/);
  assert.doesNotMatch(idle, /<span aria-hidden="true">0<\/span>/);
  const active = render([
    { id: "a", description: "A", status: "running" },
    { id: "b", description: "B", status: "starting" },
    { id: "c", description: "C", status: "completed" },
  ]);
  assert.match(active, /fq-subagent-indicator active/);
  assert.match(active, /2 subagents running/);
  assert.match(active, /<span aria-hidden="true">2<\/span>/);
});

test("live activity uses the running tool, current task or last recorded tool", () => {
  const read = { kind: "tool", tool: { name: "Read", status: "running" } };
  const run = { kind: "tool", tool: { name: "Bash", status: "running" } };
  const settled = { kind: "tool", tool: { name: "Write", status: "ok" } };
  const progress = {
    todos: [
      { content: "Collect input", status: "completed" },
      { content: "Check outputs", status: "in_progress" },
    ],
  };
  assert.equal(
    currentTurnActivity({ active: true, rows: [read, run, settled], progress }),
    "Bash",
  );
  assert.equal(
    currentTurnActivity({ active: true, rows: [settled], progress }),
    "Check outputs",
  );
  assert.equal(
    currentTurnActivity({ active: false, rows: [read], progress }),
    "",
  );
  assert.equal(
    currentTurnActivity({ active: true, rows: [settled] }),
    "Last tool · Write",
  );
  assert.equal(currentTurnActivity({ active: true, rows: [] }), "");
  assert.equal(currentTurnActivity(undefined), "");
});

test("live activity names native tools and distinguishes waiting and historical failure", async () => {
  const { liveActivitySummary } =
    await import("../src/state/agent-progress.ts");
  const rows = [
    {
      id: 1,
      kind: "tool",
      text: "",
      tool: {
        name: "workbench_wait_run",
        status: "running",
        argsText: '{"run_id":"saved-run"}',
      },
    },
  ];
  assert.equal(
    liveActivitySummary(rows, "Working", "Inspect saved run").label,
    "Wait for result",
  );
  assert.match(
    liveActivitySummary(rows, "Working").detail,
    /saved-run|Waiting/,
  );
  assert.deepEqual(liveActivitySummary(rows, "Reconnecting…"), {
    label: "Reconnecting…",
    detail: "",
  });
  assert.deepEqual(liveActivitySummary(rows, "Waiting for permission"), {
    label: "Waiting for permission",
    detail: "",
  });
  rows[0].tool.status = "error";
  rows.push({ id: 2, kind: "reasoning", text: "Recovering" });
  const recovery = liveActivitySummary(rows, "Working", "Inspect saved run");
  assert.equal(recovery.label, "Thinking");
  assert.match(recovery.detail, /Inspect saved run/);
  assert.match(recovery.detail, /Last tool .*Failed/);
  assert.equal(liveActivitySummary([], "Working").detail, "");
});

test("Team results stay with their turn and incomplete output never signals success", () => {
  const reports = [{ id:"check", status:"blocked", role:"Verifier", summary:"solver" }];
  const tool = { name:"workbench_team", resultFull:JSON.stringify({reports}) };
  const view = { order:[1], rows:{1:{tool},2:{kind:"user"}} };
  assert.deepEqual(teamReview(view), reports);
  assert.equal(workbenchActivity(tool.name, {}, tool.resultFull, false).status, "Incomplete");
  assert.equal(teamReview({...view, order:[1,2]}), undefined);
  tool.resultFull = tool.resultFull.slice(0, -2);
  assert.equal(teamReview(view), undefined);
});
