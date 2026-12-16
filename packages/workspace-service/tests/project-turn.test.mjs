import { test } from "node:test";
import assert from "node:assert/strict";
import { propose } from "../project-turn.mjs";

test("A DSH model switch can replace the session. Only its requested turn is used.", async () => {
  const session = { cwd: "/tmp", backendId: "dsh", id: "first" };
  const model = { provider: "demo", model: "sample" };
  let messageId;
  const client = {
    async openSession() {
      return session;
    },
    async listSessionModels() {
      return { models: [{ provider: model.provider, id: model.model }] };
    },
    async switchSessionModel(id, input) {
      assert.equal(id, "first");
      assert.deepEqual(input, model);
      return { ...session, id: "second" };
    },
    async submitMessage(id, input) {
      assert.equal(id, "second");
      messageId = input.clientMessageId;
      return { accepted: true };
    },
    async *events(id) {
      assert.equal(id, "second");
      for (const [turn, key] of [
        [1, "other"],
        [2, messageId],
      ]) {
        yield { event: { type: "turn.start", turn } };
        yield {
          event: { type: "user.message", source: "user", turn, id: key },
        };
        for (const delta of [
          { kind: "reasoning", text: "ignored" },
          { kind: "text", text: "chunk " + turn },
        ])
          yield {
            event: { type: "assistant.delta", attemptId: "attempt", delta },
          };
        yield {
          event: {
            type: "assistant.delta",
            turn: 99,
            delta: { kind: "text", text: "unrelated" },
          },
        };
        yield {
          event: {
            type: "assistant.message",
            canonical: true,
            turn,
            blocks: [{ type: "text", text: "answer " + turn }],
          },
        };
        yield {
          event: { type: "turn.end", turn, reason: { kind: "completed" } },
        };
      }
    },
    async disposeSession(id) {
      this.disposed = id;
    },
  };
  const previews = [];
  assert.equal(
    await propose(
      client,
      {
        backend: "dsh",
        cwd: session.cwd,
        model,
        goal: "test",
        files: {},
      },
      undefined,
      (frame) => previews.push(frame.delta),
    ),
    "answer 2",
  );
  assert.deepEqual(previews, ["chunk 2"]);
  assert.equal(client.disposed, "second");
});
