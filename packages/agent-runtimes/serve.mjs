import { access, realpath, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { createRequire } from "node:module";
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
const readyDir = process.argv[2] === "--ready-dir" && process.argv[3];
const port = Number(process.env.FQ_EXTERNAL_AGENT_PORT);
if (!Number.isInteger(port) || port < (readyDir ? 0 : 1) || port > 65535) throw new Error("Set FQ_EXTERNAL_AGENT_PORT to a loopback port.");

async function executable(name, explicit) {
  const candidates = explicit ? [explicit] :
    (process.env.PATH ?? "").split(delimiter).filter(isAbsolute).map(folder => resolve(folder, name));
  for (const candidate of candidates) {
    try { await access(candidate, constants.X_OK); if ((await stat(candidate)).isFile()) return candidate; } catch { /* Try the next candidate. */ }
  }
}

async function claudeSdk() {
  if (process.env.FQ_CLAUDE_SDK) return import(pathToFileURL(process.env.FQ_CLAUDE_SDK).href);
  const fromWeb = createRequire(join(root, "apps/web/package.json"));
  const name = "@anthropic-ai/claude-agent-sdk/core";
  let entry;
  try { entry = fromWeb.resolve(name); }
  catch { return import(name); }
  return import(pathToFileURL(entry).href);
}

const [codex, claude, quantum] = await Promise.all([
  executable("codex", process.env.FQ_CODEX_EXECUTABLE),
  executable("claude", process.env.FQ_CLAUDE_EXECUTABLE),
  executable("flagquantum-mcp-server", process.env.FQ_FLAGQUANTUM_MCP),
]);
const sdk = claude ? await claudeSdk().catch(() => null) : null;
if (claude && !sdk?.query) console.warn("Claude Code SDK unavailable. Run pnpm web:install or set FQ_CLAUDE_SDK.");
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
    request.headers.host === `127.0.0.1:${server.address().port}`,
  onError: error => console.error(error?.code || error?.name || "External Agent error"),
});
const address = await server.listen();
if (readyDir) {
  await writeFile(join(readyDir, `ready-${address.port}`), "", { flag: "wx", mode: 0o600 });
}
console.log(`FlagQAI external Agent service at http://127.0.0.1:${address.port}`);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  void server.close().catch(() => { process.exitCode = 1; });
});
