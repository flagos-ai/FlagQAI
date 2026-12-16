import test from "node:test";
import assert from "node:assert/strict";
import { probe } from "./provider-latency.mjs";
const saved = { base: "https://test.invalid", key: "private", model: "chosen" };
for (const [api, path, chunk] of [
  ["anthropic-messages", "/v1/messages", { delta: { text: "OK" } }],
  [
    "openai-completions",
    "/chat/completions",
    { choices: [{ delta: { content: "OK" } }] },
  ],
  [
    "openai-responses",
    "/responses",
    { type: "response.output_text.delta", delta: "OK" },
  ],
]) {
  test(api + " measures only visible output", async () => {
    const result = await probe({ ...saved, api }, async (url, init) => {
      assert.equal(url, saved.base + path);
      assert.equal(init.redirect, "error");
      assert.equal(JSON.parse(init.body).model, saved.model);
      assert.ok(!init.body.includes(saved.key));
      return new Response(
        'data: {"delta":{"thinking":"wait"}}\n\ndata: ' +
          JSON.stringify(chunk) +
          "\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      );
    });
    assert.ok(result.firstTextMs >= 0);
  });
}
test("do not echo provider error bodies", async () => {
  const result = await probe(
    { ...saved, api: "openai-completions" },
    async () => new Response(saved.key, { status: 403 }),
  );
  assert.deepEqual(result, { error: "HTTP 403" });
});
