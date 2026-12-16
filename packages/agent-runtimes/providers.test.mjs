import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { externalProviders } from "./providers.mjs";
import { codexProviderLaunch } from "./codex.mjs";
import { claudeProviderOptions } from "./claude.mjs";

test("backend provider stores isolate credentials and only reuse them at their original endpoint", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flagqai-provider-test-"));
  const requests = [];
  const fixture = async (url, options) => {
    requests.push({ url, headers: options.headers, redirect: options.redirect });
    return Response.json({ data: [{ id: "model-a" }, { id: "model-b", display_name: "Model B" }] });
  };
  try {
    const codex = externalProviders("codex", directory, fixture);
    const claude = externalProviders("claude", directory, fixture);
    const profile = { route: "fixture", kind: "custom", baseURL: "https://gateway.invalid/v1/",
      api: "openai-responses", apiKey: "codex-fixture-key", models: ["model-a", "model-b"] };
    await codex.configure(profile);
    await claude.configure({ ...profile, api: "anthropic-messages", apiKey: "claude-fixture-key", models: ["model-b"] });
    assert.equal((await codex.get()).models[0], "model-a");
    assert.equal((await claude.get()).models[0], "model-b");
    assert.equal((await stat(join(directory, "codex.json"))).mode & 0o777, 0o600);
    const publicState = await codex.status();
    assert.equal(publicState.active, "fixture");
    assert.equal(publicState.configured[0].keyConfigured, true);
    assert.equal(JSON.stringify(publicState).includes("codex-fixture-key"), false);
    const { apiKey, ...withoutKey } = profile;
    assert.equal((await codex.discover(withoutKey)).length, 2);
    assert.deepEqual(requests[0], { url: "https://gateway.invalid/v1/models",
      headers: { accept: "application/json", authorization: "Bearer codex-fixture-key" }, redirect: "error" });
    await assert.rejects(codex.discover({ ...withoutKey, baseURL: "https://different.invalid/v1" }), /changed endpoint/);
    await assert.rejects(claude.configure(profile), /API protocol/);
    await codex.configure({ ...withoutKey, models: ["model-b"] });
    assert.equal((await codex.get()).apiKey, apiKey);
    assert.equal((await codex.get()).models[0], "model-b");

    const codexLaunch = codexProviderLaunch(await codex.get());
    assert.equal(codexLaunch.env.FLAGQAI_CODEX_PROVIDER_KEY, apiKey);
    assert(codexLaunch.args.includes('model="model-b"'));
    assert(codexLaunch.args.some(arg => arg.endsWith('.wire_api="responses"')));
    assert(!codexLaunch.args.join(" ").includes(apiKey));

    const claudeLaunch = claudeProviderOptions(await claude.get());
    assert.equal(claudeLaunch.env.ANTHROPIC_AUTH_TOKEN, "claude-fixture-key");
    assert.equal(claudeLaunch.env.ANTHROPIC_API_KEY, undefined);
    assert.equal(claudeLaunch.settings.env.ANTHROPIC_BASE_URL, "https://gateway.invalid");
    assert.equal(claudeLaunch.model, "model-b");
    assert(!JSON.stringify(claudeLaunch.settings).includes("claude-fixture-key"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("scoped provider HTTP routes save and read back only their own backend", async () => {
  const { createFlagQaiServer } = await import("../server/index.mjs");
  const directory = await mkdtemp(join(tmpdir(), "flagqai-provider-api-"));
  const storeFor = id => externalProviders(id, directory);
  const server = createFlagQaiServer({ port: 0, providerManagers: new Map([
    ["codex", storeFor("codex")], ["claude", storeFor("claude")],
  ]) });
  try {
    const { port } = await server.listen();
    const url = (id) => `http://127.0.0.1:${port}/v1/backends/${id}/providers`;
    for (const [id, api] of [["codex", "openai-responses"], ["claude", "anthropic-messages"]]) {
      const saved = await fetch(url(id), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ route: "fixture", kind: "custom", baseURL: "https://fixture.invalid/v1",
          api, apiKey: "fixture-key-" + id, models: [id + "-model"] }),
      });
      assert.equal(saved.status, 201);
      assert.equal((await saved.json()).provider.model, id + "-model");
    }
    for (const id of ["codex", "claude"]) {
      const state = await (await fetch(url(id))).json();
      assert.deepEqual(state.configured[0].models, [id + "-model"]);
      assert(!JSON.stringify(state).includes("fixture-key-"));
    }
  } finally {
    await server.close();
    await rm(directory, { recursive: true, force: true });
  }
});
