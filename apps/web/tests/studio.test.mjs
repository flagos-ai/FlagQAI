import test from "node:test";
import assert from "node:assert/strict";
import {
  amplitudes,
  bloch,
  probabilityPlot,
  summary,
  csv,
  studyPlot,
} from "../src/state/studio.ts";
import { investigate, defaults, collect } from "../src/state/research.ts";
test("Bloch partial trace, phase, bit order and completeness", () => {
  const a = Math.SQRT1_2;
  const state = {
    truncated: false,
    complex: true,
    shape: [4],
    values: [
      [a, 0],
      [0, 0],
      [0, 0],
      [a, 0],
    ],
  };
  assert.equal(bloch(amplitudes(state, 2), 0).length, 0);
  assert.equal(
    bloch(
      [
        [a, 0],
        [0, a],
      ],
      0,
    ).y,
    1,
  );
  const v = amplitudes({ ...state, complex: false, values: [0, 0, 1, 0] }, 2);
  assert.equal(bloch(v, 0).z, -1);
  assert.equal(bloch(v, 1).z, 1);
  assert.equal(amplitudes({ ...state, truncated: true }, 2), undefined);
  assert.equal(
    amplitudes({ ...state, values: Array(4).fill([1, 0]) }, 2),
    undefined,
  );
  assert.equal(
    probabilityPlot("Bell", { "00": 3, 11: 1 }).series[0].points[0].y,
    0.75,
  );
});
test("rounds, sorted points, outliers and export", () => {
  const points = [100, 1, 1, 1, 1, 1, 1, 1]
    .map((y, x) => ({ x, y, metric: "=flip" }))
    .reverse();
  const p = studyPlot({
    goal: "Test",
    trials: [{ points, error: "failed" }, { points }],
  });
  const s = p.series[0];
  assert.equal(s.name, "R2 · =flip");
  assert.equal(summary(s, "max").best.x, 0);
  assert.equal(summary(s).outliers.length, 1);
  assert.match(csv([{ ...s, name: "=formula" }], "x", "y"), /"'=formula"/);
  assert.throws(
    () => collect({ logs: [], status: "failed", error: "No runtime" }),
    /No runtime/,
  );
});
test("Agent selects presentation only, invalid suggestions fall back", async () => {
  for (const kind of ["heatmap", "invalid"]) {
    const s = {
      goal: "scan",
      limits: { ...defaults, rounds: 1 },
      trials: [],
      used: 0,
      group: "test",
    };
    const replies = [
      'plan\n```python\nreset(1)\nh(0)\nemit("cut",0,probabilities()[0])\n```',
      "Report\nCHART " +
        JSON.stringify({
          kind,
          x: "angle",
          y: "cut",
          direction: "max",
          points: [123],
        }),
    ];
    await investigate(s, {
      check() {},
      show() {},
      ask: async () => replies.shift(),
      run: async (source) => ({
        source,
        status: "completed",
        logs: [{ text: 'FQ_STUDY [{"metric":"cut","x":0,"y":0.5}]' }],
      }),
    });
    const p = studyPlot(s);
    assert.equal(p.analysis, "Report");
    assert.equal(p.kind, kind === "invalid" ? "line" : kind);
    assert.equal(p.series[0].points[0].y, 0.5);
  }
});
