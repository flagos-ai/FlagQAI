import test from "node:test";
import assert from "node:assert/strict";
import {
  experimentReply,
  readCircuit,
  measurements,
} from "../src/state/circuit-experiment.ts";
import { followRun } from "../src/state/circuit-recovery.ts";
import { basicExamples } from "../src/state/templates.ts";
test("recovery rejects a mismatched job and aborts stale reads on project switch", async () => {
  const ticket = { client: "old", session: "chat", request: "original" };
  const events = async () => [
    {operation: "run", origin: "ui", id: "other", result: {job: {id: "wrong"}}},
    {operation: "run", origin: "ui", id: "original", result: {job: {id: "expected"}}},
  ];
  const controller = new AbortController();
  await assert.rejects(followRun(ticket, controller.signal, events, async id => {
    assert.equal(id, "expected");
    return {id: "other", status: "completed"};
  }, () => {}), /Unexpected simulation/);
  await assert.rejects(followRun(ticket, controller.signal, events, async id => {
    controller.abort();
    return {id, status: "completed"};
  }, () => {}), {name: "AbortError"});
});
const qasm = basicExamples["Bell State"];
const code = "```qasm\n" + qasm + "\n```";
for (const backend of ["dsh", "codex"])
  test(backend + " uses final text of only the requested turn", () => {
    const turn = 2;
    const events = [
      { type: "turn.start", turn },
      {
        type: "user.message",
        source: "user",
        id: "request",
        turn: backend === "codex" ? turn : undefined,
      },
      { type: "user.message", source: "injected", id: "other" },
      {
        type: "assistant.message",
        turn,
        canonical: true,
        blocks: [
          { type: "reasoning", text: "hidden" },
          { type: "text", text: code },
        ],
      },
      {
        type: "assistant.message",
        turn: 1,
        canonical: true,
        blocks: [{ type: "text", text: "old" }],
      },
      { type: "turn.end", turn, reason: { kind: "completed" } },
    ];
    const r = events.reduce(experimentReply, undefined);
    assert.equal(r.id, "request");
    assert.equal(r.outcome, "completed");
    assert.equal(readCircuit(r.text), qasm);
  });
test("ambiguous, truncated or executable non-circuit responses are rejected", () => {
  for (const text of [
    code + "\n" + code,
    code.slice(0, -3),
    code.replace("qasm", "python"),
    "plain text",
  ])
    assert.throws(() => readCircuit(text));
});
test("analysis requires a completed job with matching totals and summarizes the tail", () => {
  const job = {
    id: "one",
    status: "completed",
    result: {
      shots: 20,
      counts: Object.fromEntries(
        Array.from({ length: 20 }, (_, i) => [i.toString(2), 1]),
      ),
    },
  };
  assert.equal(measurements(job).otherShots, 4);
  assert.throws(() => measurements({ ...job, status: "running" }));
  job.result.shots++;
  assert.throws(() => measurements(job));
});
