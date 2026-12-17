import test from "node:test";
import assert from "node:assert/strict";
import {
  prepareStudy,
  project,
  notebook,
  markdown,
} from "../src/state/study-export.ts";
import { exportFile } from "../src/state/study-files.ts";
import { researchSource } from "../src/state/research.ts";
import { spawnSync } from "node:child_process";
const points = [{ x: 0, y: 0.5, metric: "P" }],
  code = "reset(1)\nh(0)\nemit('P',0,probabilities()[0])";
const trial = { code, points, id: "run" };
const study = {
  group: "abcdef01",
  goal: "<img> 实验",
  analysis: "分析",
  trials: [trial, { error: "failed", points: [] }],
};
const load = async (id) => ({
  id,
  status: "completed",
  source: researchSource(code),
  logs: [{ text: "FQ_STUDY " + JSON.stringify(points) }],
  runtime: {
    sdk_version: "0.4.0",
    cwd: "private-path",
    environment_manifest: {
      packages: { torch: "2.10.0", matplotlib: "3.11.2" },
    },
  },
});
test("offline study files preserve measurements, omit failed code and local paths", async () => {
  const b = await prepareStudy(study, load),
    files = project(b);
  assert.match(markdown(b), /data:image\/svg/);
  assert.ok(!markdown(b).includes("<img>"));
  assert.ok(!JSON.stringify(files).includes("private-path"));
  assert.ok(!files["rounds/abcdef01-R2.py"]);
  assert.equal(files["rounds/abcdef01-R1.py"], researchSource(code));
  assert.match(files["requirements.txt"], /flagquantum==0.4.0/);
  const nb = JSON.parse(notebook(b));
  assert.equal(nb.nbformat, 4);
  const zip = await exportFile(b, "zip");
  const result = spawnSync(
    "python3",
    [
      "-c",
      `import io, sys, json, zipfile
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None
assert json.loads(z.read('recorded.json'))[0]['points'][0]['y']==.5
for path in z.namelist():
 if path.endswith('.py'):compile(z.read(path),path,'exec')`,
    ],
    { input: zip.data },
  );
  assert.equal(result.status, 0, result.stderr.toString());
});
test("questions retain comparison sources and axes even without a new run", async () => {
  const b = await prepareStudy(
    {
      ...study,
      trials: [],
      link: {
        group: "12345678",
        goal: "原实验",
        mode: "ask",
        trials: [trial],
        comparison: { group: "11111111", trials: [trial] },
      },
    },
    load,
  );
  assert.equal(b.rows.length, 2);
  assert.ok(project(b)["rounds/11111111-R1.py"]);
});
test("reject tampered snapshots and disclose unavailable versions", async () => {
  await assert.rejects(
    prepareStudy(study, async (id) => ({
      ...(await load(id)),
      source: "wrong",
    })),
    /mismatch/,
  );
  const b = await prepareStudy(study, async () => {
    throw Error("unavailable");
  });
  assert.match(b.limitations, /unavailable/);
  assert.equal(
    project(b)["requirements.txt"],
    "flagquantum\ntorch\nmatplotlib\n",
  );
});

import { prepareReport, reportDocument } from "../src/state/study-report.ts";
test("comparison exports both verified programs, inline figures and only aligned deltas", async () => {
  const report = await prepareReport(
    {
      ...study,
      group: "1234",
      analysis: "</article><script>alert(1)</script>",
    },
    load,
    study,
  );
  const html = reportDocument(report);
  assert.equal(html.match(/<svg /g).length, 2);
  assert.doesNotMatch(html, /<script>|private-path/);
  assert.match(html, /1 common points · max \|Δy\| 0/);
  for (const fmt of ["md", "html"]) {
    const file = await exportFile(report, fmt);
    assert.equal(file.name, "FlagQAI-abcdef01-vs-1234." + fmt);
    const text = new TextDecoder().decode(file.data);
    assert.match(text, /No replay recorded/);
    assert.equal(text.split("reset(1)").length, 3);
    assert.doesNotMatch(text, /<script>/);
  }
});
test("comparison preserves different axes and rejects altered baseline runs", async () => {
  const report = await prepareReport(
    { ...study, chart: { kind: "line", x: "time", y: "P" } },
    load,
    { ...study, group: "1234", chart: { kind: "line", x: "noise", y: "P" } },
  );
  assert.match(reportDocument(report), /No directly comparable/);
  await assert.rejects(
    prepareReport(study, load, {
      ...study,
      group: "1234",
      trials: [{ ...trial, code: "reset(2)" }],
    }),
    /Archive mismatch/,
  );
});
