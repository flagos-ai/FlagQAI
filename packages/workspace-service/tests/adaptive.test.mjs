import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { optimization, standard, invalid } from "../adaptive.mts";
import { defaults, investigate } from "../../../apps/web/src/state/research.ts";
import { prepareStudy } from "../../../apps/web/src/state/study-export.ts";
const study = (opts = {}) => ({
  group: "abc",
  goal: "Optimize probability",
  limits: { ...defaults, optimize: { ...standard, upper: 4, ...opts } },
  trials: [],
  used: 0,
});
function io(s, fn) {
  return {
    show() {},
    check() {},
    async ask(prompt, rules) {
      if (prompt.startsWith("Summarize")) return "report";
      assert.match(rules, /single score/);
      return "plan\n```python\nreset(1)\nry(0,theta)\nemit('score',theta,probabilities()[1])\n```";
    },
    async run(source) {
      const t = s.trials.at(-1);
      return {
        id: "run",
        source,
        status: "completed",
        logs: [
          {
            text:
              "FQ_STUDY " +
              JSON.stringify(
                t.grid.map((x) => ({ metric: "score", x, y: fn(x) })),
              ),
          },
        ],
      };
    },
  };
}
test("max target reached after zoom, with immutable body and unique points", async () => {
  const s = study({ target: 0.9999 });
  await investigate(
    s,
    io(s, (x) => 1 - (x - 1.2) ** 2),
  );
  assert.equal(s.reason, "Target reached");
  assert.equal(s.trials.length, 2);
  assert.equal(optimization(s).best.x, 1.2);
  assert.equal(new Set(s.trials.flatMap((t) => t.grid)).size, 17);
  assert.equal(s.trials[1].body, s.trials[0].body);
  assert.match(
    (await prepareStudy(s, async () => undefined)).parameters,
    /Target reached/,
  );
});
test("minimize with zero target, exact threshold and boundary", async () => {
  const s = study({ direction: "min", target: 0 });
  await investigate(
    s,
    io(s, (x) => x),
  );
  assert.equal(s.trials.length, 1);
  assert.equal(optimization(s).best.x, 0);
});
test("resuming a plateau preserves patience and ignores failed attempts", async () => {
  const s = study();
  s.trials.push({ error: "syntax", points: [] });
  const pause = io(s, () => 2);
  await assert.rejects(
    investigate(s, {
      ...pause,
      checkpoint() {
        throw Error("Paused");
      },
    }),
    /Paused/,
  );
  const copy = structuredClone(s);
  await investigate(
    copy,
    io(copy, () => 2),
  );
  assert.equal(copy.trials.length, 4);
  assert.match(copy.reason, /Plateau/);
});
test("wrong score or coordinate cannot become a best result", async () => {
  const s = study();
  s.limits.rounds = 1;
  await investigate(s, {
    ...io(s),
    async run(source) {
      return {
        source,
        status: "completed",
        logs: [{ text: 'FQ_STUDY [{"metric":"wrong","x":0,"y":9}]' }],
      };
    },
  });
  assert.match(s.trials[0].error, /exactly one score/);
  assert.equal(optimization(s).best, undefined);
});
test("bounds, patience, tolerance, launch budget and round cap", async () => {
  for (const opts of [
    { upper: 0 },
    { patience: 1.5 },
    { target: Infinity },
    { tolerance: -1 },
  ])
    assert.ok(invalid({ ...standard, ...opts }));
  const s = study();
  s.limits.rounds = 1;
  await investigate(
    s,
    io(s, (x) => x),
  );
  assert.equal(s.reason, "Round limit");
  const t = study();
  t.used = defaults.tokens;
  await investigate(
    t,
    io(t, (x) => x),
  );
  assert.equal(t.reason, "Estimated token limit");
  assert.equal(t.trials.length, 0);
});
for (const backend of ["dsh", "codex"])
  test("worker adaptive strategy · " + backend, () => {
    const s = study({ target: 0.99999 });
    const file = (n) => fileURLToPath(new URL(n, import.meta.url));
    const task = {
      session: "new",
      native: "native",
      backend,
      elapsed: 0,
      prompt: s.goal,
      study: s,
    };
    const result = spawnSync(
      process.execPath,
      ["--import", file("./mock-transport.mjs"), file("../study.mjs"), "1234"],
      {
        encoding: "utf8",
        timeout: 60000,
        input: JSON.stringify({ task, cwd: "/fixture" }) + "\n",
        env: {
          ...process.env,
          FOLLOWUP_FIXTURE: JSON.stringify({
            parent: {},
            backend,
            mode: "adaptive",
          }),
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const last = JSON.parse(result.stdout.trim().split("\n").at(-1));
    assert.equal(last.status, "completed", last.label);
    assert.equal(last.study.reason, "Target reached");
    assert.equal(last.study.trials.length, 3);
    const { best } = optimization(last.study);
    assert.ok(Math.abs(best.x - 3.14) < 1e-10);
    assert.ok(best.y >= 0.99999);
    console.log(backend, last.study.reason, best);
  });

import { studyCLI } from "../study-cli.mjs";
test("CLI validates before starting a session and submits shared settings", async (t) => {
  let submitted,
    opens = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/studies/library") return Response.json([]);
    const body = JSON.parse(init.body);
    if (path === "/v1/sessions") {
      opens++;
      return Response.json(
        {
          session: {
            backendId: body.backendId,
            id: "new",
            sessionId: "native",
          },
        },
        { status: 201 },
      );
    }
    assert.equal(path, "/api/studies");
    submitted = body;
    return Response.json({ id: "abc", status: "running" });
  });
  const run = (...args) =>
    studyCLI({ url: "http://127.0.0.1:4187", cwd: "/fixture" }, [
      "optimize",
      "codex",
      "min",
      "-1",
      "1",
      "Minimize P",
      ...args,
    ]);
  await assert.rejects(run("--rounds", "11"), /rounds/);
  await assert.rejects(run("--target", "NaN"), /number/);
  assert.equal(opens, 0);
  await run(
    "--rounds",
    "5",
    "--target",
    "0",
    "--tolerance",
    "0.03",
    "--patience",
    "3",
  );
  assert.equal(opens, 1);
  assert.equal(submitted.backend, "codex");
  assert.deepEqual(submitted.limits, {
    ...defaults,
    rounds: 5,
    optimize: {
      lower: -1,
      upper: 1,
      direction: "min",
      target: 0,
      tolerance: 0.03,
      patience: 3,
    },
  });

  await studyCLI({ url: "http://127.0.0.1:4187", cwd: "/fixture" }, [
    "optimize",
    "dsh",
    "max",
    "gamma:0:3.14,beta:0:1.57",
    "QAOA",
    "--method",
    "random",
    "--seed",
    "13",
  ]);
  assert.equal(submitted.limits.optimize.joint.axes[1].name, "beta");
  assert.equal(submitted.limits.optimize.joint.seed, 13);
  assert.equal(submitted.limits.optimize.joint.method, "random");
});
