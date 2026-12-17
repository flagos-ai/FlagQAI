import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesStudioOutput } from "../src/state/studio-output.ts";
test("Studio waits for the saved winner regardless of candidate arrival order", () => {
  const name = "ghz-3q-width-auto.fqx";
  const candidate = (filename, task_path, capture_method) => ({
    experiment: { filename, python_run: { task_path, capture_method } },
  });
  const others = [
    candidate("circuit-001.fqx", "captures/circuit-001.fqx", "automatic"),
    candidate(name, "sub/" + name, "explicit"),
    candidate(name, name, "automatic"),
  ];
  const winner = candidate(name, name, "explicit");
  const find = (rows) => rows.find((p) => matchesStudioOutput(p, name));
  assert.equal(find(others), undefined);
  assert.equal(find([...others, winner]), winner);
  assert.equal(find([winner, ...others]), winner);
  assert.equal(matchesStudioOutput(others[0]), true);
});
