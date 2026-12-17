import test from "node:test";
import assert from "node:assert/strict";
import {
  recommendPlan,
  heatLines,
  variants,
  frontier,
} from "../src/state/synthesis-explore.ts";

test("heat counts fused gates once per line, includes undo work and reports incomplete coverage", () => {
  const c = {
    synthesis_sources: [
      { id: "a", line: 4 },
      { id: "b", line: 4, action: "uncompute" },
      { id: "c", line: 5 },
    ],
    synthesis_ports: [0, 1],
    synthesis_logical: [
      { wires: [0, 2], source_ids: ["a"] },
      { wires: [2, 3], source_ids: ["b"] },
    ],
    instructions: [
      { source_ids: ["a", "b", "b"] },
      { source_ids: ["a", "c"] },
      {},
    ],
  };
  const { lines, mapped } = heatLines(c, "x * x\nreturn x", 3);
  assert.equal(mapped, 2);
  assert.deepEqual(lines[0], {
    line: 1,
    count: 2,
    cleanup: 1,
    aux: 2,
    level: 4,
  });
  assert.equal(lines[1].count, 1);
  assert.equal(heatLines({ instructions: [] }, "x", 0).lines.length, 0);
});
test("exploration preserves input and budgets and starts with the current configuration", () => {
  const s = {
    input: "polynomial",
    x: 2,
    y: 1,
    objective: "depth",
    line: true,
    basis: true,
    width: 14,
    depth: "21",
  };
  for (const both of [true, false]) {
    const plans = variants(s, both);
    assert.equal(
      new Set(plans.map((p) => JSON.stringify(p))).size,
      both ? 8 : 4,
    );
    assert.deepEqual(plans[0], s);
    for (const p of plans)
      assert.deepEqual(
        { ...p, line: true, objective: "depth", basis: true },
        s,
      );
  }
});
test("frontier keeps exact ties and tradeoffs, excludes strictly dominated points and recomputes on axis change", () => {
  const rows = [
    [2, 4, 3],
    [2, 4, 3],
    [3, 3, 4],
    [2, 5, 1],
    [4, 4, 2],
  ].map(([depth, gates, qubits]) => ({ depth, gates, qubits }));
  assert.deepEqual([...frontier(rows, "depth", "gates")], rows.slice(0, 3));
  assert.deepEqual([...frontier(rows, "depth", "qubits")], [rows[3]]);
  assert.equal(frontier([], "depth", "gates").size, 0);
});

test("recommendations lock topology, enforce caps, and keep the current plan on ties", () => {
  const target = { line: true, width: 4, depth: "30" };
  const plan = (source, line, qubits, depth, tvd = 0) => ({
    row: { source, settings: { line } },
    qubits,
    depth,
    gates: 40,
    pairs: 8,
    tvd,
  });
  const plans = [
    plan("unrestricted", false, 1, 1),
    plan("wide", true, 5, 2),
    plan("deep", true, 1, 31),
    plan("tie", true, 2, 30),
    plan("current", true, 2, 30),
    plan("short", true, 3, 20),
  ];
  const choose = (goal, across = false) =>
    recommendPlan(plans, target, goal, "current", across);
  assert.equal(choose("qubits").count, 3);
  assert.equal(choose("qubits").best.row.source, "current");
  assert.equal(choose("depth").best.row.source, "short");
  assert.equal(choose("depth", true).best.row.source, "unrestricted");
  assert.equal(
    recommendPlan(plans, { ...target, width: 1 }, "depth", "", false).best,
    undefined,
  );
});
test("calibration rejects unavailable noise data and compares measured TVD", () => {
  const results = [NaN, 530, 170].map((tvd) => ({
    row: { source: String(tvd), settings: { line: true } },
    qubits: 3,
    depth: 4,
    gates: 6,
    pairs: 3,
    tvd,
  }));
  const pick = recommendPlan(
    results,
    { line: true, calibration: {}, width: 3 },
    "tvd",
    "530",
    true,
  );
  assert.equal(pick.count, 2);
  assert.equal(pick.best.tvd, 170);
});
test("chip plans prefer lower cost, then fewer swaps and reject incomplete results", () => {
  const target = { chip: {}, line: false, width: 4, depth: "30" };
  const plan = (cost, swaps, depth) => ({
    row: { source: String(depth), settings: target },
    qubits: 3,
    gates: 7,
    pairs: 4,
    cost,
    swaps,
    depth,
  });
  const rows = [
    plan(12, 0, 3),
    plan(10, 2, 5),
    plan(10, 1, 6),
    plan(1, 0, 31),
    plan(0, undefined, 1),
  ];
  const cost = recommendPlan(rows, target, "cost", "3", false);
  assert.equal(cost.count, 3);
  assert.equal(cost.best, rows[2]);
  assert.equal(recommendPlan(rows, target, "depth", "3", false).best, rows[0]);
  assert.equal(frontier(rows.slice(0, 3), "cost", "depth").size, 2);
});

import { rankPlans, searchSettings } from "../src/state/synthesis-explore.ts";
test("joint search respects bounds, includes baseline and preserves multi-axis tradeoffs", () => {
  const s = {
    objective: "width",
    width: 10,
    depth: "15",
    basis: false,
    line: false,
  };
  const a = { qubits: 8, depth: 12, gates: 22, pairs: 8, settings: s };
  const b = { ...a, qubits: 9, depth: 13, pairs: 5 };
  const c = { ...a, settings: { ...s, line: true }, qubits: 6 };
  const plans = [
    a,
    b,
    { ...a, gates: 25 },
    c,
    { ...a, depth: 16, qubits: 4 },
    { ...a, qubits: 11, depth: 1 },
  ];
  const { front, best } = rankPlans(plans, s, "pairs", false);
  assert.deepEqual([...front], [a, b]);
  assert.equal(best, b);
  assert.equal(rankPlans(plans, s, "qubits", true).best, c);
  assert.equal(rankPlans([a, { ...a }], s, "depth", false).best, a);
  assert.equal(searchSettings(s, "all").length, 8);
  assert.equal(searchSettings(s, "basis").length, 4);
  assert.equal(
    searchSettings({ ...s, native: "h cx", basis: true }, "all").length,
    4,
  );
  assert.ok(
    searchSettings({ ...s, chip: { readout: [0, 1] } }, "all").every(
      (p) => !p.line && p.chip,
    ),
  );
});

import {
  roundProgress,
  optimizationStrategy,
} from "../src/state/synthesis-explore.ts";
test("patience uses strict primary-goal improvement and changes strategy", () => {
  const first = roundProgress(8, 0, [10, 8]);
  assert.equal(first.stop, false);
  assert.equal(roundProgress(first.best, first.stale, []).stop, true);
  assert.deepEqual(roundProgress(8, 1, [9, 7]), {
    best: 7,
    stale: 0,
    stop: false,
  });
  const cost = { gates: 20 };
  assert.match(optimizationStrategy("pairs", cost, 8, 0), /Routing/);
  assert.match(optimizationStrategy("pairs", cost, 8, 1), /decomposition/);
});
