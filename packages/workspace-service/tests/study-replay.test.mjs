import assert from "node:assert/strict";
import test from "node:test";
import {
  comparePoints,
  environment,
  replayStudy,
  replayRequest,
  overview,
} from "../study-replay.mts";
import { researchSource } from "../../../apps/web/src/state/research.ts";
const code = "reset(1)\nh(0)\nemit('p',0,probabilities()[0])";
const p = { x: 0, y: 0.5, metric: "p" };
const record = (id, point = p) => ({
  id,
  source: researchSource(code),
  status: "completed",
  runtime: {
    python: "3.12",
    sdk_version: "0.4.0",
    environment_manifest: { packages: { torch: "2.10" } },
  },
  logs: [{ text: "FQ_STUDY " + JSON.stringify([point]) }],
});
const trial = { code, points: [p], id: "first" };
const parent = {
  id: "a".repeat(32),
  status: "completed",
  study: {
    group: "aaaaaaaa",
    goal: "test",
    trials: [trial, { error: "failed", points: [] }],
    link: {
      group: "bbbbbbbb",
      goal: "baseline",
      mode: "branch",
      trials: [{ ...trial, id: "baseline" }],
    },
  },
};
const io = {
  read: async (id) => record(id),
  run: async () => record("new"),
  show() {},
  checkpoint() {},
};
const fresh = () => ({ group: "cccccccc", trials: [] });
test("absolute tolerance and mismatching measurements", () => {
  assert.equal(comparePoints([{ ...p, y: 0 }], [{ ...p, y: 1e-6 }]).matched, 1);
  const diff = comparePoints([p], [{ ...p, y: 0.500002 }]);
  assert.ok(diff.maximum > 1e-6);
  assert.equal(diff.differences.length, 1);
  for (const after of [
    [],
    [{ ...p, x: 0.1 }],
    [{ ...p, metric: "other" }],
    [{ ...p, y: NaN }],
  ]) {
    const result = comparePoints([p], after);
    assert.equal(result.maximum, null);
    assert.equal(result.differences.length, 1);
  }
  assert.equal(comparePoints([p], [p, p]).differences.length, 1);
});
test("verified replay includes baselines and preserves originals across pause", async () => {
  const before = JSON.stringify(parent);
  const s = fresh();
  assert.equal(replayRequest(parent).limits.rounds, 2);
  await assert.rejects(
    replayStudy(s, parent, {
      ...io,
      checkpoint() {
        if (s.trials.length) throw Error("pause");
      },
    }),
    /pause/,
  );
  assert.equal(overview(s.replay).verdict, "Incomplete");
  const result = await replayStudy(s, parent, {
    ...io,
    run: async () => record("second"),
  });
  assert.equal(result.verdict, "Reproduced");
  assert.equal(result.matched, 2);
  assert.deepEqual(
    s.replay.rounds.map((r) => r.original),
    ["first", "baseline"],
  );
  assert.deepEqual(s.replay.excluded, ["aaaaaaaa-R2"]);
  assert.equal(JSON.stringify(parent), before);
});
test("versions, execution failures and mismatches cannot yield a verified verdict", async () => {
  assert.equal(environment({}, {}), "Unknown");
  for (const [change, expected] of [
    [(r) => delete r.runtime, "Values match · environment unknown"],
    [
      (r) => (r.runtime.environment_manifest.packages.torch = "2.9"),
      "Values match · environment changed",
    ],
    [(r) => (r.status = "failed"), "Execution failed"],
    [(r) => (r.logs = record("x", { ...p, y: 0 }).logs), "Differences found"],
  ]) {
    const result = await replayStudy(fresh(), parent, {
      ...io,
      run: async () => {
        const r = record("new");
        change(r);
        return r;
      },
    });
    assert.equal(result.verdict, expected);
  }
});
test("fail closed before executing any round if an archive is missing or changed", async () => {
  for (const read of [
    async () => {
      throw Error("missing");
    },
    async (id) =>
      id === "first" ? record(id) : { ...record(id), source: "changed" },
  ]) {
    let ran = false;
    await assert.rejects(
      replayStudy(fresh(), parent, {
        ...io,
        read,
        run: async () => {
          ran = true;
        },
      }),
      /archive|mismatch/,
    );
    assert.equal(ran, false);
  }
  assert.throws(() => replayRequest({ ...parent, status: "running" }));
});
