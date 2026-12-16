import test from "node:test";
import assert from "node:assert/strict";
import { tree, comparison, diagnose, repairText } from "../research-center.mts";
import { reference, context } from "../followup.mts";
const sample = (group, y = 2, x = 0) => ({
  goal: "noise",
  group,
  trials: [{ points: [{ metric: "cut", x, y }], code: "reset(2)" }],
});
test("stable version tree with hidden parents and filtered nodes", () => {
  const rows = [
    { id: "c", parent: "b", title: "test", favorite: true },
    { id: "b", parent: "a" },
    { id: "a" },
    { id: "d", trashed: true },
    { id: "e", archived: true },
  ];
  assert.deepEqual(
    tree(rows).map((v) => [v.row.id, v.depth]),
    [
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ],
  );
  for (const f of ["Favorites", "Archive", "Trash"])
    assert.equal(tree(rows, f).length, 1);
  assert.equal(tree(rows, "Studies", "test")[0].depth, 0);
});
test("compare numeric coordinates only on compatible series", () => {
  const a = sample("a"),
    b = sample("b", 6);
  assert.equal(comparison(a, b).differences[0].max, 4);
  assert.equal(comparison(a, sample("b", 3, 2)).differences.length, 0);
  b.chart = { x: "depth", y: "Value", kind: "line" };
  assert.equal(comparison(a, b).compatible, false);
  assert.deepEqual(comparison(a, b).differences, []);
});
test("report discrepancies from measured data, do not blame sampling", () => {
  const original = { study: sample("a") },
    child = { study: sample("b") };
  original.study.trials[0].id = "before";
  child.study.replay = {
    total: 1,
    tolerance: 1e-6,
    rounds: [
      {
        key: "a-R1",
        original: "before",
        before: { torch: "2.1" },
        after: { torch: "2.2" },
        matched: 0,
        expected: 1,
        differences: [{ delta: 0.05 }],
        maximum: 0.05,
      },
    ],
  };
  const report = diagnose(child, original);
  assert.match(report.facts.join(" "), /2.1 → 2.2/);
  assert.match(report.facts.join(" "), /No sampling/);
  assert.match(repairText(child, original), /0.05/);
});
test("failed studies expose repair context without fabricated points", () => {
  const task = {
    id: "a",
    status: "failed",
    study: {
      goal: "x",
      trials: [{ code: "x(0)", error: "Missing gates", points: [] }],
    },
  };
  const r = reference(task, "branch");
  assert.match(context(r), /Missing gates/);
  assert.equal(r.trials[0].points.length, 0);
});
test("a repair from a diagnosis of a failed run retains the failed program", () => {
  const failed = reference(
    {
      id: "failed",
      status: "failed",
      study: {
        group: "test",
        goal: "x",
        trials: [{ error: "Missing gates", code: "x(0)", points: [] }],
      },
    },
    "ask",
  );
  const diagnosed = {
    id: "diagnosis",
    status: "completed",
    study: {
      link: failed,
      group: "answer",
      goal: "why",
      trials: [],
      analysis: "Add reset first",
    },
  };
  assert.match(context(reference(diagnosed, "branch")), /Missing gates/);
  assert.match(repairText(diagnosed), /Add reset first/);
});

import { batchComparison } from "../research-center.mts";
test("batch compares against the first selected study without ranking incompatible axes", () => {
  const rows = [0, 1, 2].map((i) => ({
    id: String(i),
    status: "completed",
    backend: "dsh",
    study: sample("study" + i, i),
  }));
  rows[2].study.chart = { x: "noise", y: "score", kind: "line" };
  assert.deepEqual(
    batchComparison(rows).map((r) => r.maxDelta),
    [null, 1, null],
  );
  assert.throws(() => batchComparison([rows[0], rows[0]]));
  assert.throws(() =>
    batchComparison([{ ...rows[0], status: "queued" }, rows[1]]),
  );
});
