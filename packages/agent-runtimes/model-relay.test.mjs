import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { relay } from "./model-relay.mjs";

for (const [api, path] of [
  ["openai-responses", "/responses"],
  ["openai-completions", "/chat/completions"],
  ["anthropic-messages", "/messages"],
]) {
  test(
    "fixed upstream, credential isolation and lifetime for " + api,
    async (t) => {
      const key = "private-value",
        token = "tab-grant",
        base = "https://provider.invalid/v1";
      let seen;
      const server = relay(
        { model: "approved", key, base, api },
        token,
        async (url, init) => {
          seen = { url, init };
          if (JSON.parse(init.body).fail)
            return new Response(key, {
              status: 401,
              headers: { "set-cookie": key },
            });
          return new Response("data: ok\n\n", {
            headers: { "content-type": "text/event-stream", "x-private": key },
          });
        },
      );
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => server.close());
      const origin = "http://127.0.0.1:" + server.address().port + "/v1";
      const send = (
        suffix = path,
        model = "approved",
        auth = token,
        fail = false,
      ) =>
        fetch(origin + suffix, {
          method: "POST",
          headers: { authorization: "Bearer " + auth, "x-user": "ignored" },
          body: JSON.stringify({ model, stream: true, fail }),
        });
      assert.equal((await send(path, "approved", "wrong")).status, 401);
      assert.equal((await send("/other")).status, 403);
      assert.equal((await send(path, "different")).status, 403);
      assert.equal(seen, undefined);
      const r = await send();
      assert.equal(await r.text(), "data: ok\n\n");
      assert.equal(r.headers.get("x-private"), null);
      assert.equal(seen.url, base + path);
      assert.equal(seen.init.redirect, "error");
      assert.equal(seen.init.headers["x-user"], undefined);
      assert.equal(
        seen.init.headers["x-api-key"] ||
          seen.init.headers.Authorization?.slice(7),
        key,
      );
      const e = await send(path, "approved", token, true);
      assert.equal(e.status, 401);
      assert.equal(e.headers.get("set-cookie"), null);
      assert.ok(!(await e.text()).includes(key));
      await new Promise((resolve) => server.close(resolve));
      await assert.rejects(send);
    },
  );
}

test("blocks successful responses that reflect credentials across chunks", async (t) => {
  const key = "test-secret-value";
  const server = relay(
    {
      model: "a",
      key,
      api: "openai-responses",
      base: "https://provider.invalid/v1",
    },
    "session",
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            for (const text of ["start test-se", "cret-value"])
              c.enqueue(Buffer.from(text));
            c.close();
          },
        }),
      ),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  let received = "";
  await assert.rejects(async () => {
    const res = await fetch(
      "http://127.0.0.1:" + server.address().port + "/v1/responses",
      {
        method: "POST",
        headers: { Authorization: "Bearer session" },
        body: JSON.stringify({ model: "a" }),
      },
    );
    for await (const chunk of res.body)
      received += Buffer.from(chunk).toString();
  });
  assert.ok(!received.includes(key));
});
