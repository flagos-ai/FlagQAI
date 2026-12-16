import test from "node:test";
import assert from "node:assert/strict";
import {
  remoteProposal,
  parseRemoteProposal,
} from "../../../packages/workspace-service/remote-agent.mts";
const task = {
  cwd: "/workspace",
  backendId: "dsh",
  goal: "verify",
  files: [{ path: "x.py", source: "x" }],
};
for (const mode of ["read-only", "ask"]) {
  test("remote review blocks local tools in mode " + mode, async () => {
    const actions = [];
    const client = {
      openSession: async (input) => ({ ...input, id: "r" }),
      setSessionControl: async () => ({ mode: { current: mode } }),
      submitMessage: async () => {
        actions.push("submit");
        return { accepted: true };
      },
      events: async function* () {
        yield { event: { type: "tool.call" } };
      },
      cancelSession: async () => {
        actions.push("cancel");
      },
      disposeSession: async () => {
        actions.push("dispose");
      },
    };
    const ready = mode === "read-only";
    await assert.rejects(
      remoteProposal(client, task, new AbortController().signal),
      ready ? /Local tools/ : /Read-only/,
    );
    assert.deepEqual(
      actions,
      ready ? ["submit", "cancel", "dispose"] : ["dispose"],
    );
  });
}
test("reject oversized context before opening session", async () => {
  await assert.rejects(
    remoteProposal(
      {},
      { ...task, files: [{ path: "x.py", source: "x".repeat(32001) }] },
      new AbortController().signal,
    ),
    /32,000/,
  );
});
test("reject malformed commands and unexpected actions", () => {
  for (const extra of [{ argv: ["ls\npwd"] }, { argv: "pwd" }, { write: true }])
    assert.throws(() =>
      parseRemoteProposal(JSON.stringify({ summary: "test", ...extra })),
    );
});
test("DSH task title before a proposal preserves the diff and check", () => {
  const proposal = {
    summary: "Fix",
    replacement: "return a + b",
    argv: ["python3", "check.py"],
  };
  assert.deepEqual(
    parseRemoteProposal("⏵ 修正加法\n\n" + JSON.stringify(proposal)),
    proposal,
  );
  assert.throws(() => parseRemoteProposal("⏵ Fix\n{invalid}"));
  assert.deepEqual(parseRemoteProposal("⏵ Explanation only"), {
    summary: "⏵ Explanation only",
  });
});
