import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  investigate,
  proposal,
  reportHTML,
  defaults,
  researchSource,
  collect,
} from "../src/state/research.ts";
const study = () => ({
  goal: "<script>bad()</script>",
  limits: { ...defaults },
  trials: [],
  used: 0,
  group: "test",
});
const code =
  "plan\n```python\nreset(2)\nh(0)\ncx(0,1)\nemit('cut',0,cut([(0,1)],0))\n```";
const fake = {
  check() {},
  show() {},
  async run(source) {
    return {
      source,
      id: "run",
      status: "completed",
      logs: [{ text: 'FQ_STUDY [{"metric":"cut","x":0,"y":0}]' }],
    };
  },
};
test("repair and stop with measured evidence", async () => {
  const s = study(),
    prompts = [],
    answers = [code.replace("h(0)", "h(3)"), code, "STOP sufficient", "report"];
  await investigate(s, {
    ...fake,
    ask: async (p) => {
      prompts.push(p);
      return answers.shift();
    },
    run: async (source) =>
      source.includes("h(3)")
        ? { source, status: "failed", logs: [{ text: "Invalid qubit" }] }
        : fake.run(source),
  });
  assert.match(prompts[1], /Invalid qubit/);
  assert.match(prompts[2], /"y":0/);
  assert.equal(s.analysis, "report");
  assert.equal(s.trials.length, 2);
  assert.equal(s.reason, "sufficient");
  assert.ok(!reportHTML(s).includes("<script>"));
});
test("no turn above budget", async () => {
  const s = study();
  s.limits.tokens = 5;
  await investigate(s, { ...fake, ask: assert.fail });
  assert.equal(s.trials.length, 0);
  assert.match(s.reason, /token/);
});
test("failures consume rounds", async () => {
  const s = study();
  await investigate(s, { ...fake, ask: async () => "invalid" });
  assert.equal(s.trials.length, 4);
  assert.ok(s.trials.every((t) => t.error));
});
test("reject changed snapshot and malformed data", async () => {
  await assert.rejects(
    investigate(study(), {
      ...fake,
      ask: async () => code,
      run: async () => ({ source: "changed" }),
    }),
    /changed/,
  );
  assert.throws(() =>
    collect({ status: "completed", logs: [{ text: "FQ_STUDY [{}]" }] }),
  );
  assert.throws(() => proposal(code + "\n" + code));
});
test("block imports, attributes and unapproved calls before SDK load", () => {
  for (const bad of [
    "import os",
    "open('a')",
    "x.__class__",
    "exec('pass')",
    "_numeric(1)",
  ]) {
    const r = spawnSync("python3", ["-I", "-"], {
      input: researchSource(bad),
      encoding: "utf8",
    });
    assert.match(r.stderr, /ValueError: Unsupported/);
  }
});
test("only exact completed research snapshots are eligible for replay", async () => {
  const { recordedStudy } = await import("../src/state/research.ts");
  const source = researchSource(proposal(code).code);
  const run = await fake.run(source);
  assert.equal(recordedStudy(run).points.length, 1);
  assert.equal(
    recordedStudy({ ...run, source: source + "\nprint(1)" }),
    undefined,
  );
  assert.equal(recordedStudy({ ...run, status: "failed" }), undefined);
});
test("cancellation prevents simulation", async () => {
  let aborted = false;
  await assert.rejects(
    investigate(study(), {
      ...fake,
      ask: async () => {
        aborted = true;
        return code;
      },
      check() {
        if (aborted) throw Error("stopped");
      },
      run: assert.fail,
    }),
    /stopped/,
  );
});
test("checkpoint resume keeps evidence and does not execute finished code again", async () => {
  const s = study();
  s.limits.rounds = 1;
  await assert.rejects(
    investigate(s, {
      ...fake,
      ask: async () => code,
      checkpoint: () => {
        throw Error("paused");
      },
    }),
    /paused/,
  );
  const copy = structuredClone(s);
  await investigate(copy, {
    ...fake,
    ask: async (prompt) => {
      assert.match(prompt, /"y":0/);
      return "saved report";
    },
    run: assert.fail,
  });
  assert.equal(copy.trials.length, 1);
  assert.equal(copy.analysis, "saved report");
  assert.ok(copy.used > s.used);
});
test("pause on STOP resumes directly at report", async () => {
  const s = study();
  let n = 0;
  await assert.rejects(
    investigate(s, {
      ...fake,
      ask: async () => (++n === 1 ? code : "STOP enough"),
      checkpoint: () => {
        if (n === 2) throw Error("paused");
      },
    }),
    /paused/,
  );
  await investigate(s, {
    ...fake,
    ask: async (p) => {
      assert.match(p, /^Summarize/);
      return "done";
    },
    run: assert.fail,
  });
  assert.equal(s.reason, "enough");
  assert.equal(s.trials.length, 1);
});
