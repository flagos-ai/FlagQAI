import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const block = (text) => ({ type: "text", text });
const maxHistory = 1200;
const boundedText = (text) => String(text ?? "").slice(0, 32_768);

export function externalBackend(driver, directory, workspace, providers) {
  const active = new Set();
  const dataPath = (id) => join(directory, driver.id, id + ".json");
  async function load(id) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Unknown session");
    const data = JSON.parse(await readFile(dataPath(id), "utf8"));
    if (data.cwd !== workspace) throw new Error("Session belongs to another workspace");
    return data;
  }
  return {
    id: driver.id,
    descriptor: { label: driver.label },
    async detect() { return driver.detect(await providers?.get()); },
    catalog: {
      async list() {
        let files;
        try { files = await readdir(join(directory, driver.id)); }
        catch (error) { if (error.code === "ENOENT") return []; throw error; }
        const rows = await Promise.all(files.filter(file => file.endsWith(".json"))
          .map(file => load(file.slice(0, -5)).catch(() => null)));
        return rows.filter(row => row?.title).map(row => ({
          id: row.id, cwd: row.cwd, title: { text: row.title, source: "fallback" },
          createdAt: row.createdAt, updatedAt: row.updatedAt,
        }));
      },
    },
    async open(target) {
      if (target.cwd !== workspace) throw new Error("Workspace does not match");
      const now = Date.now();
      const data = target.kind === "resume" ? await load(target.sessionId) : {
        id: randomUUID(), cwd: workspace, createdAt: now, updatedAt: now,
        events: [], sequence: 0, turn: 0, title: "", nativeId: null,
      };
      if (active.has(data.id)) throw new Error("Session is already open");
      active.add(data.id);
      try {
        // Codex creates its durable rollout on the first turn. An empty
        // thread ID cannot be resumed after the app-server exits.
        const emptyCodex = driver.id === "codex" && data.turn === 0 && data.events.length === 0;
        if (emptyCodex) data.nativeId = null;
        const legacyEmpty = emptyCodex && data.providerRoute === undefined;
        const route = target.kind === "resume" && !legacyEmpty ? data.providerRoute ?? null : undefined;
        const provider = await providers?.get(route);
        const availability = await driver.detect(provider);
        if (!availability.installed || availability.auth === "missing")
          throw new Error(availability.hint || "Configure this backend first");
        data.providerRoute = provider?.route ?? null;
        data.model ??= provider?.models[0];
        const session = makeSession(driver, data, dataPath(data.id), () => active.delete(data.id), provider, providers);
        await session.initialize();
        return session;
      } catch (error) { active.delete(data.id); throw error; }
    },
  };
}

function makeSession(driver, data, file, release, provider, providers) {
  let status = "idle";
  let controller;
  let running;
  let saving = Promise.resolve();
  let transport;
  const listeners = new Set();
  const approvals = new Map();
  // The workspace control API exposes plan and file access separately.
  // In Codex a plan always implies a read-only turn, including after resume.
  const access = () => data.plan || data.access === "read-only" ? "read-only" : "workspace-write";
  async function setControls(mode, plan) {
    if (status !== "idle" || !["workspace-write", "read-only"].includes(mode))
      throw new Error("Cannot change session access");
    const previous = { access: data.access, plan: data.plan };
    data.access = mode;
    data.plan = plan;
    try { await persist(); }
    catch (error) { Object.assign(data, previous); throw error; }
  }
  const last = data.events.at(-1);
  if (last && last.type !== "turn.end") {
    data.events.push({ type: "turn.end", turn: data.turn, time: Date.now(), reason: { kind: "interrupted" } });
  }

  const persist = () => {
    data.updatedAt = Date.now();
    const snapshot = JSON.stringify(data);
    saving = saving.catch(() => undefined).then(async () => {
      const temporary = file + ".tmp";
      await writeFile(temporary, snapshot, { mode: 0o600 });
      await rename(temporary, file);
    });
    return saving;
  };
  const emit = (event, retain = false) => {
    if (retain) {
      data.events.push(event);
      if (data.events.length > maxHistory) data.events.shift();
    }
    for (const listener of listeners) listener([event], { wake: "sync", replay: false });
  };
  const position = () => ({ time: Date.now(), turn: data.turn, step: 1 });
  const currentModel = () => data.model
    ? { model: data.model, ...(provider ? { provider: provider.route } : {}) }
    : undefined;
  const modelEvent = (source) => ({ type: "model.changed", ...currentModel(), source });

  const markStatus = (next) => {
    if (status === next) return;
    status = next;
    emit({ type: "session.status", status });
  };
  const settleApproval = (requestId, kind) => {
    const resolve = approvals.get(requestId);
    if (!resolve) return false;
    approvals.delete(requestId);
    resolve(kind === "allow-once");
    emit({ type: "permission.settled", requestId, outcome: kind === "reject" ? "rejected" : kind });
    if (!approvals.size && status === "requires-action") markStatus("running");
    return true;
  };
  const deltaIndexes = new Map();
  const output = {
    get nativeId() { return data.nativeId; },
    async setNativeId(id) { data.nativeId = id; await persist(); },
    plan(items) {
      emit({ type: "todo.write", items, ...position() }, true);
    },
    toolOutput(callId, text) {
      if (typeof text === "string" && text) emit({ type: "tool.output", callId, text: text.slice(-16000), time: Date.now() });
    },
    assistantStart(id) {
      deltaIndexes.set(id, 0);
      emit({ type: "assistant.attempt.start", attemptId: id, ...position() });
    },
    delta(id, text) {
      if (!text) return;
      const index = deltaIndexes.get(id) ?? 0;
      deltaIndexes.set(id, index + 1);
      emit({ type: "assistant.delta", attemptId: id, index, delta: { kind: "text", text }, ...position() });
    },
    assistant(id, text, model) {
      deltaIndexes.delete(id);
      if (!text) return;
      emit({ type: "assistant.message", seq: ++data.sequence, anchor: id, attemptId: id,
        blocks: [block(boundedText(text))], model, canonical: true, ...position() }, true);
    },
    call(id, name, input) {
      emit({ type: "tool.call", seq: ++data.sequence, callId: id, name,
        argsJson: boundedText(JSON.stringify(input ?? {})), ...position() }, true);
    },
    result(id, result, isError) {
      const text = boundedText(typeof result === "string" ? result : JSON.stringify(result ?? null));
      emit({ type: "tool.result", seq: ++data.sequence, callId: id, isError,
        content: [block(text)], text, ...(isError ? { errorText: text } : {}), ...position() }, true);
    },
    approve(toolName, input, description, callId) {
      if (controller?.signal.aborted) return Promise.resolve(false);
      const requestId = randomUUID();
      return new Promise(resolve => {
        approvals.set(requestId, resolve);
        markStatus("requires-action");
        emit({ type: "permission.request", request: {
          requestId, toolName, input, description, callId, defaultToNo: true, suppressAlwaysAllow: true,
          options: [{ id: "reject", kind: "reject" }, { id: "allow-once", kind: "allow-once" }],
        } });
      });
    },
  };
  return {
    ref: { backendId: driver.id, sessionId: data.id },
    cwd: data.cwd,
    get status() { return status; },
    capabilities: {
      ...(driver.id === "codex" ? {
        modes: {
          current: access,
          list: () => [{ id: "read-only", label: "Read only" }, { id: "workspace-write", label: "Workspace write" }],
          set: mode => setControls(mode, false),
        },
        plan: {
          current: () => ({ active: !!data.plan }),
          set: active => setControls(access(), active),
        },
      } : {}),
      models: { current: currentModel },
      permissions: {
        respond(id, decision) {
          if (!["reject", "allow-once"].includes(decision.kind) || !settleApproval(id, decision.kind))
            throw new Error("Approval expired or unsupported");
        },
      },
    },
    async initialize() {
      await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
      transport = await driver.connect(data.cwd, output, provider, data.model);
      try { await persist(); } catch (error) { await transport.close(); throw error; }
    },
    history: async () => [
      ...data.events, ...(currentModel() ? [modelEvent("resume")] : []),
    ],
    async listModels() {
      const latest = provider && await providers.get(provider.route);
      // A running native session owns its original connection and credentials.
      const known = latest?.baseURL === provider?.baseURL ? latest : provider;
      return {
        available: Boolean(known?.models.length),
        current: currentModel(),
        models: (known?.models ?? []).map(id => ({ provider: known.route, id, label: id })),
      };
    },
    async switchModel({ provider: route, model }) {
      const { models } = await this.listModels();
      if (status !== "idle" || !models.some(item => item.provider === (route ?? provider?.route) && item.id === model))
        throw new Error("This model is not available on the current session provider.");
      if (data.model === model) return;
      const previous = data.model;
      data.model = model;
      try { await persist(); }
      catch (error) { data.model = previous; throw error; }
      emit(modelEvent("user"));
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async submit(input, placement) {
      if (status !== "idle" || placement !== "turn")
        return { accepted: false, reason: "Finish the current turn before sending another message." };
      if (input.images?.length || input.blocks?.some(item => item.type !== "text"))
        return { accepted: false, reason: "This backend currently supports text input." };
      const blocks = input.blocks?.length ? input.blocks : [block(input.text)];
      const text = blocks.map(item => item.text ?? "").join("\n\n");
      const id = input.clientMessageId;
      controller = new AbortController();
      ++data.turn;
      markStatus("running");
      if (!data.title) data.title = input.text.trim().slice(0, 100);
      emit({ type: "turn.start", origin: "user", userMessageId: id, ...position() }, true);
      emit({ type: "user.message", id, anchor: id, seq: ++data.sequence, source: "user",
        text: input.text, blocks, ...position() }, true);
      running = (async () => {
        let reason;
        try {
          await persist();
          if (driver.id === "codex") {
            await transport.run(text, controller.signal, data.model, access(), !!data.plan);
          } else await transport.run(text, controller.signal, data.model);
          reason = { kind: controller.signal.aborted ? "interrupted" : "completed" };
        } catch {
          reason = controller.signal.aborted ? { kind: "interrupted" } :
            { kind: "error", message: `${driver.label} could not complete this turn. Check the backend connection and configuration.` };
        }
        for (const id of approvals.keys()) settleApproval(id, "cancelled");
        deltaIndexes.clear();
        emit({ type: "turn.end", reason, ...position() }, true);
        markStatus("idle");
        await persist();
      })();
      void running.catch(() => undefined);
      return { accepted: true };
    },
    async cancel() {
      controller?.abort();
      for (const id of approvals.keys()) settleApproval(id, "cancelled");
      return { outcome: "confirmed", stillQueued: [] };
    },
    async dispose() {
      controller?.abort();
      for (const id of approvals.keys()) settleApproval(id, "cancelled");
      try {
        await transport.close();
        await running;
      } finally { markStatus("disposed"); release(); }
    },
  };
}
