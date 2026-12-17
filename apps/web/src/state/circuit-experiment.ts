import type { QuantumJob } from "../contracts/quantum-workspace";
export {
  turnReply as experimentReply,
  type TurnReply as ExperimentReply,
} from "../../../../packages/workspace-service/turn-reply.mts";

export const generateCircuit =
  "Generate one complete measured OpenQASM 2.0 circuit in a single fenced qasm block. Include qelib1.inc, qreg, creg and explicit per-qubit measurements. Use only standard gates. Do not call tools, write files, simulate or predict results. FlagQuantum will compile and run your answer.";
export function readCircuit(text: string) {
  const blocks = [
    ...text.matchAll(
      /^```(?:openqasm|qasm)?[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gim,
    ),
  ];
  const source = blocks[0]?.[1].trim();
  if (
    blocks.length !== 1 ||
    !source ||
    !/^OPENQASM\s+2\.0\s*;/i.test(source) ||
    !/\bmeasure\s/i.test(source) ||
    source.length > 32000
  )
    throw Error("Expected a single measured OpenQASM 2.0 circuit.");
  return source;
}
export function measurements(job: QuantumJob) {
  const r = job.result;
  if (
    job.status !== "completed" ||
    !r ||
    !r.counts ||
    !Number.isSafeInteger(r.shots) ||
    r.shots <= 0
  )
    throw Error("Missing completed measurements.");
  const counts = Object.entries(r.counts).sort((a, b) => b[1] - a[1]);
  if (
    counts.some(
      ([key, n]) => !/^[01 ]+$/.test(key) || !Number.isSafeInteger(n) || n < 0,
    ) ||
    counts.reduce((sum, [, n]) => sum + n, 0) !== r.shots
  )
    throw Error("Measurement totals do not match the run.");
  const top = counts.slice(0, 16);
  return {
    job: job.id,
    shots: r.shots,
    seed: r.seed,
    backend: r.backend,
    qubits: r.qubits,
    depth: r.depth,
    counts: Object.fromEntries(top),
    otherShots: r.shots - top.reduce((sum, [, n]) => sum + n, 0),
  };
}
