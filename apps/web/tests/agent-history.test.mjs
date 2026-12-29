import test from "node:test";
import assert from "node:assert/strict";
import {
  conversationTree,
  filterSessionHistory,
  sessionResumeBlock,
} from "../src/state/agent-history.ts";
const item = {
  sessionId: "past",
  backendId: "dsh",
  title: "Bell experiment",
  cwd: "/repo",
  updatedAt: 10,
  createdAt: 1,
  availability: "available",
  kind: "root",
  model: "test-model",
};
test("history is scoped to workspace, searchable by metadata and ordered by recent activity without mutating native records", () => {
  const list = [
    item,
    { ...item, sessionId: "newer", updatedAt: 20 },
    { ...item, cwd: "/other", sessionId: "foreign" },
  ];
  assert.deepEqual(
    filterSessionHistory(list, "", "/repo").map((s) => s.sessionId),
    ["newer", "past"],
  );
  assert.equal(list[0], item);
  assert.equal(filterSessionHistory(list, "bell", "/repo").length, 2);
  assert.equal(filterSessionHistory(list, "test-model", "/repo").length, 2);
  assert.equal(filterSessionHistory(list, "PAST", "/repo").length, 1);
  assert.equal(filterSessionHistory(list, "no match", "/repo").length, 0);
});
test("current, occupied and working sessions cannot be accidentally resumed; active Web resources remain selectable", () => {
  assert.equal(sessionResumeBlock(item, null, false), undefined);
  assert.match(sessionResumeBlock(item, null, true), /Finish/);
  assert.match(
    sessionResumeBlock({ ...item, availability: "occupied" }, null, false),
    /another client/,
  );
  assert.equal(
    sessionResumeBlock(item, { sessionId: "past", backendId: "dsh" }, false),
    "Current session",
  );
  assert.equal(
    sessionResumeBlock(
      { ...item, availability: "active", resourceId: "active-web" },
      null,
      false,
    ),
    undefined,
  );
});

test("rename and trash protect occupied/current sessions but permit restoring visibility", async () => {
  const { historyActionBlock } = await import("../src/state/agent-history.ts");
  assert.equal(historyActionBlock(item, null, false, "rename"), undefined);
  assert.match(
    historyActionBlock(
      { ...item, actions: { rename: false } },
      null,
      false,
      "rename",
    ),
    /not support/,
  );
  assert.match(
    historyActionBlock(
      item,
      { backendId: "dsh", sessionId: "past" },
      false,
      "trash",
    ),
    /another chat/,
  );
  assert.equal(
    historyActionBlock(
      item,
      { backendId: "dsh", sessionId: "past" },
      false,
      "rename",
    ),
    undefined,
  );
  assert.match(
    historyActionBlock(
      { ...item, availability: "occupied" },
      null,
      false,
      "trash",
    ),
    /another client/,
  );
  assert.equal(
    historyActionBlock(
      { ...item, availability: "occupied" },
      null,
      false,
      "restore",
    ),
    undefined,
  );
});

test("branches stay in the visible workspace and tolerate missing or cyclic parents", () => {
  const branch = (sessionId, parentSessionId) => ({ ...item, sessionId, parentSessionId, kind: "fork" });
  const items = [branch("third", "second"), branch("second", "past"), item];
  const tree = conversationTree(items, new Set());
  assert.deepEqual(tree.map(row => row.depth), [0, 1, 2]);
  const mixed = [items[0], { ...item, sessionId: "unrelated" }, ...items.slice(1)];
  assert.deepEqual(conversationTree(mixed, new Set()).map(row => row.item.sessionId),
    ["past", "second", "third", "unrelated"]);
  assert.equal(conversationTree(items, new Set([tree[0].key])).length, 1);
  assert.equal(conversationTree([items[1]], new Set())[0].depth, 0);
  assert.equal(conversationTree([{ ...item, cwd: "/elsewhere" }, items[1]], new Set())[1].depth, 0);
  assert.equal(conversationTree([branch("a","b"),branch("b","a")], new Set()).length, 2);
});
