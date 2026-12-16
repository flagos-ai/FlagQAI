import type { AgentEventRecord } from "../sdk/index.d.ts";

export type TurnReply = {
  id: string;
  turn: unknown;
  text: string;
  outcome?: string;
};
// Only a final message from the exact requested turn may be used as a result.
export function turnReply(
  previous: TurnReply | undefined,
  event: AgentEventRecord["event"],
) {
  // DSH supplies the turn number on turn.start, Codex also on user.message.
  if (event.type === "turn.start")
    return { id: "", turn: event.turn, text: "" };
  if (
    event.type === "user.message" &&
    event.source === "user" &&
    typeof event.id === "string"
  )
    return { id: event.id, turn: event.turn ?? previous?.turn, text: "" };
  if (
    !previous ||
    previous.outcome ||
    event.turn !== previous.turn ||
    event.parentCallId
  )
    return previous;
  if (
    event.type === "assistant.message" &&
    event.canonical &&
    !event.interrupted &&
    Array.isArray(event.blocks)
  )
    return {
      ...previous,
      text: event.blocks
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n"),
    };
  if (event.type === "turn.end")
    return {
      ...previous,
      outcome: (event.reason as { kind?: string })?.kind || "unknown",
    };
  return previous;
}
