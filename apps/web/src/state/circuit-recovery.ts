import type { QuantumJob } from "../contracts/quantum-workspace";
import type { PlatformAction } from "../api/platform";

export type RunTicket = { client: string; session: string; request: string };

// Only identifiers cross a window restart. The bridge owns the result.
export function runJournal(key: string, session: string) {
  function read(): RunTicket | undefined {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "null");
      if (value?.session === session && [value.client, value.request].every(
        part => typeof part === "string" && /^[a-zA-Z0-9-]{1,128}$/.test(part),
      )) return value;
    } catch { /* Storage may be disabled. */ }
  }
  return {
    read,
    save(ticket: RunTicket) {
      try { localStorage.setItem(key, JSON.stringify(ticket)); } catch { /* Live polling remains available. */ }
    },
    clear(ticket: RunTicket) {
      try {
        if (read()?.request === ticket.request) localStorage.removeItem(key);
      } catch { /* A later read can reconcile the same job safely. */ }
    },
  };
}

// All retries below are reads. Absence never authorizes resubmission.
export async function followRun(
  ticket: RunTicket,
  signal: AbortSignal,
  readEvents: (ticket: RunTicket, signal: AbortSignal) => Promise<PlatformAction[]>,
  readJob: (id: string, signal: AbortSignal) => Promise<QuantumJob>,
  progress: (label: string) => void,
  initial?: QuantumJob,
) {
  let id = initial?.id;
  let failures = 0;
  let absent = 0;
  for (;;) {
    signal.throwIfAborted();
    const attempt = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
    let delay = 1000;
    try {
      if (!id) {
        const entries = await readEvents(ticket, attempt);
        signal.throwIfAborted();
        const record = entries.find(entry => entry.id === ticket.request &&
          entry.operation === "run" && entry.origin === "ui");
        if (record?.status === "failed") throw new Error(record.error || "Simulation failed.");
        if (!record && ++absent >= 5)
          throw new Error("Submission unconfirmed. Check Jobs before starting another run.");
        id = record?.result?.job?.id;
      }
      if (id) {
        const job = await readJob(id, attempt);
        signal.throwIfAborted();
        if (job.id !== id) throw new Error("Unexpected simulation result.");
        if (job.status === "completed" || job.status === "failed") return job;
      }
      if (failures) progress("Waiting for simulation…");
      failures = 0;
    } catch (error) {
      signal.throwIfAborted();
      if (!attempt.aborted && !(error instanceof TypeError)) throw error;
      if (!failures) progress("Reconnecting…");
      delay = Math.min(1000 * 2 ** failures++, 15000);
    }
    await new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, delay);
      signal.addEventListener("abort", done, { once: true });
    });
  }
}
