import test from "node:test";
import assert from "node:assert/strict";
import { installLocalRuntime, runtimeReport } from "../src/api/runtime.ts";

test("diagnostics are read-only, uncached and cancellable", async (t) => {
  const signal = new AbortController().signal;
  const report = { agent: "offline", freeMiB: 123 };
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/runtime");
    assert.deepEqual(options, { signal, cache: "no-store" });
    return Response.json(report);
  });
  assert.deepEqual(await runtimeReport(signal), report);
  assert.equal(fetch.mock.callCount(), 1);
});

test("local setup sends only confirmation and revision and rejects a failed check", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/runtime/local-setup");
    assert.equal(options.method, "POST");
    assert.equal(options.headers["X-FlagQAI-Workspace"], "local-setup");
    assert.deepEqual(JSON.parse(options.body), { confirmed: true, revision: 4 });
    return Response.json({ ok: false }, { status: 409 });
  });
  await assert.rejects(installLocalRuntime(4));
});
