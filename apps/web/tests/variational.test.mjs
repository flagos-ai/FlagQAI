import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePlan,
  parseDecision,
  parsePlans,
  refineSource,
  recordedSearch,
  variationalSource,
  searchReport,
} from "../src/state/variational.ts";
const plan = {
  algorithm: "qaoa",
  nodes: 3,
  edges: [
    [0, 1],
    [1, 2],
  ],
  depths: [1, 2],
  field: 1,
};
test("only validated graph and numerical options enter the Python script", () => {
  for (const patch of [
    { nodes: 13 },
    {
      edges: [
        [0, 1],
        [1, 0],
      ],
    },
    { edges: [[0, 0]] },
    { edges: [[0, 3]] },
    { depths: [5] },
    { algorithm: "python" },
    { field: "exec()" },
  ])
    assert.throws(() => variationalSource({ ...plan, ...patch }, 2048, 42));
  const parsed = parsePlan(
    "```json\n" +
      JSON.stringify({ ...plan, depths: [2, 1, 2], extra: "exec()" }) +
      "\n```",
  );
  assert.deepEqual(parsed, plan);
  assert.doesNotMatch(variationalSource(parsed, 2048, 42), /exec\(/);
});
for (const algorithm of ["qaoa", "vqe"])
  test(
    algorithm +
      " verifies archived evidence and optimizes in the correct direction",
    () => {
      const p = { ...plan, algorithm };
      const rows = [0, 1, 2].map((depth) => ({
        depth,
        score: depth,
        sampled: depth,
        angles: Array(depth).fill([0.1, 0.2]),
      }));
      const best = algorithm === "qaoa" ? 2 : 1;
      const run = {
        status: "completed",
        collection_status: "completed",
        experiments: ["baseline", "optimized", "optimized-x", "replay"].map(
          (id) => ({ id, filename: id + ".fqx", has_result: true }),
        ),
        logs: [
          { text: "VARIATIONAL_RE" },
          {
            text:
              "PORT=" + JSON.stringify({ rows, best, plan: p, replay: true }),
          },
        ],
      };
      assert.equal(searchReport(run, p).best.depth, best);
      assert.throws(() =>
        searchReport({ ...run, collection_status: "partial" }, p),
      );
      assert.throws(() =>
        searchReport({ ...run, experiments: run.experiments.slice(0, -1) }, p),
      );
      assert.throws(() => searchReport({ ...run, logs: [] }, p));
    },
  );
test("agent decisions and graph batches are bounded", () => {
  assert.equal(parseDecision('{"action":"stop"}'), null);
  assert.equal(parseDecision('{"action":"refine","step":0.04}'), 0.04);
  for (const step of [0, -1, 0.26, "0.1", null])
    assert.throws(() =>
      parseDecision(JSON.stringify({ action: "refine", step })),
    );
  assert.equal(parsePlans(JSON.stringify([plan, plan])).length, 2);
  assert.throws(() => parsePlans(JSON.stringify(Array(4).fill(plan))));
});
test("reproduction accepts only the recorded generator, including warm start", () => {
  const p = { ...plan, depths: [1] };
  const angles = [[0.5, 0.3]];
  const source = refineSource(p, 512, 0, { step: 0.025, angles });
  assert.match(source, /params = \[\[0.5,0.3\]\]/);
  assert.throws(() =>
    refineSource(p, 512, 0, { step: 0.01, angles: [["code", 0]] }),
  );
  const rows = [
    { depth: 0, score: 1, sampled: 1, angles: [] },
    { depth: 1, score: 1.5, sampled: 1.44, angles },
  ];
  const run = {
    source,
    status: "completed",
    collection_status: "completed",
    experiments: ["baseline", "optimized", "replay"].map((id) => ({
      id,
      filename: id + ".fqx",
      has_result: true,
    })),
    logs: [
      {
        text:
          "VARIATIONAL_REPORT=" +
          JSON.stringify({
            plan: p,
            rows,
            shots: 512,
            seed: 0,
            best: 1,
            replay: true,
          }),
      },
    ],
  };
  assert.equal(recordedSearch(run).best.score, 1.5);
  assert.equal(
    recordedSearch({ ...run, source: source + "print('changed')" }),
    undefined,
  );
});
