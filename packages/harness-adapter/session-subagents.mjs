// SPDX-License-Identifier: MIT
// Derived from dsh-TUI; see session-log/LICENSE and README.md for provenance.
import { randomUUID } from 'node:crypto';

/** Observe direct child runs. Only DSH owns interruption and inbox delivery. */
export function createNativeSubagentsCapability(bindings) {
  const { agent, createTranslator, readChildTranscriptPage } = bindings;
  const service = bindings.service;
  const lookupChild = bindings.lookupChild;
  const parentSessionId = String(agent.session.id);
  const capture = { sessionId: parentSessionId, generation: 0, session: agent.session };
  const controller = new AbortController();
  const states = new Map();
  const usageListeners = new Set();
  function notify(sample) {
    for (const listener of usageListeners) {
      try { listener(sample); } catch { /* Accounting cannot break native delivery. */ }
    }
  }
  let sequence = 0;
  // Replay only verified child tails. Durable history never grants a live run token.
  const history = new Map();
  const reader = {
    capture: () => controller.signal.aborted ? undefined : capture,
    isCurrent: value => value === capture && !controller.signal.aborted,
    subagents: service, persistence: bindings.persistence, sessionsStore: bindings.sessionsStore,
    lookupChild, createTranslator, ownerSignal: controller.signal,
  };
  async function recover(id) {
    if (states.has(id) || lookupChild(id)?.status === 'running') return;
    const cached = history.get(id);
    if (cached && (cached.result || cached.until > Date.now())) return cached.task;
    const entry = { until: Date.now() + 30000 };
    history.set(id, entry);
    entry.task = (async () => {
      let start, end, lastTool;
      const page = await readChildTranscriptPage({ ...reader, createTranslator() {
        const translator = createTranslator();
        return { translateEvent(event) {
          if (event.type === 'turn/start') {
            start = event.time;
            end = lastTool = undefined;
          }
          if (event.type === 'turn/end') end = event;
          if (event.type === 'tool/call') lastTool = event.data.name;
          return translator.translateEvent(event);
        } };
      } }, id);
      if (!page || !end || controller.signal.aborted || states.has(id) || lookupChild(id)?.status === 'running') return;
      const reason = end.data.reason.kind;
      const reply = page.events.findLast(e => e.type === 'assistant.message' && e.turn === end.data.turn);
      entry.result = {
        status: reason === 'completed' ? 'completed' : ['aborted', 'interrupted'].includes(reason) ? 'cancelled' : 'failed',
        startedAt: start, durationMs: start === undefined ? undefined : Math.max(0, end.time - start),
        lastTool, summary: reply?.blocks.filter(b => b.type === 'text').map(b => b.text).join('\n').slice(-4096),
      };
    })().catch(() => { /* Missing logs must not disable live controls. */ });
    return entry.task;
  }
  function reserve(id, file) {
    const state = states.get(id);
    if (state?.status !== 'running') return true;
    const path = bindings.reviewPath?.(file);
    if (!path) return true;
    for (const other of states.values()) {
      if (other === state || other.status !== 'running' || !other.reserved.has(path)) continue;
      state.overlap.add(path);
      other.overlap.add(path);
      return false;
    }
    if (state.reserved.size >= 100 && !state.reserved.has(path)) return false;
    state.reserved.add(path);
    return true;
  }
  const owns = async (id) => (await service()?.listChildren?.(parentSessionId, controller.signal))?.some(child => child.id === id) === true;
  function controlFor(child, state, live) {
    if (!state?.runId || state.pending || controller.signal.aborted) return;
    if (state.status === 'running' && service()?.interrupt)
      return { action: 'interrupt', runId: state.runId };
    // Team retries require a fresh isolated checkout and a checked dependency graph.
    if (child.id.startsWith('team-')) return;
    if (child.mode === 'continuable' && service()?.prompt && live?.status !== 'running' &&
        (state.status === 'cancelled' || state.status === 'failed') && state.reason !== 'refusal')
      return { action: 'retry', runId: state.runId };
  }
  function recordTool(subject, event) {
    const state = states.get(String(subject.id));
    if (state?.status !== 'running' || controller.signal.aborted) return;
    if (event.type === 'assistant/message' && usageListeners.size) {
      // A streamed chunk and its durable message describe the same call.
      const usage = event.data?.usage;
      if (!usage || !Number.isSafeInteger(event.seq) || event.seq <= state.usageSeq) return;
      const id = String(subject.id);
      const route = lookupChild(id)?.options;
      const counts = [usage.inputTokens ?? usage.input, usage.outputTokens ?? usage.output,
        usage.cacheReadTokens ?? 0, usage.cacheWriteTokens ?? 0];
      if (!counts.every(n => Number.isSafeInteger(n) && n >= 0) || !counts.some(Boolean)) return;
      state.usageSeq = event.seq;
      const [input, output, cacheRead, cacheWrite] = counts;
      notify({ id, time: event.time, model: route?.model, provider: route?.provider,
        usage: { input, output, cacheRead, cacheWrite } });
      return;
    }
    if (event.type !== 'tool/call' && event.type !== 'tool/result') return;
    try {
      for (const entry of state.translator.translateEvent(event)) {
        if (entry.type === 'tool.call') state.lastTool = entry.name;
        if (entry.type !== 'tool.result' || entry.isError || entry.presentation?.card !== 'diff') continue;
        for (const diff of entry.presentation.diffs) {
          for (const file of [diff.path, diff.movePath]) {
            if (!file || state.files.size >= 100) continue;
            const path = bindings.reviewPath?.(file);
            if (!path || path.length > 512) continue;
            state.files.add(path);
            for (const other of states.values()) {
              if (other === state || other.closed < state.opened || !other.files.has(path)) continue;
              state.overlap.add(path);
              other.overlap.add(path);
            }
          }
        }
      }
    } catch { /* A malformed presentation must not affect native execution. */ }
  }
  const capability = service()?.listChildren === undefined ? undefined : {
    watchUsage(listener) {
      usageListeners.add(listener);
      return () => usageListeners.delete(listener);
    },
    async list() {
      controller.signal.throwIfAborted();
      const roster = await service().listChildren(parentSessionId, controller.signal);
      controller.signal.throwIfAborted();
      if (bindings.persistence() !== undefined) {
        const recent = roster.slice(-16);
        for (let i = 0; i < recent.length; i += 4) {
          await Promise.all(recent.slice(i, i + 4).map(({ id }) => recover(id)));
          controller.signal.throwIfAborted();
        }
        for (const id of history.keys()) if (!recent.some(child => child.id === id)) history.delete(id);
      }
      return roster.slice(-100).map(child => {
        const live = lookupChild(child.id);
        const state = states.get(child.id);
        return { id: child.id, parentSessionId, description: (child.label ?? 'Subagent task').slice(0, 2048), mode: child.mode,
          status: state?.status ?? (live?.status === 'running' ? 'running' : 'unknown'),
          createdAt: child.createdAt,
          ...(!state && live?.status !== 'running' && history.get(child.id)?.result),
          ...(state && {
            startedAt: state.startedAt, durationMs: state.endedAt === undefined ? undefined : Math.max(0, state.endedAt - state.startedAt),
            lastTool: state.lastTool, control: controlFor(child, state, live), pending: state.pending,
            overlap: [...state.overlap].slice(0, 20),
          }),
          ...(live?.options?.model === undefined ? {} : { model: live.options.model }),
          ...(state?.summary === undefined ? {} : { summary: state.summary }), };
      });
    },
    async control(id, input) {
      const child = (await service()?.listChildren?.(parentSessionId, controller.signal))?.find(item => item.id === id);
      const state = states.get(id);
      const current = child && controlFor(child, state, lookupChild(id));
      if (!current || current.runId !== input.runId || current.action !== input.action) return false;
      // Fence concurrent clicks and stale commands across run boundaries.
      state.pending = input.action;
      try {
        if (input.action === 'interrupt') {
          service().interrupt(id, { kind: 'user', parentSessionId });
        } else {
          await service().prompt({
            requestId: state.requestId ??= randomUUID(), parentSessionId, childSessionId: id,
            mode: 'continuable', delivery: 'queue',
            content: [{ type: 'text', text: 'Continue your previous assignment from its last confirmed result. Check existing edits and jobs first. Do not repeat completed actions or resubmit operations with uncertain outcomes.' }],
          }, controller.signal);
        }
        return true;
      } catch (error) {
        state.pending = undefined;
        throw error;
      }
    },
    async interrupt(id) {
      if (!await owns(id) || service()?.interrupt === undefined)
        return false;
      service().interrupt(id, { kind: 'ancestor', agent });
      return true;
    },
    ...(bindings.persistence() === undefined ? {} : { async history(id, window) {
        const page = await readChildTranscriptPage(reader, id, window);
        if (page === null)
          throw new Error('Subagent is not a direct child of this session');
        return page;
      } }),
  };
  return {
    capability,
    observe() {
      if (capability === undefined)
        return () => { };
      let active = true;
      const start = bindings.onStart((function (run) {
        if (!active || controller.signal.aborted || bindings.carrierKeyOf(this) !== agent)
          return;
        notify({ id: run.id });
        const usageSeq = states.get(run.id)?.usageSeq ?? -1;
        history.delete(run.id);
        states.delete(run.id);
        states.set(run.id, { usageSeq, runId: run.runId, status: 'running', startedAt: Date.now(), opened: ++sequence,
          reserved: new Set(), translator: createTranslator(), files: new Set(), overlap: new Set() });
        if (states.size > 100)
          states.delete(states.keys().next().value);
      }));
      let end, tools, guard;
      try {
        guard = bindings.onWrite?.(reserve);
        tools = bindings.onSession?.(recordTool);
        end = bindings.onEnd((function (run) {
          if (!active || controller.signal.aborted || bindings.carrierKeyOf(this) !== agent)
            return;
          const prior = states.get(run.id);
          if (!prior || (run.runId !== undefined && prior.runId !== run.runId))
            return;
          states.set(run.id, { ...prior, translator: undefined, pending: undefined, endedAt: Date.now(), closed: ++sequence, reason: run.stopReason,
            status: run.stopReason === 'completed' ? 'completed' : ['cancelled', 'aborted'].includes(run.stopReason ?? '') ? 'cancelled' : 'failed',
            summary: run.lastAssistantMessage?.map(block => typeof block.text === 'string' ? block.text : '').join('\n').slice(-4096),
          });
        }));
      }
      catch (error) {
        guard?.();
        tools?.();
        start();
        throw error;
      }
      return () => { active = false; try {
        start();
      }
      finally {
        guard?.();
        tools?.();
        end();
      } };
    },
    dispose() { controller.abort(); usageListeners.clear(); states.clear(); history.clear(); },
  };
}
