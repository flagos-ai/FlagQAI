import { access, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createFlagQaiServer } from "../server/index.mjs";
import { externalBackend } from "./session.mjs";
import { externalProviders } from "./providers.mjs";
import { codexDriver } from "./codex.mjs";
import { claudeDriver } from "./claude.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cwd = await realpath(process.env.FQ_AGENT_CWD || root);
const port = Number(process.env.FQ_EXTERNAL_AGENT_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Set FQ_EXTERNAL_AGENT_PORT to a loopback port.");

async function executable(name, explicit) {
  const candidates = explicit ? [explicit] :
    (process.env.PATH ?? "").split(delimiter).filter(Boolean).map(folder => resolve(folder, name));
  for (const candidate of candidates) {
    try { await access(candidate, constants.X_OK); return candidate; } catch { /* Try the next candidate. */ }
  }
}

const [codex, claude, quantum, sdk] = await Promise.all([
  executable("codex", process.env.FQ_CODEX_EXECUTABLE),
  executable("claude", process.env.FQ_CLAUDE_EXECUTABLE),
  executable("flagquantum-mcp-server", process.env.FQ_FLAGQUANTUM_MCP),
  import(process.env.FQ_CLAUDE_SDK
    ? pathToFileURL(process.env.FQ_CLAUDE_SDK).href : "@anthropic-ai/claude-agent-sdk/core").catch(() => null),
]);
const projection = process.env.FQ_AGENT_SESSION_VIEW ??
  join(root, "apps/cli/lib/types/dsh-adapter/web-session-view.js");
const { createWebSessionView } = await import(pathToFileURL(projection).href);
const directory = join(dirname(resolve(process.env.FQ_DATABASE_PATH ||
  join(root, ".flagqai", "quantum-workspace", "jobs.sqlite3"))), "agent-sessions");
const runtimes = [codexDriver(codex, quantum, cwd), claudeDriver(claude, sdk, quantum)];
const providerDirectory = resolve(process.env.FQ_EXTERNAL_PROVIDER_DIRECTORY ||
  join(homedir(), ".flagqai", "web-agent-providers"));
const outside = relative(cwd, providerDirectory);
if (!(isAbsolute(outside) || outside === ".." || outside.startsWith(".." + sep)))
  throw new Error("Keep the external provider configuration outside the Agent workspace.");
const providerManagers = new Map(runtimes.map(runtime => [
  runtime.id, externalProviders(runtime.id, providerDirectory),
]));
const backends = new Map(runtimes.map(runtime => [
  runtime.id, externalBackend(runtime, directory, cwd, providerManagers.get(runtime.id)),
]));
const server = createFlagQaiServer({
  port,
  resourceIdPrefix: "ext-",
  backendHost: { cwd },
  registry: { ids: [...backends.keys()], load: async (id) => backends.get(id) },
  createSessionView(session) {
    const view = createWebSessionView(session);
    const withModel = (projection) => {
      const current = session.capabilities.models.current();
      return current ? { ...projection, model: current.model, provider: current.provider } : projection;
    };
    return {
      snapshot: () => withModel(view.snapshot()),
      apply: (events, meta) => withModel(view.apply(events, meta)),
    };
  },
  providerManagers,
  modelManager: {
    list: session => session.listModels(),
    async switch(session, selection) {
      await session.switchModel(selection);
      return session;
    },
  },
  messageDeliveryDirectory: join(directory, "delivery"),
  authorizeRequest: request =>
    request.headers.origin === undefined &&
    request.headers.host === `127.0.0.1:${port}`,
  onError: error => console.error(error?.code || error?.name || "External Agent error"),
});
await server.listen();
console.log(`FlagQAI external Agent service at http://127.0.0.1:${port}`);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  void server.close().catch(() => { process.exitCode = 1; });
});
