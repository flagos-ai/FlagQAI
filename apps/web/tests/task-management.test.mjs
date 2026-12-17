import test from "node:test";
import assert from "node:assert/strict";
import { workspaceReducer as reduce } from "../src/state/reducer.ts";
import {
  restoreWorkspace,
  persistWorkspace,
} from "../src/state/persistence.ts";
import { editFiles } from "../src/state/edit-batch.ts";
import { toolCategory } from "../src/state/agent-activity.ts";

test("a batch restores together after reload and protects subsequent changes", () => {
  const data = new Map();
  const storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  const s = {
    ...restoreWorkspace(storage, "model"),
    libraryTabs: [
      {
        id: "t",
        name: "b",
        path: "b.py",
        source: "old",
        language: "python",
        base: "old",
        undo: [],
      },
    ],
  };
  const files = editFiles(s).map((f) => ({ ...f, after: f.source + "\n# AI" }));
  assert.equal(files.length, 2);
  const changed = reduce(s, { type: "edit-batch", files });
  assert.equal(changed.checkpoints[0].files.length, 2);
  persistWorkspace(storage, changed);
  const reloaded = restoreWorkspace(storage, "model");
  const action = { type: "restore-checkpoint", id: reloaded.checkpoints[0].id };
  const manual = reduce(reloaded, { type: "edit", source: "manual" });
  const blocked = reduce(manual, action);
  assert.match(blocked.error.message, /protected/);
  assert.deepEqual(editFiles(blocked), editFiles(manual));
  const restored = reduce(reloaded, action);
  assert.deepEqual(editFiles(restored), editFiles(s));
  assert.equal(restored.checkpoints.length, 0);
});
test("tool filters distinguish commands, reads and changes", () => {
  assert.deepEqual(
    ["Bash", "File change", "read_file", "Other"].map((name) =>
      toolCategory({ name }),
    ),
    ["exec", "mutate", "read", "other"],
  );
});

import { applyAgentRecord, emptyAgentView } from "../src/state/agent-view.ts";
test("native plans stay with their own turn when user messages follow turn.start", () => {
  let view = emptyAgentView(),
    id = 0;
  const emit = (event) => {
    view = applyAgentRecord(view, { event, id: ++id });
  };
  for (const turn of [1, 2]) {
    emit({ type: "turn.start", time: turn * 100, turn });
    emit({
      type: "user.message",
      seq: turn * 10,
      turn,
      source: "user",
      text: "question",
    });
    emit({
      type: "todo.write",
      turn,
      items: [{ content: "step " + turn, status: "in_progress" }],
    });
    emit({ type: "todo.write", turn, parentCallId: "child", items: [] });
    emit({ type: "turn.end", turn, time: turn * 100 + 50 });
  }
  assert.equal(view.progress[10].todos[0].content, "step 1");
  assert.equal(view.progress[20].todos[0].content, "step 2");
  assert.equal(view.turnTimings[20].durationMs, 50);
});
