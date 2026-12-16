// One private Unix listener per SSH terminal. Only this process reads provider secrets.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { externalProviders } from "./providers.mjs";

const endpoints = new Map([
  ["openai-responses", "/responses"],
  ["openai-completions", "/chat/completions"],
  ["anthropic-messages", "/messages"],
]);

export function providerEndpoint(api, base) {
  if (api === "anthropic-messages" && new URL(base).pathname === "/")
    return base + "/v1/messages";
  return base + endpoints.get(api);
}

export async function resolveModel({ agent, route, model }) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  let config = {};
  try {
    config = JSON.parse(
      await readFile(join(root, ".flagqai/shared-service.json"), "utf8"),
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const env = { ...config, ...process.env };
  const home = join(homedir(), ".flagqai");
  let provider;
  if (agent === "codex") {
    const dir = resolve(
      root,
      env.FQ_EXTERNAL_PROVIDER_DIRECTORY || join(home, "web-agent-providers"),
    );
    provider = await externalProviders("codex", dir).get(route);
  } else if (agent === "dsh") {
    const cli = resolve(
      root,
      env.FLAGQAI_CLI_RUNTIME_ROOT || join(home, "cli"),
    );
    const yaml = createRequire(join(cli, "runtime/package.json"))("yaml");
    const read = async (f) =>
      yaml.parse(await readFile(join(cli, "dsh", f), "utf8"));
    const patch = await read("profiles/flagqai/cordis.patch.yml");
    const providers = patch.find((p) => p.id === "llm-pi-ai")?.config
      ?.providers;
    if (!providers || !Object.hasOwn(providers, route)) throw Error("provider");
    const p = providers[route];
    const refs = (await read(".credentials.yaml")).refs;
    if (!refs || !Object.hasOwn(refs, p.apiKeyEnv)) throw Error("credential");
    provider = {
      ...p,
      apiKey: refs[p.apiKeyEnv],
      models: p.models.map((m) => m.id ?? m),
    };
  }
  if (
    !provider?.models.includes(model) ||
    !endpoints.has(provider.api) ||
    typeof provider.apiKey !== "string" ||
    !provider.apiKey
  )
    throw Error("model");
  const url = new URL(provider.baseURL);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error("url");
  return {
    model,
    api: provider.api,
    key: provider.apiKey,
    base: url.href.replace(/\/+$/, ""),
  };
}

// Keep a suffix across chunks so even a split, reflected credential is never echoed.
function guard(secret) {
  const key = Buffer.from(secret);
  let tail = Buffer.alloc(0);
  return new Transform({
    transform(chunk, _, done) {
      const bytes = Buffer.concat([tail, chunk]);
      if (bytes.includes(key)) return done(Error("credential reflection"));
      let n = Math.min(key.length - 1, bytes.length);
      while (n && !bytes.subarray(-n).equals(key.subarray(0, n))) n--;
      tail = bytes.subarray(bytes.length - n);
      done(null, bytes.subarray(0, bytes.length - n));
    },
    flush(done) {
      done(null, tail);
    },
  });
}

export function relay({ model, api, key, base }, token, request = fetch) {
  const endpoint = endpoints.get(api);
  let active = 0;
  const server = createServer(async (req, res) => {
    const fail = (status) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        Connection: "close",
      });
      res.end(
        '{"error":{"message":"Local model relay rejected or failed the request."}}',
      );
    };
    if (
      req.headers.authorization !== "Bearer " + token &&
      req.headers["x-api-key"] !== token
    )
      return fail(401);
    if (
      !endpoint ||
      req.method !== "POST" ||
      req.url?.split("?")[0] !== "/v1" + endpoint
    )
      return fail(403);
    if (active >= 4) return fail(429);
    active++;
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        if ((length += chunk.length) > 8 * 1024 * 1024) return fail(413);
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (body?.model !== model) return fail(403);
      const auth =
        api === "anthropic-messages"
          ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
          : { Authorization: "Bearer " + key };
      const upstream = await request(providerEndpoint(api, base), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(300000),
        ]),
        headers: {
          ...auth,
          "Content-Type": "application/json",
          Accept: body.stream ? "text/event-stream" : "application/json",
        },
        body: JSON.stringify(body),
      });
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel();
        return fail(upstream.status >= 400 ? upstream.status : 502);
      }
      res.writeHead(200, {
        "Content-Type": upstream.headers
          .get("content-type")
          ?.includes("text/event-stream")
          ? "text/event-stream"
          : "application/json",
        "Cache-Control": "no-store",
      });
      await pipeline(Readable.fromWeb(upstream.body), guard(key), res);
    } catch {
      if (!res.headersSent) fail(502);
      else res.destroy();
    } finally {
      active--;
    }
  });
  server.maxConnections = 12;
  return server;
}

async function main() {
  const config = await resolveModel(JSON.parse(process.argv[3]));
  const token = randomBytes(32).toString("hex");
  const server = relay(config, token);
  server.listen(process.argv[2]);
  await once(server, "listening");
  process.stdout.write(JSON.stringify({ token, api: config.api }) + "\n");
  process.stdin.on("end", () => process.exit(0)).resume();
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => process.exit(1));
