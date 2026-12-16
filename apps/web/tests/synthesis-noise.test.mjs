import test from "node:test";
import assert from "node:assert/strict";
import { noiseReport, percent } from "../src/state/synthesis-noise.ts";
import { variants, frontier } from "../src/state/synthesis-explore.ts";
import { hardwareError } from "../src/state/synthesis-hardware.ts";

test("interpret split noise logs and reject invalid probability vectors", () => {
  const parse = (v) =>
    noiseReport([
      { text: "resources\nFQ_NOI" },
      {
        text:
          "SE_V1=" + JSON.stringify([[0.5, 0.5], [0.51, 0.49], v, 8]) + "\nend",
      },
    ]);
  assert.equal(percent(parse([0.55, 0.45]).tvd), "5.00%");
  for (const invalid of [[0, 0], [1.1, -0.1], [1], [null, 1], ["0", 1]])
    assert.equal(parse(invalid), undefined);
  assert.equal(noiseReport([{ text: "FQ_NOISE_V1=[[" }]), undefined);
});
test("calibrated plans respect the three-site chain and TVD tradeoffs", () => {
  const s = {
    calibration: { line: false, width: 16 },
    line: true,
    width: 3,
    objective: "depth",
    basis: false,
  };
  assert.ok(hardwareError(s, false, 4));
  assert.equal(variants(s, true).length, 4);
  for (const plan of variants(s, true))
    assert.equal(hardwareError(plan, false, 3), undefined);
  const plans = [
    { depth: 10, tvd: 10 },
    { depth: 11, tvd: 8 },
    { depth: 11, tvd: 9 },
  ];
  assert.deepEqual([...frontier(plans, "tvd", "depth")], plans.slice(0, 2));
});
