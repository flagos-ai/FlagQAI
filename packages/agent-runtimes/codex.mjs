import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export function codexProviderLaunch(provider) {
  if (!provider) return { args: [], env: process.env };
  const id = "flagqai_" + createHash("sha256").update(provider.route).digest("hex").slice(0, 16);
  const prefix = "model_providers." + id;
  const key = "FLAGQAI_CODEX_PROVIDER_KEY";
  const entries = {
    model_provider: id,
    model: provider.models[0],
    [prefix + ".name"]: provider.route,
    [prefix + ".base_url"]: provider.baseURL,
    [prefix + ".wire_api"]: "responses",
    [prefix + ".env_key"]: key,
    [prefix + ".requires_openai_auth"]: false,
  };
  return {
    args: Object.entries(entries).flatMap(([name, value]) => ["-c", name + "=" + JSON.stringify(value)]),
    env: { ...process.env, [key]: provider.apiKey || "local-no-key" },
  };
}

function appServer(binary, cwd, quantum, provider) {
  const args = ["app-server", "--listen", "stdio://"];
  if (quantum) args.push("-c", "mcp_servers.flagquantum.command=" + JSON.stringify(quantum));
  const connection = codexProviderLaunch(provider);
  const child = spawn(binary, [...args, ...connection.args], {
    cwd, env: connection.env, stdio: ["pipe", "pipe", "ignore"],
  });
  const pending = new Map();
  let sequence = 0;
  let onMessage = () => undefined;
  let failure;
  const closed = new Promise(resolve => child.once("close", resolve));
  const fail = (error) => {
    failure = error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  child.on("error", fail);
  child.on("close", () => fail(new Error("Codex App Server disconnected")));
  child.stdin.on("error", fail);
  const send = (message) => {
    if (failure) throw failure;
    child.stdin.write(JSON.stringify(message) + "\n");
  };
  createInterface({ input: child.stdout }).on("line", (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (!msg.method) {
      const request = pending.get(msg.id);
      if (!request) return;
      pending.delete(msg.id);
      if (msg.error) request.reject(new Error(msg.error.message));
      else request.resolve(msg.result);
    } else {
      Promise.resolve().then(() => onMessage(msg)).catch(() => {
        if (msg.id !== undefined && !failure)
          send({ id: msg.id, error: { code: -32603, message: "Could not handle the request" } });
      });
    }
  });
  return {
    request(method, params, timeoutMs = 20_000) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error("Codex request timed out")); }, timeoutMs);
        timer.unref();
        pending.set(id, {
          resolve(value) { clearTimeout(timer); resolve(value); },
          reject(error) { clearTimeout(timer); reject(error); },
        });
        try { send({ id, method, params }); } catch (error) { pending.get(id)?.reject(error); pending.delete(id); }
      });
    },
    onMessage(listener) { onMessage = listener; },
    send,
    closed,
    async close() {
      child.kill();
      const deadline = setTimeout(() => child.kill("SIGKILL"), 2000);
      try { await closed; } finally { clearTimeout(deadline); }
    },
  };
}

async function initialize(rpc) {
  await rpc.request("initialize", {
    clientInfo: { name: "flagqai", title: "FlagQAI", version: "0.1.0" },
  }, 8000);
  rpc.send({ method: "initialized" });
}

const permissionMethods = new Set([
  "item/commandExecution/requestApproval",
  "item/fileChange/requestApproval",
  "item/permissions/requestApproval",
]);

function tool(item) {
  switch (item.type) {
    case "commandExecution": return ["Command", { command: item.command, cwd: item.cwd }, item.aggregatedOutput];
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const patches = changes.filter(change => typeof change.diff === "string")
        .map(change => change.path + "\n" + change.diff);
      return ["File change", { paths: changes.map(change => change.path) }, patches.join("\n") || item.status];
    }
    case "mcpToolCall": return [item.server === "flagquantum" ? "mcp__flagquantum__" + item.tool : item.server + "/" + item.tool,
      item.arguments, item.result ?? item.error];
    default: return null;
  }
}

export function codexDriver(binary, quantum, workspace) {
  return {
    id: "codex",
    label: "Codex",
    async detect(provider) {
      if (!binary) return { installed: false, hint: "Install Codex CLI to use this backend." };
      if (provider) return { installed: true, auth: "ok", hint: "Uses the saved FlagQAI provider for new chats." };
      const rpc = appServer(binary, workspace);
      try {
        await initialize(rpc);
        const result = await rpc.request("account/read", { refreshToken: false }, 5000);
        const ready = Boolean(result.account) || result.requiresOpenaiAuth === false;
        return { installed: true, auth: ready ? "ok" : "missing",
          hint: ready ? "Uses the account and provider configured in Codex." : "Sign in with codex login, then refresh." };
      } catch {
        return { installed: false, hint: "Could not initialize the installed Codex CLI." };
      } finally { await rpc.close(); }
    },
    async connect(cwd, output, provider, model) {
      const rpc = appServer(binary, cwd, quantum, provider);
      try { await initialize(rpc); }
      catch (error) { await rpc.close(); throw error; }

      let threadId;
      let turn;
      let running;
      let restricted = false;
      let resolveTurn;
      const textItems = new Set();
      const tools = new Set();
      const finish = (result) => resolveTurn?.(result);
      rpc.closed.then(() => finish({ status: "failed" }));
      const interrupt = () => {
        if (threadId && turn) void rpc.request("turn/interrupt", { threadId, turnId: turn }).catch(() => rpc.close());
      };
      rpc.onMessage(async ({ id, method, params = {} }) => {
        if (id !== undefined) {
          if (!permissionMethods.has(method)) {
            rpc.send({ id, error: { code: -32601, message: "This request is unavailable in FlagQAI Web" } });
            return;
          }
          if (method === "item/permissions/requestApproval") {
            // A runtime permission-profile change is outside this client's approval surface.
            rpc.send({ id, result: { permissions: {}, scope: "turn" } });
            return;
          }
          const command = params.command;
          const canAccept = !params.availableDecisions || params.availableDecisions.includes("accept");
          const allow = !restricted && params.threadId === threadId && running && canAccept && await output.approve(
            command ? "Command" : "File change",
            command ? { command, cwd: params.cwd } : undefined,
            params.reason, params.itemId,
          );
          rpc.send({ id, result: { decision: allow ? "accept" : "decline" } });
          return;
        }
        if (!running || params.threadId !== threadId) return;
        if (method === "turn/started") {
          turn = params.turn.id;
          if (running.aborted) interrupt();
        } else if (method === "turn/completed") {
          finish(params.turn);
        } else if (method === "turn/plan/updated" && Array.isArray(params.plan)) {
          if (turn && params.turnId && params.turnId !== turn) return;
          output.plan(params.plan.filter(entry => typeof entry?.step === "string").slice(0, 100).map(entry => ({
            content: entry.step.slice(0, 1000),
            status: entry.status === "completed" ? "completed" :
              ["inProgress", "in_progress"].includes(entry.status) ? "in_progress" : "pending",
          })));
        } else if (method === "item/commandExecution/outputDelta" && tools.has(params.itemId)) {
          output.toolOutput(params.itemId, params.delta);
        } else if (method === "item/agentMessage/delta") {
          if (!textItems.has(params.itemId)) {
            textItems.add(params.itemId);
            output.assistantStart(params.itemId);
          }
          output.delta(params.itemId, params.delta);
        } else if (["item/started", "item/completed"].includes(method)) {
          const item = params.item;
          if (item.type === "agentMessage" && method === "item/completed") output.assistant(item.id, item.text);
          const entry = tool(item);
          if (!entry) return;
          if (!tools.has(item.id)) {
            tools.add(item.id);
            output.call(item.id, entry[0], entry[1]);
          }
          if (method === "item/completed") output.result(item.id, entry[2],
            item.status === "failed" || item.status === "declined" || item.error != null || (typeof item.exitCode === "number" && item.exitCode !== 0));
        }
      });

      async function openThread() {
        if (threadId) return;
        const settings = { cwd, sandbox: "workspace-write", approvalPolicy: "on-request",
          ...(model ? { model } : {}),
        };
        const opened = output.nativeId
          ? await rpc.request("thread/resume", { ...settings, threadId: output.nativeId })
          : await rpc.request("thread/start", settings);
        threadId = opened.thread.id;
        if (!output.nativeId) await output.setNativeId(threadId);
      }

      try { await openThread(); }
      catch (error) { await rpc.close(); throw error; }
      return {
        async run(text, signal, selectedModel, mode = "workspace-write", plan = false) {
          restricted = plan || mode === "read-only";
          if (restricted) {
            text = (plan
              ? "Plan only. Propose concrete steps, files and checks. Wait for approval before implementation."
              : "Answer the question only. Explain or suggest changes without implementing them.") +
              " Do not modify files, execute tasks or call side-effecting tools.\n\n" + text;
          }
          signal.throwIfAborted();
          running = signal;
          textItems.clear();
          tools.clear();
          const done = new Promise(resolve => { resolveTurn = resolve; });
          signal.addEventListener("abort", interrupt);
          try {
            const started = await rpc.request("turn/start", {
              threadId, input: [{ type: "text", text, text_elements: [] }],
              // Per-turn overrides persist in the native thread. Explicitly
              // restore workspace access when the user switches back to Agent.
              sandboxPolicy: { type: restricted ? "readOnly" : "workspaceWrite", networkAccess: false },
              approvalPolicy: restricted ? "never" : "on-request",
              ...(selectedModel ? { model: selectedModel } : {}),
            });
            turn = started.turn.id;
            if (signal.aborted) interrupt();
            const result = await done;
            if (result.status !== "completed" && !signal.aborted) throw new Error("Codex turn did not complete");
          } finally {
            signal.removeEventListener("abort", interrupt);
            running = turn = resolveTurn = undefined;
          }
        },
        close: () => rpc.close(),
      };
    },
  };
}
