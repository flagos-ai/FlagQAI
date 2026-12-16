import test from "node:test";
import assert from "node:assert/strict";
import {
  savedPlans,
  planMetrics,
  compareModules,
} from "../src/state/synthesis-comparison.ts";

test("plan selection checks the entire model, inputs and wrapper, keeping the newest run", () => {
  const settings = {
    size: 4,
    objective: "width",
    line: false,
    width: 16,
    depth: "",
    basis: false,
  };
  const build = (s) => `SIZE = ${s.size}
qft(x)
program = synth.synthesize(
    main,
    objective="${s.objective}",
    topology=${s.line ? '"line"' : "None"},
    max_qubits=${s.width},${s.depth ? "\n    max_depth=" + s.depth + "," : ""}
)`;
  const alt = { ...settings, objective: "depth", line: true, depth: "42" };
  const snapshot = (source, id) => ({
    id,
    origin: { language: "python", source },
  });
  const src = build(settings);
  const plans = savedPlans(
    [
      snapshot(build(alt), 1),
      snapshot(src, 2),
      snapshot(build(alt), 3),
      snapshot(build({ ...settings, size: 5 }), 4),
      snapshot(src.replace("qft", "other"), 5),
      snapshot(src + "\nrun()", 6),
    ],
    settings,
    build,
  );
  assert.deepEqual(
    plans.map((p) => p.program.id),
    [1, 2],
  );
  assert.deepEqual(plans[0].settings, alt);
});

test("compare compiler sites across runs and detect rewiring with equal costs", () => {
  const compiled = (id, wires) => ({
    synthesis_sources: [{ id, line: 4, column: 5, operation: "qft" }],
    instructions: [{ name: "cx", wires, source_ids: [id] }],
  });
  const a = compiled("a", [0, 1]);
  const b = compiled("b", [0, 1]);
  assert.deepEqual(
    compareModules(a, b, "qft(x)", 3).map((r) => r.changed),
    [false],
  );
  assert.deepEqual(
    compareModules(a, compiled("c", [1, 0]), "qft(x)", 3).map((r) => r.changed),
    [true],
  );
  assert.equal(planMetrics(a).routing, null);
  assert.equal(
    planMetrics({ ...a, synthesis_logical: a.instructions }).routing,
    0,
  );
  assert.deepEqual(compareModules(a, { instructions: [] }, "qft(x)", 3), []);
});
