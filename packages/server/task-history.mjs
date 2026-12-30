// A bounded display index. Native sessions remain the sole execution authority.
// Never retain prompts, arguments, outputs, permission inputs or approval tokens.
export function taskHistory(store, onError) {
  const rows = [];
  let current, user, timer, writing = Promise.resolve(), dirty = false;
  const calls = new Map();
  const permissions = new Map();
  const snapshot = () => rows.filter(row => row.messageId);
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (dirty && store && rows.some(row => row.messageId)) {
      dirty = false;
      const copy = structuredClone(snapshot());
      writing = writing.then(() => store.saveTimeline(copy)).catch(error => onError?.(error));
    }
    return writing;
  }
  function changed() {
    dirty = true;
    if (store && !timer) {
      timer = setTimeout(flush, 500);
      timer.unref();
    }
  }
  function append(step) {
    if (current.steps.length === 64) {
      current.steps.shift();
      current.truncated = true;
    }
    current.steps.push(step);
    changed();
  }
  function identify() {
    if (!user || !current || current.messageId) return;
    current.messageId = user.id;
    current.anchor = user.anchor;
    user = undefined;
    changed();
  }
  function finish(row, state, time) {
    row.state = state;
    row.endedAt = time;
    for (const step of row.steps) {
      if (step.state === 'running' || step.state === 'waiting') step.state = 'unverified';
    }
    changed();
  }
  function observe(event) {
    if (event.parentCallId) return;
    if (event.type === 'user.message' && event.source === 'user') {
      if (current?.messageId) return;
      user = { id: event.id, anchor: event.anchor };
      identify();
      return;
    }
    if (event.type === 'turn.start') {
      calls.clear();
      permissions.clear();
      current = undefined;
      if (event.origin !== 'user') return;
      current = { turn:event.turn, startedAt:event.time, state:'running', steps:[] };
      rows.unshift(current);
      if (rows.length > 40) rows.pop();
      identify();
      return;
    }
    if (!current || (event.turn !== undefined && event.turn !== current.turn)) return;
    if (event.type === 'tool.call') {
      const step = { kind:'tool', name:event.name.slice(0,96), time:event.time, state:'running' };
      calls.set(event.callId, step);
      append(step);
    } else if (event.type === 'tool.result') {
      const step = calls.get(event.callId);
      if (!step) return;
      calls.delete(event.callId);
      step.state = event.isError ? 'failed' : 'completed';
      step.endedAt = event.time;
      changed();
    } else if (event.type === 'permission.request') {
      const step = {kind:'approval', name:event.request.toolName.slice(0,96), state:'waiting'};
      permissions.set(event.request.requestId, step);
      current.state = 'waiting';
      append(step);
    } else if (event.type === 'permission.settled') {
      const step = permissions.get(event.requestId);
      if (!step) return;
      step.state = event.outcome;
      permissions.delete(event.requestId);
      if (!permissions.size) current.state = 'running';
      changed();
    } else if (event.type === 'turn.end') {
      finish(current, event.reason.kind, event.time);
      current = undefined;
    }
  }
  function project(task) {
    if (!task?.messageId) return;
    const row = rows.find(r => r.messageId === task.messageId && r.turn === task.turn);
    if (!row) return;
    if (task.checks && JSON.stringify(row.checks) !== JSON.stringify(task.checks)) {
      row.checks = task.checks;
      changed();
    }
    if (task.outcome && row.state !== task.outcome) {
      finish(row, task.outcome, task.endedAt);
    }
  }
  return {
    observe, project, flush, snapshot,
    async seed(history) {
      for (const event of history) observe(event);
      if (!store || !rows.length) return;
      // Some native transcripts omit ephemeral permission events on replay.
      // Only supplement identical turns, never resurrect a rewound turn.
      try {
        const prior = await store.timeline();
        for (const row of rows) {
          const old = prior.find(r => r.messageId === row.messageId && r.startedAt === row.startedAt && r.turn === row.turn);
          if (!old) continue;
          row.checks = old.checks;
          if (!row.steps.some(s => s.kind === 'approval')) {
            const merged = [...row.steps];
            old.steps.forEach((step,i) => { if (step.kind === 'approval') merged.splice(i,0,step); });
            if (merged.length > 64 || old.truncated) row.truncated = true;
            row.steps = merged.slice(-64);
          }
        }
      } catch (error) { onError?.(error); }
    },
  };
}
