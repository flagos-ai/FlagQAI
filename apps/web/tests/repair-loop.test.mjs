import { test } from "node:test";
import assert from "node:assert/strict";
import { repairLoop, repairGoal } from "../src/state/repair-loop.ts";
const failed = {
  id: "example",
  source: "\n\n\nprint(missing)",
  status: "failed",
  project: { entry: "tools/demo.py" },
  logs: [
    {
      stream: "stderr",
      text: 'File "tools/demo.py", line 4\nNameError: missing',
    },
    { stream: "stdout", text: "unrelated output" },
  ],
};
test("project repair uses failed entry and bounded stderr", () => {
  const msg = repairGoal(failed);
  assert.match(msg, /tools\/demo.py at line 4/);
  assert.doesNotMatch(msg, /unrelated output/);
});
test("repair stops after three checks and uses latest diagnostic", async () => {
  const calls = [];
  await assert.rejects(
    repairLoop(
      "draft",
      "goal",
      async (code, msg) => {
        calls.push([code, msg]);
        return code + "!";
      },
      new AbortController().signal,
      () => {},
      async () => failed,
    ),
    /NameError/,
  );
  assert.equal(calls.length, 3);
  assert.equal(calls[2][0], "draft!!");
  assert.match(calls[2][1], /NameError/);
});
test("cancelled generation cannot start verification", async () => {
  const c = new AbortController();
  await assert.rejects(
    repairLoop(
      "draft",
      "goal",
      async () => {
        c.abort();
        return "code";
      },
      c.signal,
      () => {},
      async () => assert.fail(),
    ),
    { name: "AbortError" },
  );
});
