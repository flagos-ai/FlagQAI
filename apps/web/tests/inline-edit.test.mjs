import test from "node:test";
import assert from "node:assert/strict";
import {
  proposeEdit,
  replacement,
} from "../../../packages/workspace-service/selection-edit.mts";
import { reviewBlocks, selectedSource } from "../src/state/code-diff.ts";
import { jobReference } from "../src/state/agent-attachments.ts";
test("inline edit requires a single replacement and preserves selection boundary", () => {
  const code = "\x60\x60\x60python\n  a = 11\n\x60\x60\x60";
  assert.equal(replacement(code, "  a = 1"), "  a = 11");
  assert.equal(replacement(code, "a\n"), "  a = 11\n");
  for (const text of [
    "hello",
    code + "\n" + code,
    "note\n" + code,
    code + " extra",
  ])
    assert.throws(() => replacement(text, "a"));
});
test("partial decisions retain rejected code", () => {
  const d = reviewBlocks("a\nb\nc\n", "A\nb\nC\n");
  assert.equal(selectedSource(d, { 0: true, 1: false }), "A\nb\nc\n");
});
test("result attachment bounds counts and excludes project data", () => {
  const result = jobReference({
    name: "bell",
    id: "1",
    result: {
      shots: 200,
      source: "private",
      counts: Object.fromEntries(Array.from({ length: 105 }, (_, i) => [i, i])),
    },
  });
  const data = JSON.parse(result.source);
  assert.equal(data.omitted, 5);
  assert.equal(data.counts["104"], 104);
  assert.equal(data.source, undefined);
});
test("inline session discards unrelated turns and cancels tool requests", async () => {
  const calls = [];
  const client = {
    openSession: async () => ({ id: "new" }),
    submitMessage: async () => ({ accepted: true }),
    async *events() {
      for (const event of [
        { type: "user.message", source: "user", turn: 1, id: "other" },
        { type: "turn.end", turn: 1, reason: { kind: "completed" } },
        { type: "tool.call" },
      ])
        yield { event };
    },
    cancelSession: async (id) => calls.push("cancel " + id),
    disposeSession: async (id) => calls.push("dispose " + id),
  };
  await assert.rejects(
    proposeEdit(
      client,
      {
        backendId: "codex",
        selection: "a",
        instruction: "change",
        language: "python",
        cwd: ".",
      },
      new AbortController().signal,
    ),
    /code-only/,
  );
  assert.deepEqual(calls, ["cancel new", "dispose new"]);
});
import {
  parseEdits,
  proposeEdits,
} from "../../../packages/workspace-service/selection-edit.mts";
import { editFiles } from "../src/state/edit-batch.ts";
import { workspaceReducer } from "../src/state/reducer.ts";

const parts = [
  { selection: "a=1\n", language: "python" },
  { selection: "b=2", language: "python" },
];
const response = "FILE 1\n```python\na=11\n```\nFILE 2\n```python\nb=22\n```";
test("ordered multi-file replies require every numbered block exactly once", () => {
  assert.deepEqual(parseEdits(response, parts), ["a=11\n", "b=22"]);
  for (const text of [
    response.replace("FILE 2", "FILE 1"),
    response.slice(0, -2),
    response + " extra",
    response + "\n" + response,
  ])
    assert.throws(() => parseEdits(text, parts));
});
test("previews stream only matching text deltas and final edits use canonical messages", async () => {
  let id;
  const updates = [];
  const fake = {
    openSession: async () => ({ id: "s" }),
    submitMessage: async (_, r) => {
      id = r.clientMessageId;
      return { accepted: true };
    },
    async *events() {
      yield { event: { type: "user.message", source: "user", turn: 1, id } };
      const chunk = {
        type: "assistant.delta",
        attemptId: "x",
        index: 0,
        turn: 1,
        delta: { kind: "text", text: "FILE 1\n```python\na=" },
      };
      yield { event: { ...chunk, turn: 2 } };
      yield { event: { ...chunk, parentCallId: "child" } };
      yield { event: chunk };
      yield { event: chunk };
      yield {
        event: { ...chunk, index: 1, delta: { kind: "text", text: "0" } },
      };
      yield {
        event: {
          type: "assistant.message",
          turn: 1,
          canonical: true,
          blocks: [{ type: "text", text: response }],
        },
      };
      yield {
        event: { type: "turn.end", turn: 1, reason: { kind: "completed" } },
      };
    },
    disposeSession: async () => {},
  };
  const result = await proposeEdits(
    fake,
    {
      backendId: "dsh",
      cwd: ".",
      instruction: "edit",
      ...parts[0],
      others: parts.slice(1),
      onPreview: (text, i) => updates.push([text, i]),
    },
    new AbortController().signal,
  );
  assert.deepEqual(updates, [
    ["a=", 0],
    ["a=0", 0],
  ]);
  assert.deepEqual(result, ["a=11\n", "b=22"]);
});
test("batch changes pin affected drafts, reject stale files atomically and preserve undo", () => {
  const tab = {
    id: "t",
    name: "b",
    path: "b.py",
    source: "b=2",
    base: "b=2",
    language: "python",
    undo: [],
  };
  const state = {
    source: "a=1",
    name: "a",
    language: "python",
    undo: [],
    libraryTabs: [tab],
    previewTab: "t",
  };
  const files = editFiles(state).map((t) => ({ ...t, after: t.source + "0" }));
  const action = { type: "edit-batch", files };
  const out = workspaceReducer(state, action);
  assert.equal(out.source, "a=10");
  assert.equal(out.libraryTabs[0].source, "b=20");
  assert.deepEqual(out.libraryTabs[0].undo, ["b=2"]);
  assert.deepEqual(out.undo, ["a=1"]);
  assert.equal(out.previewTab, undefined);
  for (const change of [
    { source: "changed" },
    { closed: true },
    { editorLink: { revision: "new" } },
    { editorLink: { incoming: { revision: "conflict" } } },
  ]) {
    const blocked = workspaceReducer(
      { ...state, libraryTabs: [{ ...tab, ...change }] },
      action,
    );
    assert.equal(blocked.source, state.source);
    assert.match(blocked.error.message, /No drafts/);
  }
});
