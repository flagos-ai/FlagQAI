import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
const configPath = join(root, ".flagqai", "shared-service.json");
const state = join(root, ".flagqai", "workspace-service");
const here = fileURLToPath(import.meta.url);

async function config() {
  let values = {};
  try { values = JSON.parse(await readFile(configPath, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const env = { FQ_PORT: "4187", FQ_HARNESS_PORT: "4197", FQ_EXTERNAL_AGENT_PORT: "4201",
    FQ_COMPUTE_TRANSPORT: "local", ...values, ...process.env };
  const ports = ["FQ_PORT", "FQ_HARNESS_PORT", "FQ_EXTERNAL_AGENT_PORT"].map(key => Number(env[key]));
  if (ports.some(port => !Number.isInteger(port) || port < 1 || port > 65535) || new Set(ports).size !== 3)
    throw new Error("Use three distinct local service ports.");
  const cwd = await realpath(env.FQ_AGENT_CWD || root);
  env.FQ_AGENT_CWD = cwd;
  env.FQ_STUDY_NODE = process.execPath;
  const managed = resolve(env.FLAGQAI_CLI_RUNTIME_ROOT || join(homedir(), ".flagqai", "cli"));
  const profile = join(managed, "dsh", "profiles", "flagqai", "node_modules", "@flagqai", "cli");
  env.FQ_AGENT_SESSION_VIEW ||= join(profile, "lib", "types", "dsh-adapter", "web-session-view.js");
  const quantum = join(managed, "quantum-bin", "flagquantum-mcp-server");
  if (!env.FQ_FLAGQUANTUM_MCP && await access(quantum).then(() => true, () => false))
    env.FQ_FLAGQUANTUM_MCP = quantum;
  return { env, ports, cwd, managed, profile, url: `http://127.0.0.1:${ports[0]}` };
}

async function json(url, path) {
  try {
    const result = await fetch(url + path, { signal: AbortSignal.timeout(1200) });
    return result.ok ? await result.json() : null;
  } catch { return null; }
}

async function ready(settings) {
  const [workbench, health] = await Promise.all([
    json(settings.url, "/api/agent"), json(settings.url, "/v1/health"),
  ]);
  return workbench?.cwd === settings.cwd &&
    health?.product === "FlagQAI" && health?.backendCount === 3;
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, dead, seconds = 25) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (await check()) return;
    if (dead?.()) break;
    await sleep(250);
  }
  throw new Error("The shared FlagQAI service did not become ready. See " + join(state, "service.log"));
}
const dead = child => child.exitCode !== null || child.signalCode !== null;

export async function ensureWorkspaceService() {
  const settings = await config();
  if (await ready(settings)) return settings;
  const workbench = await json(settings.url, "/api/agent");
  if (workbench && workbench.cwd !== settings.cwd)
    throw new Error("The shared service port is serving another workspace.");

  await mkdir(state, { recursive: true, mode: 0o700 });
  const log = await open(join(state, "service.log"), "a", 0o600);
  try {
    const child = spawn(process.execPath, [here, "serve"], {
      cwd: root, env: settings.env, detached: true, stdio: ["ignore", log.fd, log.fd],
    });
    child.once("error", () => undefined);
    child.unref();
  } finally { await log.close(); }
  await waitFor(() => ready(settings));
  return settings;
}

async function serve() {
  const settings = await config();
  if (await ready(settings)) return;
  await mkdir(state, { recursive: true, mode: 0o700 });
  const lockPath = join(state, `start-${settings.ports[0]}.lock`);
  let lock;
  try { lock = await open(lockPath, "wx", 0o600); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const owner = await readFile(lockPath, "utf8").catch(() => "");
    const pid = Number(owner);
    if (!Number.isInteger(pid) || pid <= 0) return waitFor(() => ready(settings));
    try { process.kill(pid, 0); }
    catch (problem) {
      if (problem.code !== "ESRCH") throw problem;
      if (await readFile(lockPath, "utf8").catch(() => "") !== owner)
        return waitFor(() => ready(settings));
      await rm(lockPath, { force: true });
      return serve();
    }
    return waitFor(() => ready(settings));
  }
  await lock.writeFile(String(process.pid));
  const children = [];
  const temporary = await mkdtemp(join(state, "run-"));
  let stopping = false;
  const stop = () => {
    stopping = true;
    for (const child of [...children].reverse()) if (!dead(child)) child.kill("SIGTERM");
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, stop);

  function run(command, args, env = settings.env) {
    const child = spawn(command, args, { cwd: root, env, stdio: "inherit" });
    child.once("error", error => { console.error(error.message); stop(); });
    children.push(child);
    return child;
  }
  try {
    const [, dshPort, externalPort] = settings.ports;
    const handle = port => `http://127.0.0.1:${port}`;
    const hasAgent = async (port, count) => {
      const health = await json(handle(port), "/v1/health");
      return health?.product === "FlagQAI" && health.backendCount === count;
    };
    if (!await hasAgent(dshPort, 1)) {
      const entry = join(settings.managed, "runtime", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
      await access(entry);
      const overlay = join(temporary, "dsh.json");
      await writeFile(overlay, JSON.stringify([
        { id: "flagqai-server-host", disabled: true },
        { insert: [{ id: "flagqai-workspace-server",
          name: pathToFileURL(join(dirname(settings.env.FQ_AGENT_SESSION_VIEW), "server-host.js")).href,
          inject: ["agents"], config: { host: "127.0.0.1", port: dshPort,
            ...(settings.env.FQ_FLAGQUANTUM_MCP ? { preset: "flagquantum" } : {}) },
        }] },
      ]), { mode: 0o600 });
      const child = run(process.execPath, [entry, "--profile", "flagqai", "--patch", overlay], {
        ...settings.env, DSH_HOME: join(settings.managed, "dsh"),
        FLAGQAI_WORKSPACE_READ_GUARD: "1",
        ...(process.platform === "darwin" ? { FLAGQAI_MACOS_SHELL_ISOLATION: "1" } : {}),
        ...(settings.env.FQ_FLAGQUANTUM_MCP ? { FLAGQAI_ENABLE_FLAGQUANTUM_MCP: "1",
          FLAGQAI_MANAGED_MCP_EXECUTABLE: settings.env.FQ_FLAGQUANTUM_MCP } : {}),
      });
      await waitFor(() => hasAgent(dshPort, 1), () => dead(child) || stopping);
    }
    if (!await hasAgent(externalPort, 2)) {
      const child = run(process.execPath, [join(root, "packages", "agent-runtimes", "serve.mjs")]);
      await waitFor(() => hasAgent(externalPort, 2), () => dead(child) || stopping);
    }
    const http = await json(settings.url, "/api/agent");
    if (http && http.cwd !== settings.cwd) throw new Error("The service port is serving another workspace.");
    if (!http) run(settings.env.FQ_PYTHON || "python3", ["-B", join(root, "packages", "quantum-workspace", "serve.py")]);
    await waitFor(() => ready(settings), () => children.some(dead) || stopping);
    console.log("FlagQAI Workspace: " + settings.url);
    await Promise.race(children.filter(child => !dead(child)).map(child => once(child, "exit")));
    if (!stopping) throw new Error("A shared service process exited.");
  } finally {
    stop();
    for (const child of children) {
      if (dead(child)) continue;
      await Promise.race([once(child, "close").catch(() => undefined), sleep(2000)]);
      if (!dead(child)) child.kill("SIGKILL");
    }
    await rm(temporary, { recursive: true, force: true });
    await lock.close();
    await rm(lockPath, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === here) {
  try {
    if (process.argv[2] === "serve") await serve();
    else if (process.argv[2] === "ensure") console.log((await ensureWorkspaceService()).url);
    else throw new Error("Usage: node packages/workspace-service/index.mjs serve|ensure");
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
