import {cobyla} from "./cobyla.mjs";
import {validateSweep} from "./adaptive.mts";
import { replayPrefix, replayStudy } from "./study-replay.mts";
import { resolveReference, context } from "./followup.mts";
// One local study. The workspace host persists snapshots and owns this worker.
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { createFlagQaiClient } from "../sdk/index.mjs";
import {
  investigate,
  estimate,
  collect,
  researchSource,
} from "../../apps/web/src/state/research.ts";
import { experimentReply } from "../../apps/web/src/state/circuit-experiment.ts";
import { platformMessage } from "../../apps/web/src/state/agent-attachments.ts";

const baseUrl = "http://127.0.0.1:" + Number(process.argv[2]);
const client = createFlagQaiClient({ baseUrl });
const input = createInterface({ input: process.stdin });
const controller = new AbortController(),
  signal = controller.signal;
let pause = false,
  started = false,
  finished = false;
input.on("line", (line) => {
  if (!started) {
    started = true;
    void work(JSON.parse(line));
    return;
  }
  if (line === "pause") pause = true;
  if (line === "cancel") controller.abort(Error("Cancelled"));
});
input.on("close", () => {
  if (!finished) controller.abort(Error("Workspace closed"));
});
async function work({ task, cwd }) {
  const { study: s } = task;
  const start = Date.now(),
    elapsed = () => task.elapsed + Date.now() - start;
  const timeout = s.limits.minutes * 60000;
  const timer = setTimeout(
    () => controller.abort(Error("Time limit")),
    Math.max(0, timeout - task.elapsed),
  );
  let session = task.session,
    cursor = task.cursor || 0,
    runId = task.runId,
    owned = false;
  const emit = (label, status) =>
    process.stdout.write(
      JSON.stringify({
        study: s,
        session,
        cursor,
        runId: runId || null,
        elapsed: elapsed(),
        label,
        status,
      }) + "\n",
    );
  const check = () => {
    signal.throwIfAborted();
    if (elapsed() >= timeout) throw Error("Time limit");
  };
  const checkpoint = () => {
    check();
    if (pause) throw Error("Paused");
  };
  const python = async (path, body, abort = signal) => {
    const res = await fetch(baseUrl + "/api/python/runs" + path, {
      signal: abort,
      ...(body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
    const data = await res.json();
    if (!res.ok) throw Error(data.error || "Python service unavailable");
    return data;
  };
  const wait = async (run, source) => {
    while (["running", "queued"].includes(run.status)) {
      await sleep(500, null, { signal });
      run = await python("/" + runId);
    }
    if (run.id !== runId || run.source !== source)
      throw Error("Unexpected Python snapshot");
    runId = null;
    return run;
  };
  let status = "completed",
    label = "Research complete";
  try {
    check();
    if (task.prompt.startsWith(replayPrefix)) {
      const id = task.prompt.slice(replayPrefix.length);
      if (!/^[a-f0-9]{32}$/.test(id)) throw Error("Invalid source study");
      emit("Verifying archived code and measurements…");
      const res = await fetch(baseUrl + "/api/studies/" + id, { signal });
      if (!res.ok) throw Error("Original study unavailable");
      const parent = await res.json();
      if (parent.id !== id) throw Error("Source study changed");
      const summary = await replayStudy(s, parent, {
        checkpoint,
        show: emit,
        read: (id) => python("/" + encodeURIComponent(id)),
        async run(source, name) {
          check();
          const run = runId
            ? await python("/" + encodeURIComponent(runId))
            : await python("", { source, name }, AbortSignal.timeout(20000));
          runId = run.id;
          emit("Reproducing · " + name.split(" · ").at(-1));
          check();
          const result = await wait(run, source);
          check();
          return result;
        },
      });
      label = summary.verdict;
      if (summary.verdict === "Execution failed") status = "failed";
      return;
    }
    let current;
    try {
      current = await client.getSession(session, { signal });
    } catch (e) {
      if (e.status !== 404) throw e;
      current = await client.openSession(
        { cwd, backendId: task.backend, sessionId: task.native },
        { signal },
      );
      session = current.id;
      cursor = 0;
    }
    if (
      current.sessionId !== task.native ||
      current.backendId !== task.backend ||
      current.cwd !== cwd
    )
      throw Error("Agent session changed");
    const last = s.trials.at(-1);
    if (last && !last.points.length && !last.error) {
      if (runId) {
        const result = await wait(
          await python("/" + runId),
          researchSource(last.code),
        );
        last.id = result.id;
        try {
          last.points = collect(result);
          validateSweep(last);
        } catch (e) {
          last.error = e.message;
        }
      } else
        last.error =
          "Interrupted before result was recorded. Check Python history.";
    }
    checkpoint();
    s.link ??= await resolveReference(task.prompt, async (id) => {
      const response = await fetch(baseUrl + "/api/studies/" + id, { signal });
      if (!response.ok) throw Error("Original study unavailable");
      return response.json();
    });
    const question = s.link?.mode === "ask";
    const evidence = s.link ? context(s.link) : "";
    const firstPrompt = s.link ? s.goal : task.prompt;
    if (s.link && !s.trials.length) {
      s.used = estimate(evidence);
      if (s.used + estimate(s.goal) + 1800 >= s.limits.tokens)
        throw Error("Study too large for the follow-up token budget.");
    }
    const io = {
      cobyla: (study)=>cobyla(study,signal),
      check,
      checkpoint,
      show: (_, text) => emit(text),
      async ask(prompt, rules) {
        check();
        const id = crypto.randomUUID();
        const first = !s.trials.length;
        const text = platformMessage(
          question
            ? "Research · Answer the question from recorded data only. No tools or new experiments.\n" +
                s.goal
            : first
              ? "Research mode · Only write restricted Python in one fenced python block. Do not use tools, run commands, or generate QASM. The workspace runs your code.\n" +
                firstPrompt
              : prompt.startsWith("Repair")
                ? "Research · Repair the last attempt. Return one fenced python block, no tools."
                : prompt.startsWith("Summarize")
                  ? "Research · Write the report"
                  : "Research · Review results and choose the next step. Return one fenced python block or STOP. No tools.",
          {
            schema: "flagqai.workspace-controls.v1",
            command: [],
            instruction: first
              ? [
                  rules,
                  evidence,
                  s.link && !question
                    ? "Adapt the recorded code to the new request. Retain metric names, x coordinates and units for comparison when applicable. Respect the per-round cap, splitting larger requests over multiple rounds. Report differences from the original."
                    : "",
                  s.link ? "Current request: " + s.goal : "",
                ].join("\n")
              : rules + "\n" + prompt,
          },
        );
        emit(
          question
            ? "Answering from recorded data…"
            : "Research · " +
                (prompt.startsWith("Summarize")
                  ? "Writing report"
                  : "Planning round " + (s.trials.length + 1)),
        );
        const receipt = await client.submitMessage(
          session,
          { clientMessageId: id, text, placement: "turn" },
          { signal: AbortSignal.timeout(18000) },
        );
        if (!receipt.accepted)
          throw Error("Agent did not accept the research turn.");
        owned = true;
        let reply;
        for await (const record of client.events(session, {
          signal,
          lastEventId: cursor,
          idleTimeoutMs: 0,
        })) {
          cursor = record.id;
          const e = record.event;
          if (reply?.id === id && e.type === "turn.start") {
            owned = false;
            throw Error("Active Agent turn changed");
          }
          reply = experimentReply(reply, e);
          if (reply?.id !== id) continue;
          if (e.type === "permission.request" || e.type === "question.request")
            throw Error("Research requires a tool-free Agent response.");
          if (reply.outcome) {
            owned = false;
            if (reply.outcome !== "completed")
              throw Error("Agent turn " + reply.outcome);
            return reply.text;
          }
        }
        throw Error("Agent stream interrupted");
      },
      async run(source, name) {
        check();
        const run = await python(
          "",
          { source, name },
          AbortSignal.timeout(20000),
        );
        runId = run.id;
        emit("Simulating · R" + s.trials.length);
        check();
        return wait(run, source);
      },
    };
    if (question) {
      const rules =
        "Answer in the language of the current question. Use recorded numerical evidence, distinguish hypotheses from observations, and state what cannot be inferred. Never call tools or generate code.";
      const answer = (await io.ask(s.goal, rules)).trim();
      check();
      if (!answer) throw Error("Agent returned no answer");
      s.used += estimate(s.goal + rules + answer);
      s.analysis = answer;
      s.reason = "Recorded data only · no simulation";
      label = "Answer ready";
      return;
    }
    await investigate(s, io);
    if (!s.trials.some((t) => t.points.length)) {
      status = "failed";
      label = "No successful run";
    }
  } catch (error) {
    label = String(signal.reason?.message || error.message).slice(0, 300);
    status =
      label === "Paused"
        ? "paused"
        : label === "Cancelled"
          ? "cancelled"
          : "failed";
    if (status !== "paused") s.reason = label;
    if (owned)
      await client
        .cancelSession(
          session,
          { cause: "user" },
          { signal: AbortSignal.timeout(4000) },
        )
        .catch(() => {});
    if (runId && label !== "Workspace closed")
      await python(
        "/" + runId + "/cancel",
        {},
        AbortSignal.timeout(4000),
      ).catch(() => {});
  } finally {
    clearTimeout(timer);
    finished = true;
    emit(label, status);
    input.close();
    process.stdin.destroy();
  }
}
