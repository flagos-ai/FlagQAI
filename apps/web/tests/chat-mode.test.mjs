import assert from "node:assert/strict";
import test from "node:test";
import {
  chatMode,
  changeMode,
  confirmed,
  limitedControls,
  submittedMode,
} from "../src/state/chat-mode.ts";
import { platformMessage } from "../src/state/agent-attachments.ts";
import {
  emptyAgentView,
  applyAgentRecord,
  splitWorkspaceContext,
} from "../src/state/agent-view.ts";
function client() {
  const state = {
    mode: {
      available: true,
      current: "workspace-write",
      options: [{ id: "read-only" }, { id: "workspace-write" }],
    },
    plan: { available: true, active: false, pending: null },
  };
  return {
    getSessionControls: async () => state,
    setSessionControl: async (_, { id }) => {
      state.mode.current = id;
      return state;
    },
    setSessionPlan: async (_, { active }) => {
      state.plan.active = active;
      state.mode.current = active ? "read-only" : "workspace-write";
      return state;
    },
  };
}
test("DSH restoration after native plan exit still ends with Ask read-only", async () => {
  const api = client();
  for (const mode of ["plan", "ask", "agent", "ask", "plan", "agent"]) {
    const c = await changeMode(api, "s", mode);
    assert.ok(confirmed(c, mode));
    const view = applyAgentRecord(emptyAgentView(), {
      id: 1,
      event: { type: "session.controls", controls: c },
    });
    assert.equal(chatMode(view.controls), mode);
  }
});
test("mismatched permissions, unsupported backends and pending changes are not confirmation", async () => {
  const api = client();
  api.setSessionControl = api.getSessionControls;
  await assert.rejects(changeMode(api, "s", "ask"), /confirm/);
  const c = await api.getSessionControls();
  c.plan.pending = true;
  assert.equal(confirmed(c, "agent"), false);
  c.mode.available = false;
  await assert.rejects(changeMode(api, "s", "plan"), /not offer/);
});
test("read-only messages retain mode on retry without workspace commands or visible metadata", () => {
  for (const mode of ["ask", "plan"]) {
    const controls = limitedControls(mode);
    assert.deepEqual(controls.command, []);
    const text = platformMessage("问题", controls);
    assert.equal(submittedMode(text), mode);
    assert.deepEqual(splitWorkspaceContext(text), { text: "问题" });
  }
  assert.equal(submittedMode("regular"), "agent");
});
