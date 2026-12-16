import { test } from "node:test";
import assert from "node:assert/strict";
import {
  demo,
  pittsburgh,
  parseChip,
  placements,
  placementReport,
} from "../src/state/synthesis-chip.ts";
import { variants } from "../src/state/synthesis-explore.ts";
test("chip import rejects invalid probabilities, duplicates and disconnected sites", () => {
  assert.deepEqual(parseChip(pittsburgh), pittsburgh);
  for (const edges of [
    [],
    [
      [0, 1, 0.1],
      [1, 0, 0.2],
    ],
    [[1, 0, -1]],
    [[0, 2, 0.3]],
    [[0, 0, 0]],
  ])
    assert.throws(() =>
      parseChip({ name: "test", readout: [0.1, 0.1], edges }),
    );
});
test("each chip layout is a permutation and automatic search includes original order", () => {
  const plans = placements(demo, true);
  assert.deepEqual(placements(demo, false), [plans[0]]);
  assert.ok(plans.some((p) => p.slice(0, 3).every((i) => i >= 2)));
  for (const p of plans) assert.deepEqual([...p].sort(), [0, 1, 2, 3, 4]);
  const rows = variants({ chip: demo, line: false, objective: "depth" }, false);
  assert.deepEqual(
    rows.map((s) => s.fixedLayout),
    [false, false, true, true],
  );
  assert.ok(rows.every((s) => s.chip === demo && !s.line));
});
test("layout report rejects duplicate or missing physical addresses", () => {
  const report = (s) =>
    placementReport(demo, 3, [
      { text: "FQ_LAYOUT_V1=" + JSON.stringify([s, 4, 0.02, 0.04]) },
    ]);
  assert.equal(report([0, 0, 1]), undefined);
  assert.equal(report([0, 1, 5]), undefined);
  assert.equal(report([0, 1]), undefined);
  assert.equal(report([0, 1, 2]).original, 0.04);
});
