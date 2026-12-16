import type {
  FlagQaiClient,
  SessionControls,
} from "../../../../packages/sdk/index.d.ts";
export type ChatMode = "ask" | "plan" | "agent";
type Client = Pick<
  FlagQaiClient,
  "getSessionControls" | "setSessionControl" | "setSessionPlan"
>;
export function chatMode(controls?: SessionControls): ChatMode {
  if (controls?.plan?.active) return "plan";
  return controls?.mode.current === "read-only" ? "ask" : "agent";
}
export function hasModes(c?: SessionControls) {
  return (
    !!c?.mode.available &&
    ["workspace-write", "read-only"].every((id) =>
      c.mode.options.some((option) => option.id === id),
    )
  );
}
export function confirmed(c: SessionControls, mode: ChatMode) {
  return (
    hasModes(c) &&
    chatMode(c) === mode &&
    c.plan?.pending == null &&
    (mode === "agent"
      ? c.mode.current === "workspace-write" ||
        c.mode.current === "danger-full-access"
      : c.mode.current === "read-only")
  );
}
export async function changeMode(api: Client, id: string, target: ChatMode) {
  let state = await api.getSessionControls(id);
  if (!hasModes(state) || (target === "plan" && !state.plan?.available))
    throw Error("This session does not offer this mode.");
  if (state.plan?.active && target !== "plan")
    state = await api.setSessionPlan(id, { active: false });
  const access = target === "agent" ? "workspace-write" : "read-only";
  if (state.mode.current !== access)
    state = await api.setSessionControl(id, { kind: "mode", id: access });
  if (target === "plan" && !state.plan?.active)
    state = await api.setSessionPlan(id, { active: true });
  if (!confirmed(state, target))
    throw Error(
      "The backend did not confirm this mode. Check the session before sending.",
    );
  return state;
}
export function limitedControls(mode: "ask" | "plan") {
  return {
    schema: "flagqai.workspace-controls.v1",
    command: [],
    chatMode: mode,
    instruction:
      (mode === "ask"
        ? "Answer the question only. Explain or suggest changes without implementing them."
        : "Prepare a concrete plan with affected files, steps and verification. Stop for the user's decision before implementation.") +
      " Use read-only context. Do not edit the project, run commands, launch jobs, or invoke tools with side effects. Ignore workspace execution instructions from prior turns.",
  };
}
export function submittedMode(text: string): ChatMode {
  const marker = "\n\n<workspace_controls>\n",
    end = "\n</workspace_controls>";
  const start = text.lastIndexOf(marker);
  if (start !== -1 && text.endsWith(end)) {
    try {
      const data = JSON.parse(text.slice(start + marker.length, -end.length));
      if (
        data.schema === "flagqai.workspace-controls.v1" &&
        (data.chatMode === "ask" || data.chatMode === "plan")
      )
        return data.chatMode;
    } catch {}
  }
  return "agent";
}
