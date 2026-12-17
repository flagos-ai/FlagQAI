import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const specifications = {
  codex: { route: "openai", label: "OpenAI", api: "openai-responses", baseURL: "https://api.openai.com/v1" },
  claude: { route: "anthropic", label: "Anthropic", api: "anthropic-messages", baseURL: "https://api.anthropic.com" },
};

function invalid(message) {
  return Object.assign(new Error(message), { code: "provider_input" });
}

function validatedURL(value) {
  let url;
  try { url = new URL(value); } catch { throw invalid("Enter a valid HTTPS base URL."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
    throw invalid("Use HTTPS for remote endpoints. HTTP is supported on loopback.");
  if (url.username || url.password || url.search || url.hash)
    throw invalid("Base URL cannot include a username, password, query string, or fragment.");
  if (/(^|\/)(?:sk-|key=|token=)/i.test(url.pathname))
    throw invalid("Enter credentials in the API key field.");
  return url.href.replace(/\/+$/, "");
}

export function externalProviders(backend, directory, request = fetch) {
  const preset = specifications[backend];
  const file = join(directory, backend + ".json");
  let write = Promise.resolve();

  async function read() {
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return { active: null, profiles: [] };
      throw error;
    }
  }

  function resolve(input, state) {
    if ((input.kind === "catalog") !== (input.route === preset.route))
      throw invalid("Select the built-in provider or give the custom endpoint a different name.");
    if (input.api && input.api !== preset.api) throw invalid("Select the API protocol supported by this Agent.");
    const baseURL = validatedURL(input.baseURL || (input.kind === "catalog" ? preset.baseURL : ""));
    const existing = state.profiles.find(item => item.route === input.route);
    const canReuse = existing?.baseURL === baseURL && existing.kind === input.kind;
    const apiKey = input.apiKey || (canReuse ? existing.apiKey : undefined);
    if (!apiKey && existing?.apiKey && !canReuse)
      throw invalid("Enter an API key for the changed endpoint. The old key stays with its endpoint.");
    return { kind: input.kind, route: input.route, baseURL, api: preset.api, apiKey };
  }

  function publicProfile({ kind, route, baseURL, api, apiKey, models }) {
    return { kind, route, baseURL, api, models, keyConfigured: Boolean(apiKey) };
  }

  return {
    async status() {
      const state = await read();
      const configured = [...state.profiles].sort((a, b) =>
        Number(b.route === state.active) - Number(a.route === state.active));
      return {
        ready: Boolean(state.active),
        active: state.active,
        catalog: [{ route: preset.route, label: preset.label }],
        configured: configured.map(publicProfile),
      };
    },
    async get(route) {
      const state = await read();
      const active = route === undefined ? state.active : route;
      const provider = state.profiles.find(item => item.route === active);
      if (typeof route === "string" && !provider) throw new Error("The session's provider is unavailable");
      return provider;
    },
    configure(input) {
      const operation = write.catch(() => undefined).then(async () => {
        const state = await read();
        const provider = { ...resolve(input, state), models: input.models };
        if (provider.kind === "catalog" && !provider.apiKey) throw invalid("Enter an API key for this provider.");
        const next = { active: provider.route, profiles: [
          ...state.profiles.filter(item => item.route !== provider.route), provider,
        ] };
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const temporary = file + "." + randomUUID();
        try {
          await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: "wx", flush: true });
          await rename(temporary, file);
        } finally { await rm(temporary, { force: true }); }
        return { route: provider.route, model: provider.models[0], keyConfigured: Boolean(provider.apiKey) };
      });
      write = operation;
      return operation;
    },
    async discover(input) {
      const provider = resolve(input, await read());
      const base = backend === "claude" && !provider.baseURL.endsWith("/v1")
        ? provider.baseURL + "/v1" : provider.baseURL;
      const headers = { accept: "application/json" };
      if (backend === "claude") headers["anthropic-version"] = "2023-06-01";
      if (provider.apiKey) {
        if (backend === "claude" && provider.kind === "catalog") headers["x-api-key"] = provider.apiKey;
        else headers.authorization = "Bearer " + provider.apiKey;
      }
      const response = await request(base + "/models", {
        headers, redirect: "error", signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw Object.assign(new Error("Model discovery failed"), { status: response.status });
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 1024 * 1024) throw new Error("Model list is too large");
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks).toString("utf8")).data;
      if (!Array.isArray(data)) throw new Error("Invalid model list");
      return [...new Map(data.filter(item => typeof item?.id === "string" && item.id.trim())
        .map(item => [item.id, { id: item.id, ...(typeof item.display_name === "string" ? { name: item.display_name } : {}) }])).values()];
    },
  };
}
