import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { codexDriver } from "./codex.mjs";
import { claudeDriver } from "./claude.mjs";
import { externalBackend } from "./session.mjs";

const codexFixture = `#!/usr/bin/env node
const readline = require("node:readline");
const send = value => console.log(JSON.stringify(value));
let current = 0;
let interrupted = false;
const notice = (method, params) => send({method, params: {threadId: "native-thread", ...params}});
readline.createInterface({input: process.stdin}).on("line", line => {
  const request = JSON.parse(line);
  const result = value => send({id: request.id, result: value});
  if (request.method === "initialize") result({});
  if (request.method === "account/read") result({account: {type: "apiKey"}});
  if (request.method === "thread/start" || request.method === "thread/resume")
    result({thread: {id: "native-thread"}});
  if (request.method === "turn/start") {
    current += 1;
    const { input, sandboxPolicy, approvalPolicy } = request.params;
    const locked = /^(Plan only|Answer the question only)/.test(input[0].text);
    if (sandboxPolicy?.type !== (locked ? "readOnly" : "workspaceWrite") ||
        approvalPolicy !== (locked ? "never" : "on-request")) process.exit(2);
    result({turn: {id: "turn-" + current}});
    notice("turn/started", {turn: {id: "turn-" + current}});
    send({id: "approval-" + current, method: "item/commandExecution/requestApproval",
      params: {threadId: "native-thread", command: "echo fixture", itemId: "tool-" + current}});
  }
  if (request.method === "turn/interrupt") {
    interrupted = true;
    result({});
    notice("turn/completed", {turn: {status: "interrupted"}});
  }
  if (String(request.id).startsWith("approval-") && !request.method && !interrupted) {
    if (request.result.decision === "accept") {
      notice("turn/plan/updated", {turnId:"turn-"+current,plan:[{step:"Read circuit",status:"completed"},{step:"Check result",status:"inProgress"}]});
      const item = {type: "commandExecution", id: "tool-" + current, command: "echo fixture"};
      notice("item/started", {item});
      notice("item/commandExecution/outputDelta", {itemId:item.id, delta:"partial output"});
      notice("item/completed", {item: {...item, status: "completed", aggregatedOutput: "fixture"}});
    }
    notice("item/agentMessage/delta", {itemId: "reply-" + current, delta: "A streamed "});
    notice("item/agentMessage/delta", {itemId: "reply-" + current, delta: "reply"});
    notice("item/completed", {item: {type: "agentMessage", id: "reply-" + current, text: "A streamed reply"}});
    notice("turn/completed", {turn: {status: "completed"}});
  }
});`;

function expectEvent(session, predicate) {
  return new Promise((resolve, reject) => {
    const stop = session.subscribe(batch => {
      const match = batch.find(predicate);
      if (match) { stop(); clearTimeout(timer); resolve(match); }
    });
    const timer = setTimeout(() => { stop(); reject(new Error("Expected event was not emitted")); }, 3000);
  });
}

test("Codex streams, waits for permission, stops and restores the saved conversation", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "flagqai-codex-test-"));
  const executable = join(workspace, "fake-codex");
  await writeFile(executable, codexFixture, { mode: 0o700 });
  const backend = externalBackend(codexDriver(executable, undefined, workspace), join(workspace, "state"), workspace);
  let session;
  try {
    assert.equal((await backend.detect()).auth, "ok");
    session = await backend.open({ kind: "create", cwd: workspace });
    const approval = expectEvent(session, event => event.type === "permission.request");
    const plan = expectEvent(session, event => event.type === "todo.write");
    const liveTool = expectEvent(session, event => event.type === "tool.output");
    const streamed = expectEvent(session, event => event.type === "assistant.delta");
    const second = expectEvent(session, event => event.type === "assistant.delta" && event.index === 1);
    const ended = expectEvent(session, event => event.type === "turn.end");
    assert.equal((await session.submit({ text: "Fixture", clientMessageId: "one" }, "turn")).accepted, true);
    const pending = await approval;
    assert.equal(session.status, "requires-action");
    assert.throws(() => session.capabilities.permissions.respond(pending.request.requestId, { kind: "allow-always" }));
    session.capabilities.permissions.respond(pending.request.requestId, { kind: "allow-once" });
    assert.deepEqual((await plan).items.map(t=>t.status),["completed","in_progress"]);
    assert.equal((await liveTool).text,"partial output");
    assert.equal((await streamed).index, 0);
    assert.equal((await streamed).delta.text + (await second).delta.text, "A streamed reply");
    assert.equal((await ended).reason.kind, "completed");
    assert.equal((await session.history()).find(event => event.type === "tool.result").text, "fixture");
    const id = session.ref.sessionId;
    await session.dispose();
    assert.equal((await backend.catalog.list())[0].id, id);
    session = await backend.open({ kind: "resume", sessionId: id, cwd: workspace });
    assert.equal((await session.history()).find(event => event.type === "assistant.message").blocks[0].text, "A streamed reply");
    const nextApproval = expectEvent(session, event => event.type === "permission.request");
    const interruption = expectEvent(session, event => event.type === "turn.end");
    await session.submit({ text: "Stop me", clientMessageId: "two" }, "turn");
    await nextApproval;
    await session.cancel();
    assert.equal((await interruption).reason.kind, "interrupted");
  } finally {
    if (session && session.status !== "disposed") await session.dispose();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("Codex modes persist, deny write approvals and restore Agent turns", async () => {
  const root = await mkdtemp(join(tmpdir(),"fq-mode-"));
  const executable = join(root,"driver");
  await writeFile(executable,codexFixture,{mode:0o700});
  const backend = externalBackend(codexDriver(executable,undefined,root),join(root,"state"),root);
  let s;
  try {
    s = await backend.open({kind:"create",cwd:root});
    await s.capabilities.modes.set("read-only");
    for (const plan of [false,true]) {
      await s.capabilities.plan.set(plan);
      const ended = expectEvent(s,e=>e.type==="turn.end");
      await s.submit({text:"Inspect",clientMessageId:String(plan)},"turn");
      await assert.rejects(s.capabilities.modes.set("workspace-write"));
      assert.equal((await ended).reason.kind,"completed");
      assert.equal((await s.history()).some(e=>e.type==="tool.call"),false);
    }
    const sessionId=s.ref.sessionId;
    await s.dispose();
    s=await backend.open({kind:"resume",cwd:root,sessionId});
    assert.equal(s.capabilities.plan.current().active,true);
    assert.equal(s.capabilities.modes.current(),"read-only");
    await s.capabilities.plan.set(false);
    await s.capabilities.modes.set("workspace-write");
    const approval=expectEvent(s,e=>e.type==="permission.request");
    await s.submit({text:"Implement",clientMessageId:"execute"},"turn");
    s.capabilities.permissions.respond((await approval).request.requestId,{kind:"reject"});
    await expectEvent(s,e=>e.type==="turn.end");
  } finally {
    if(s)await s.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("Claude sends approval outcomes to the SDK and resumes by native session ID", async () => {
  let received;
  const sdk = {
    query({ options }) {
      received = options;
      return { close() {}, async *[Symbol.asyncIterator]() {
        yield { type: "system", subtype: "init", session_id: "fixture-session" };
        const decision = await options.canUseTool("Read", { file_path: "fixture" }, {});
        assert.equal(decision.behavior, "deny");
        yield { type: "assistant", message: { id: "reply", content: [{ type: "text", text: "Fixture reply" }] } };
        yield { type: "result", subtype: "success", is_error: false };
      } };
    },
  };
  const output = {
    nativeId: undefined,
    async setNativeId(id) { this.nativeId = id; },
    async approve() { return false; },
    assistant(_id, text) { assert.equal(text, "Fixture reply"); },
  };
  const runtime = await claudeDriver("claude", sdk, "/fixture/mcp").connect("/fixture", output);
  await runtime.run("Fixture", new AbortController().signal);
  assert.equal(received.mcpServersDelivery, "argv");
  assert.deepEqual(received.mcpServers.flagquantum, { command: "/fixture/mcp" });
  await runtime.run("Resume", new AbortController().signal);
  assert.equal(received.resume, "fixture-session");
});

test("empty Codex sessions keep their selection without resuming a missing rollout", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "empty-codex-"));
  const driver = {
    id: "codex",
    detect: async () => ({ installed: true, auth: "ok" }),
    async connect(_, output) {
      assert.equal(output.nativeId, null);
      await output.setNativeId("not-persisted");
      return { close: async () => {} };
    },
  };
  const backend = externalBackend(driver, cwd, cwd, {
    get: async () => ({ route: "fixture", models: ["one", "two"] }),
  });
  try {
    const first = await backend.open({ kind: "create", cwd });
    await first.switchModel({ model: "two" });
    await first.dispose();
    const resumed = await backend.open({ kind: "resume", cwd, sessionId: first.ref.sessionId });
    assert.equal(resumed.capabilities.models.current().model, "two");
    await resumed.dispose();
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
