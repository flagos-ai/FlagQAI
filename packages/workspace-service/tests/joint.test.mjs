import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  jointDefaults,
  history,
  bestPath,
  jointError,
  defaultAxis,
  candidates,
} from "../joint.mts";
import { standard, optimizationSummary } from "../adaptive.mts";
import { cobyla } from "../cobyla.mjs";
import { comparison } from "../research-center.mts";
import { investigate, defaults } from "../../../apps/web/src/state/research.ts";
const study = (method = "grid") => ({
  group: "joint",
  goal: "Maximize cut",
  used: 0,
  trials: [],
  limits: {
    ...defaults,
    rounds: 3,
    optimize: {
      ...standard,
      patience: 5,
      joint: { ...jointDefaults(), method },
    },
  },
});
const body =
  "plan\n```python\nreset(2)\nh(0)\nh(1)\ncx(0,1)\nrz(1,-gamma)\ncx(0,1)\nrx(0,2*beta)\nrx(1,2*beta)\nscore=cut([(0,1)],0)\n```";
function io(s, python = false) {
  return {
    check() {},
    show() {},
    cobyla,
    async ask(p, rules) {
      if (p.startsWith("Summarize")) return "ok";
      assert.match(rules, /gamma/);
      return body;
    },
    async run(source) {
      const t = s.trials.at(-1);
      const text = python
        ? execFileSync(process.env.TEST_FQ_PYTHON, ["-B", "-c", source], {
            encoding: "utf8",
          })
        : "FQ_STUDY " +
          JSON.stringify(
            t.vectors.map(([g, b], i) => ({
              metric: "score",
              x: t.grid[i],
              y: (1 + Math.sin(g) * Math.sin(4 * b)) / 2,
            })),
          );
      return { source, id: "test", status: "completed", logs: [{ text }] };
    },
  };
}
for (const method of ["grid", "random", "spsa", "cobyla"])
  test(
    method + " resumes with the same vectors",
    { skip: method === "cobyla" && !process.env.TEST_FQ_PYTHON },
    async () => {
      const s = study(method),
        paused = study(method);
      await investigate(s, io(s));
      await assert.rejects(
        investigate(paused, {
          ...io(paused),
          checkpoint() {
            throw Error("Paused");
          },
        }),
        /Paused/,
      );
      const copied = JSON.parse(JSON.stringify(paused));
      await investigate(copied, io(copied));
      assert.deepEqual(history(s), history(copied));
      assert.equal(s.trials.length, 3);
      assert.match(optimizationSummary(s), /gamma=.*beta=/);
      for (const p of history(s))
        assert.ok(p.v.every((v, i) => v >= 0 && v <= defaultAxis(i).upper));
    },
  );
test("comparison ignores evaluation indices for different vectors", async () => {
  const a = study(),
    b = study("random");
  await investigate(a, io(a));
  await investigate(b, io(b));
  assert.equal(comparison(a, b).differences.length, 0);
  assert.equal(comparison(a, structuredClone(a)).differences[0].max, 0);
});
test("reject duplicate and reserved names, support 4 axes", () => {
  const s = study(),
    j = s.limits.optimize.joint;
  j.axes.push(defaultAxis(2), defaultAxis(3));
  assert.equal(candidates(s, j).length, 16);
  j.axes[2].name = "gamma";
  assert.ok(jointError(j));
  j.axes[2].name = "emit";
  assert.ok(jointError(j));
});
test(
  "two-qubit QAOA circuit on FlagQuantum",
  { skip: !process.env.TEST_FQ_PYTHON },
  async () => {
    const s = study();
    await investigate(s, io(s, true));
    const rows = bestPath(s);
    assert.equal(rows.length, 48);
    for (const {
      v: [g, b],
      y,
    } of rows)
      assert.ok(Math.abs(y - (1 + Math.sin(g) * Math.sin(4 * b)) / 2) < 1e-5);
    console.log(optimizationSummary(s));
    assert.ok(rows.at(-1).best.y > 0.99);
  },
);
