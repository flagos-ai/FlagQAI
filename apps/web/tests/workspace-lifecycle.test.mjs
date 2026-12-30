import test from "node:test";
import assert from "node:assert/strict";
import {
  onWorkspaceSuspend,
  onWorkspaceWake,
} from "../src/state/workspace-lifecycle.ts";

function browser(t) {
  let now = 0;
  const timers = new Set();
  t.mock.method(Date, "now", () => now);
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = Object.assign(new EventTarget(), {
    setInterval(fn) {
      timers.add(fn);
      return fn;
    },
    clearInterval: (fn) => timers.delete(fn),
  });
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  return (elapsed) => {
    now += elapsed;
    for (const tick of timers) tick();
  };
}

test("foreground sleep, frozen tabs and cached restores trigger a single wake", (t) => {
  const advance = browser(t);
  let wakes = 0;
  const stop = onWorkspaceWake(() => wakes++);
  for (let i = 0; i < 100; i++) advance(10000);
  window.dispatchEvent(new Event("focus"));
  assert.equal(wakes, 0);
  advance(60000);
  document.dispatchEvent(new Event("resume"));
  assert.equal(wakes, 1);
  document.hidden = true;
  advance(60000);
  assert.equal(wakes, 1);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(wakes, 2);
  const restore = Object.assign(new Event("pageshow"), { persisted: true });
  advance(2000);
  window.dispatchEvent(restore);
  assert.equal(wakes, 3);
  stop();
  advance(60000);
  document.dispatchEvent(new Event("resume"));
  window.dispatchEvent(restore);
  assert.equal(wakes, 3);
});

test("suspend flushes on hidden, freeze and pagehide and releases listeners", (t) => {
  browser(t);
  let saves = 0;
  const stop = onWorkspaceSuspend(() => saves++);
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(saves, 0);
  document.hidden = true;
  const suspend = () => {
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("freeze"));
    window.dispatchEvent(new Event("pagehide"));
  };
  suspend();
  assert.equal(saves, 3);
  stop();
  suspend();
  assert.equal(saves, 3);
});
