import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { followupRequest, resolveReference, reference } from "../followup.mts";
import { studyPlot } from "../../../apps/web/src/state/studio.ts";
const parent = {
  id: "a".repeat(32),
  status: "completed",
  backend: "dsh",
  study: {
    group: "aaaaaaaa",
    goal: "noise",
    trials: [
      { code: "reset(2)", points: [{ metric: "noise", x: 0.1, y: 0.82 }] },
    ],
  },
};
const client = {
  openSession: async () => ({
    id: "new",
    backendId: "dsh",
    sessionId: "native",
  }),
};
test("reject unconfirmed or malformed sources", async () => {
  assert.throws(() => reference({ ...parent, status: "paused" }, "ask"));
  await assert.rejects(followupRequest(client, "", parent, "ask", " "));
  const { prompt } = await followupRequest(
    client,
    "",
    parent,
    "branch",
    "test",
  );
  assert.ok(!prompt.includes("reset"));
  await assert.rejects(
    resolveReference(prompt, async () => ({ ...parent, id: "other" })),
  );
  assert.equal(
    await resolveReference("ordinary research", assert.fail),
    undefined,
  );
});
for (const mode of ["branch", "ask"])
  test("background worker " + mode, async () => {
    const before = JSON.stringify(parent);
    const body = await followupRequest(
      client,
      "/fixture",
      parent,
      mode,
      "compare",
      "p=0.1",
    );
    const task = {
      ...body,
      elapsed: 0,
      study: {
        goal: body.goal,
        limits: body.limits,
        group: "bbbbbbbb",
        trials: [],
        reason: "",
        used: 0,
      },
    };
    const file = (name) => fileURLToPath(new URL(name, import.meta.url));
    const result = spawnSync(
      process.execPath,
      ["--import", file("./mock-transport.mjs"), file("../study.mjs"), "1234"],
      {
        encoding: "utf8",
        timeout: 30000,
        input: JSON.stringify({ task, cwd: "/fixture" }) + "\n",
        env: {
          ...process.env,
          FOLLOWUP_FIXTURE: JSON.stringify({ parent, mode }),
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const final = JSON.parse(result.stdout.trim().split("\n").at(-1));
    assert.equal(final.status, "completed", final.label);
    assert.equal(final.study.link.id, parent.id);
    assert.equal(JSON.stringify(parent), before);
    const plot = studyPlot(final.study);
    assert.equal(plot.series.at(-1).points[0].y, 0.82);
    if (mode === "ask") {
      assert.equal(final.study.trials.length, 0);
      assert.equal(final.study.analysis, "Observed 0.82");
      assert.equal(
        reference({ ...parent, study: final.study }, "branch").trials[0].code,
        "reset(2)",
      );
    } else {
      assert.equal(plot.series.length, 2);
      assert.ok(Math.abs(plot.series[0].points[0].y - 0.68) < 1e-6);
      assert.equal(plot.x, "p");
    }
  });

test("Questions retain both sets of data through follow-up questions", () => {
  const study = {
    ...parent.study,
    group: "bbbbbbbb",
    link: reference(parent, "branch"),
    trials: [{ points: [{ metric: "noise", x: 0.2, y: 0.68 }], code: "x(0)" }],
  };
  const question = {
    goal: "why",
    group: "cccccccc",
    trials: [],
    link: reference({ ...parent, study }, "ask"),
  };
  const next = reference({ ...parent, study: question }, "ask");
  assert.deepEqual(
    studyPlot({ ...question, link: next }).series.map((s) => s.name),
    ["bbbbbbbb · R1 · noise", "aaaaaaaa · R1 · noise"],
  );
  assert.equal(
    reference({ ...parent, study: question }, "branch").trials.length,
    1,
  );
});
