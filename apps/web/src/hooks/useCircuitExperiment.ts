import type { Plot } from "../state/studio";
import { defaults } from "../state/research";
import { useStudies } from "./useStudies";
import { pythonAPI, type PythonRun } from "../api/python-runs";
import { readExperiment } from "../api/experiments";
import {
  parsePlans,
  parseDecision,
  type Refinement,
  planInstruction,
  refineSource,
  searchReport,
  type Plan,
} from "../state/variational";
import { useEffect, useRef, useState } from "react";
import type {
  WorkspaceState,
  WorkspaceAction,
  ProgramSnapshot,
  QuantumJob,
} from "../contracts/quantum-workspace";
import type { AgentConversation } from "./useAgentConversation";
import { followRun, runJournal, type RunTicket } from "../state/circuit-recovery";
import { platformAPI } from "../api/platform";
import { quantumAPI } from "../api/quantum-workspace";
import { platformMessage } from "../state/agent-attachments";
import {
  generateCircuit,
  readCircuit,
  measurements,
} from "../state/circuit-experiment";

function watch(ticket: RunTicket, signal: AbortSignal, progress: (label: string) => void, job?: QuantumJob) {
  return followRun(ticket, signal,
    (item, attempt) => platformAPI.events(item.client, item.session, 0, attempt, item.request),
    quantumAPI.job, progress, job);
}

type Progress = {
  plot?: Plot;
  search?: ReturnType<typeof searchReport>;
  label: string;
  busy: boolean;
  program?: ProgramSnapshot;
  job?: QuantumJob;
  failed?: boolean;
  summary?: string;
};
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Experiment failed.";
export function useCircuitExperiment(
  agent: AgentConversation,
  client: string,
  state: WorkspaceState,
  dispatch: React.Dispatch<WorkspaceAction>,
) {
  const [progress, setProgress] = useState<Progress>();
  const [enabled, setEnabled] = useState(false);
  const [auto, setAuto] = useState(false);
  const studies = useStudies(agent.session);
  const [research, setResearch] = useState(false);
  const [limits, setLimits] = useState(defaults);
  const [python, setPython] = useState(false);
  const owner = useRef<AbortController | null>(null);
  const latest = useRef({ agent, state });
  latest.current = { agent, state };
  const resource = agent.session?.id;
  const native = agent.session;
  const journal = native && runJournal("fq-circuit-run-v1:" + JSON.stringify([
    state.project?.id, native.cwd, native.backendId, native.sessionId,
  ]), native.sessionId);
  useEffect(() => {
    setEnabled(false);
    setPython(false);
    setResearch(false);
    setAuto(false);
    setLimits(defaults);
    setProgress(undefined);
    const ticket = journal?.read();
    if (ticket && journal) {
      const controller = new AbortController();
      owner.current = controller;
      const { signal } = controller;
      const report = (label: string) => {
        if (!signal.aborted) setProgress({ label, busy: true });
      };
      report("Restoring simulation…");
      void watch(ticket, signal, report).then(job => {
        if (signal.aborted) return;
        journal.clear(ticket);
        dispatch({ type: "merge-jobs", jobs: [job] });
        if (job.status === "failed") throw Error(job.error || "Simulation failed.");
        const result = measurements(job);
        setProgress({ label: "Simulation complete", busy: false, job,
          summary: Object.entries(result.counts).map(([bits, n]) => bits + " × " + n).join(" · ") });
      }).catch(error => {
        if (!signal.aborted) setProgress({ label: message(error), busy: false, failed: true });
      }).finally(() => {
        if (owner.current === controller) owner.current = null;
      });
    }
    return () => {
      owner.current?.abort();
      owner.current = null;
    };
  }, [resource, state.project?.id]);

  async function start(text: string, draft: string) {
    if (
      owner.current ||
      !agent.session ||
      !["dsh", "codex"].includes(agent.session.backendId)
    )
      return false;
    if (research) {
      const started = await studies.start(text, draft, limits);
      if (started) {
        setEnabled(false);
        setResearch(false);
      }
      return started;
    }
    const controller = new AbortController();
    owner.current = controller;
    const { signal } = controller;
    const session = agent.session.sessionId;
    const identity = { client, session, origin: "ui" };
    const { shots, seed } = state;
    const name = "Circuit · " + crypto.randomUUID().slice(0, 8);
    function check() {
      signal.throwIfAborted();
      if (latest.current.agent.session?.id !== resource)
        throw Error("The active chat changed.");
    }
    function update(values: Partial<Progress>) {
      check();
      setProgress((p) => ({
        label: "Generating circuit…",
        busy: true,
        ...p,
        ...values,
      }));
    }
    const action = <T>(operation: string, data: object) => {
      check();
      return platformAPI.action<T>({
        ...identity,
        operation,
        request_id: crypto.randomUUID(),
        ...data,
      });
    };
    const pause = async (ms: number) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      check();
    };
    let lastRequest: string | undefined;
    const ask = async (prompt: string, instruction: string, original = "") => {
      check();
      const id = crypto.randomUUID();
      if (lastRequest && latest.current.agent.view.reply?.id !== lastRequest)
        throw Error("The active turn changed. Experiment stopped.");
      lastRequest = id;
      const previousTurn = latest.current.agent.view.reply?.turn;
      const accepted = await latest.current.agent.send(
        platformMessage(prompt, {
          schema: "flagqai.workspace-controls.v1",
          command: [],
          instruction,
        }),
        original,
        id,
      );
      if (!accepted)
        throw Error("Message not confirmed. Check the chat before retrying.");
      return { id, previousTurn };
    };
    type Request = Awaited<ReturnType<typeof ask>>;
    const reply = async ({ id, previousTurn }: Request) => {
      let deadline = Date.now() + 180000;
      for (;;) {
        await pause(150);
        const { view, phase, sending } = latest.current.agent;
        // A disconnected UI cannot infer a failed model turn. Keep following
        // the original ID while the native service is active or reconnecting.
        if (view.working || sending || phase === "reconnecting" || phase === "offline")
          deadline = Date.now() + 180000;
        if (Date.now() > deadline)
          throw Error("Timed out waiting for this turn. Check the chat.");
        const r = view.reply;
        if (r?.outcome && r.turn !== previousTurn && r.id !== id) {
          if (!r.id && r.outcome === "error")
            throw Error(
              "Agent could not start. Choose a model or start a new chat.",
            );
          throw Error("The active turn changed. Experiment stopped.");
        }
        if (
          !r ||
          r.id !== id ||
          !r.outcome ||
          view.working ||
          sending ||
          phase !== "connected" ||
          !view.projected
        )
          continue;
        if (r.outcome !== "completed")
          throw Error("Agent turn " + r.outcome + ".");
        return r.text;
      }
    };
    const fail = (error: unknown) => {
      if (owner.current !== controller) return;
      owner.current = null;
      setProgress((p) => ({
        ...p,
        busy: false,
        failed: true,
        label: message(error).slice(0, 240),
      }));
    };
    const planning =
      planInstruction +
      (auto
        ? " For a comparison of different graphs, return a JSON array of up to three complete plan objects, one per graph. Otherwise return one object."
        : "");
    let expectedName = state.name,
      expectedSource = state.source;
    async function optimize(request: Request) {
      let plans: Plan[] | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = await reply(request);
        try {
          plans = parsePlans(answer);
          if (!auto && plans.length > 1)
            throw Error("Enable Auto iterate for multiple graphs.");
          break;
        } catch (error) {
          if (attempt || answer.includes('"unsupported"')) throw error;
          update({ label: "Correcting experiment plan…" });
          request = await ask(
            "Repair the JSON plan. " +
              (error instanceof SyntaxError
                ? "Return valid JSON."
                : message(error)),
            planning,
          );
        }
      }
      if (!plans) throw Error("Missing plan.");
      const history = [];
      for (const [index, initial] of plans.entries()) {
        let plan = initial,
          refinement: Refinement | undefined;
        let previous: number | undefined;
        const rounds = [];
        let reason = auto ? "Round limit" : "Single sweep";
        for (let round = 1; round <= (auto ? 3 : 1); round++) {
          check();
          const data = await runPlan(plan, index + 1, round, refinement);
          const gain =
            previous === undefined
              ? undefined
              : (plan.algorithm === "vqe" ? -1 : 1) *
                (data.best.score - previous);
          rounds.push({
            run: data.runId,
            sweep: data.rows.map((r) => [r.depth, r.score, r.sampled]),
            depth: data.best.depth,
            score: data.best.score,
            sampled: data.best.sampled,
            step: refinement?.step,
            gain,
            angles: data.best.angles,
          });
          if (!auto || round === 3) break;
          if (gain !== undefined && gain < 0.001) {
            reason = "Improvement below 0.001";
            break;
          }
          const review = await ask(
            "Graph " +
              (index + 1) +
              " · Round " +
              round +
              " · Review measured results.",
            'Choose the next coordinate-search step in radians based on these observed scores. Return only {"action":"refine","step":0.04} with a numeric step in [0.001,0.25], or {"action":"stop"} if justified. Prefer at least one refinement before stopping unless the known bound is reached. Keep the same graph, shots and best depth. No tools. ' +
              JSON.stringify({ rounds, report: data.report }),
          );
          const step = parseDecision(await reply(review));
          if (step === null) {
            reason = "Agent stopped";
            break;
          }
          previous = data.best.score;
          plan = { ...plan, depths: [data.best.depth] };
          refinement = { step, angles: data.best.angles };
        }
        history.push({ plan: initial, rounds, reason });
      }
      update({ label: "Writing research report…" });
      const analysis = await ask(
        "Analyze the experiments and write the research report.",
        "Use the original language. Compare graphs, baseline and depths, measured vs exact objectives, best angles, stopping conditions and limitations. Include reproduction settings. Distinguish a budget stop from convergence. No tools or global optimality claims. " +
          JSON.stringify({ shots, seed, history }),
      );
      const narrative = (await reply(analysis)).trim();
      if (!narrative)
        throw Error("Results ready, but no analysis was returned.");
      update({
        busy: false,
        label: "Optimization complete",
        plot: {
          title: "Optimization by round",
          x: "Round",
          y: "Objective",
          kind: "line",
          analysis: narrative,
          direction: history[0].plan.algorithm === "vqe" ? "min" : "max",
          series: history.flatMap((h, i) =>
            (["score", "sampled"] as const).map((k) => ({
              name: "G" + (i + 1) + " · " + k,
              points: h.rounds.map((r, j) => ({
                x: j + 1,
                y: r[k],
                params: JSON.stringify(r.angles),
              })),
            })),
          ),
        },
        summary: history
          .map(
            (h, i) =>
              "G" + (i + 1) + " · " + h.rounds.length + " run(s) · " + h.reason,
          )
          .join(" / "),
      });
      owner.current = null;
    }
    async function runPlan(
      plan: Plan,
      graph: number,
      round: number,
      refinement?: Refinement,
    ) {
      const label =
        plan.algorithm.toUpperCase() + " · " + plan.nodes + " qubits";
      const source = refineSource(plan, shots, seed, refinement);
      const title =
        label + " · " + name.slice(-8) + " · G" + graph + " R" + round;
      update({
        label: "Preparing " + label,
        search: undefined,
        program: undefined,
        job: undefined,
        summary:
          "Graph " +
          graph +
          " · Round " +
          round +
          " · p = " +
          plan.depths.join(", ") +
          " · " +
          shots +
          " shots · seed " +
          seed,
      });
      const { file } = await action<{
        file: { id: string; path: string; revision: string; source: string };
      }>("model.create", { source, name: title, language: "python" });
      check();
      if (file.source !== source) throw Error("Generated script changed.");
      if (
        latest.current.state.source === expectedSource &&
        latest.current.state.name === expectedName
      )
        dispatch({
          type: "open-agent-model",
          automatic: true,
          file,
          model: { name: title, source, language: "python" },
        });
      expectedName = title;
      expectedSource = source;
      const { python_run } = await action<{ python_run: PythonRun }>(
        "python.run",
        { name: title, model_id: file.id, expected_revision: file.revision },
      );
      if (signal.aborted) {
        await pythonAPI.cancel(python_run.id);
        throw Error("Experiment cancelled.");
      }
      check();
      dispatch({ type: "python-run", id: python_run.id });
      const cancel = () => void pythonAPI.cancel(python_run.id).catch(() => {});
      signal.addEventListener("abort", cancel, { once: true });
      let run = python_run;
      try {
        const limit = Date.now() + 180000;
        while (
          run.status === "running" ||
          run.status === "queued" ||
          run.collection_status === "collecting" ||
          run.collection_status === "pending"
        ) {
          if (Date.now() > limit)
            throw Error("Check Python history for remaining output.");
          const lines = run.logs
            .map((l) => l.text)
            .join("")
            .match(/Depth \d+ objective [-.0-9]+/g);
          update({
            label:
              run.collection_status === "collecting"
                ? "Verifying archives…"
                : lines?.at(-1) || "Optimizing " + label + "…",
          });
          await pause(850);
          run = await pythonAPI.read(python_run.id, signal);
          if (run.id !== python_run.id) throw Error("Unexpected Python run.");
        }
      } finally {
        signal.removeEventListener("abort", cancel);
      }
      check();
      if (run.source !== source) throw Error("The Python snapshot changed.");
      const data = searchReport(run, plan);
      const [base, best] = await Promise.all([
        readExperiment(data.baseline, signal),
        readExperiment(data.optimized, signal),
      ]);
      check();
      if (
        !base.job ||
        !best.job ||
        base.id !== data.baseline ||
        best.id !== data.optimized
      )
        throw Error("Missing recorded measurement jobs.");
      dispatch({ type: "import-experiment", record: base });
      dispatch({ type: "import-experiment", record: best, open: true });
      dispatch({ type: "compare-experiments", left: base.id, right: best.id });
      update({
        label: "Reviewing round " + round + "…",
        search: data,
        program: best.program,
        job: best.job,
        summary: label + " · replay verified",
      });
      return { ...data, runId: run.id };
    }
    async function execute(id: Request) {
      let originalSource = state.source;
      let originalName = state.name;
      let generatedSource = "";
      let program: ProgramSnapshot | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = await reply(id);
        let source;
        try {
          source = readCircuit(answer);
        } catch (error) {
          if (attempt) throw error;
          update({ label: "Correcting circuit format…" });
          id = await ask(
            "Correct the circuit format. " + message(error),
            generateCircuit,
          );
          continue;
        }
        generatedSource = source;
        update({ label: "Compiling with FlagQuantum…" });
        const { file } = await action<{
          file: { id: string; path: string; revision: string; source: string };
        }>("model.create", { source, name, language: "qasm" });
        check();
        if (
          latest.current.state.source === originalSource &&
          latest.current.state.name === originalName
        ) {
          dispatch({
            type: "open-agent-model",
            automatic: true,
            file,
            model: { name, language: "qasm", source },
          });
          originalSource = source;
          originalName = name;
        }
        try {
          const result = await action<{ program: ProgramSnapshot }>("compile", {
            name,
            model_id: file.id,
            expected_revision: file.revision,
          });
          check();
          program = result.program;
          break;
        } catch (error) {
          check();
          if (attempt || error instanceof TypeError) throw error;
          update({ label: "Repairing compile error…" });
          id = await ask(
            "Fix this FlagQuantum compile error and return the full circuit. Diagnostic data: " +
              JSON.stringify(message(error).slice(0, 700)),
            generateCircuit,
          );
        }
      }
      if (!program) throw Error("No compiled circuit.");
      if (program.source !== generatedSource)
        throw Error("Compiled source changed.");
      update({ program, label: "Running " + shots + " shots…" });
      dispatch({ type: "import-agent-program", program });
      const ticket = { client, session, request: crypto.randomUUID() };
      journal?.save(ticket);
      let submitted: QuantumJob | undefined;
      const timeout = AbortSignal.timeout(30000);
      try {
        const result = await platformAPI.action<{ job: QuantumJob }>({
          ...identity, operation: "run", request_id: ticket.request,
          program_id: program.id, name, shots, seed,
        }, AbortSignal.any([signal, timeout]));
        submitted = result.job;
      } catch (error) {
        check();
        if (!timeout.aborted && !(error instanceof TypeError || error instanceof SyntaxError)) {
          journal?.clear(ticket);
          throw error;
        }
        update({ label: "Checking submission…" });
      }
      const job = await watch(ticket, signal, label => update({ label }), submitted);
      check();
      journal?.clear(ticket);
      if (job.request.source !== program.source)
        throw Error("Unexpected simulation result.");
      if (job.status === "failed")
        throw Error(job.error || "Simulation failed.");
      const evidence = measurements(job);
      update({
        job,
        label: "Analyzing " + evidence.shots + " shots…",
        summary: Object.entries(evidence.counts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([bits, n]) => bits + " × " + n)
          .join(" · "),
      });
      dispatch({ type: "merge-jobs", jobs: [job] });
      dispatch({ type: "job", id: job.id });
      dispatch({ type: "navigate", page: "jobs" });
      const analysis = await ask(
        "FlagQuantum · " +
          evidence.shots +
          " shots · Analyze these measurements.",
        "Use the original request language. Briefly compare the observed counts to the circuit prediction. Distinguish sampled correlations from proof of entanglement. For a Bell pair a single measurement basis is insufficient; a complementary X correlation check rotates BOTH qubits with H before measurement. Avoid unsupported claims. Do not call tools. Actual FlagQuantum simulation, q0 first: " +
          JSON.stringify(evidence),
      );
      if (!(await reply(analysis)).trim())
        throw Error("Measurements ready. The Agent returned no analysis.");
      update({ busy: false, label: "Experiment complete" });
      owner.current = null;
    }
    setProgress({
      busy: true,
      label: python ? "Planning Python experiment…" : "Generating circuit…",
    });
    try {
      const id = await ask(text, python ? planning : generateCircuit, draft);
      if (owner.current === controller) setEnabled(false);
      void (python ? optimize(id) : execute(id)).catch(fail);
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  }
  return {
    studies,
    enabled,
    research,
    setResearch,
    limits,
    setLimits,
    auto,
    setAuto,
    python,
    setPython,
    setEnabled(value: boolean) {
      setEnabled(value);
      if (value && !progress?.busy) setProgress(undefined);
    },
    progress,
    start,
    stop() {
      const ticket = journal?.read();
      if (ticket) journal?.clear(ticket);
      owner.current?.abort();
      owner.current = null;
      setProgress((p) => ({
        ...p,
        busy: false,
        label: "Stopped · submitted jobs remain in Jobs",
      }));
      if (agent.view.working) void agent.stop();
    },
    dismiss() {
      const ticket = journal?.read();
      if (ticket) journal?.clear(ticket);
      setProgress(undefined);
    },
    compare(replay = false) {
      const s = progress?.search;
      if (s)
        dispatch({
          type: "compare-experiments",
          left: replay ? s.optimized : s.baseline,
          right: replay ? s.replay : s.optimized,
        });
    },
    circuit() {
      if (progress?.program) {
        dispatch({ type: "program", id: progress.program.id });
        dispatch({ type: "navigate", page: "program" });
      }
    },
    results() {
      if (progress?.job) {
        dispatch({ type: "job", id: progress.job.id });
        dispatch({ type: "navigate", page: "jobs" });
      }
    },
  };
}
