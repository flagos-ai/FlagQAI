import { teamReports } from "./workbench-activity.ts";
import { toolPresentation } from "./agent-activity.ts";
import { transcriptTurns } from "./agent-turns.ts";
import type { AgentView } from "./agent-view";
import type {
  SessionSubagentView,
  SessionTodoItem,
  SessionViewRow,
} from "../../../../packages/sdk/index.d.ts";
export type ChildActivity = {
  id: string;
  description: string;
  status: string;
  startedAt?: number;
  durationMs?: number;
  control?: SessionSubagentView["control"];
  pending?: SessionSubagentView["pending"];
  overlap?: string[];
  model?: string;
  summary?: string;
  lastTool?: string;
  output?: string[];
  error?: string;
};
export type TurnProgress = {
  todos?: SessionTodoItem[];
  children?: Record<string, ChildActivity>;
};
export function todoItems(input: unknown): SessionTodoItem[] {
  if (!Array.isArray(input)) return [];
  return input.filter(
    (item): item is SessionTodoItem =>
      !!item &&
      typeof item.content === "string" &&
      ["pending", "in_progress", "completed"].includes(item.status),
  );
}
export function nativeChild(row: SessionViewRow): ChildActivity | undefined {
  const child = row.subagent;
  if (!child) return;
  return {
    id: child.agentId,
    description: child.description,
    status: child.status,
    startedAt: child.startedAt,
    durationMs: child.durationMs,
    model: child.model,
    summary: child.summary,
    output: child.outputLines,
    error: child.error,
  };
}
export function mergeChildren(
  progress: TurnProgress | undefined,
  rows: SessionViewRow[],
  roster: SessionSubagentView[],
) {
  const children = new Map<string, ChildActivity>();
  for (const child of roster)
    children.set(child.id, {
      id: child.id,
      description: child.description,
      status: child.status,
      model: child.model,
      summary: child.summary,
      startedAt: child.createdAt,
    });
  for (const row of rows) {
    const child = nativeChild(row);
    if (child) children.set(child.id, { ...children.get(child.id), ...child });
  }
  for (const child of Object.values(progress?.children || {}))
    children.set(child.id, { ...children.get(child.id), ...child });
  // Native run metadata supersedes older transcript rows after a continuation.
  for (const item of roster) {
    const child = children.get(item.id)!;
    if (item.startedAt === undefined && !item.control && !item.pending) continue;
    children.set(item.id, {
      ...child, status: item.status, control: item.control, pending: item.pending,
      overlap: item.overlap, startedAt: item.startedAt ?? child.startedAt,
      durationMs: item.durationMs, lastTool: item.lastTool ?? child.lastTool,
      summary: item.summary ?? (item.status === "running" ? undefined : child.summary),
    });
  }
  return [...children.values()];
}
export function childTranscript(
  events: Array<{ type: string; [key: string]: unknown }>,
) {
  return events.flatMap((event) => {
    const blocks = Array.isArray(event.blocks) ? event.blocks : [];
    const text =
      typeof event.text === "string"
        ? event.text
        : blocks
            .map((block) => (typeof block.text === "string" ? block.text : ""))
            .join("\n");
    if (["assistant.message", "user.message"].includes(event.type) && text)
      return [
        {
          label: event.type === "assistant.message" ? "Subagent" : "Task",
          text,
          code: false,
        },
      ];
    if (event.type === "tool.call")
      return [
        {
          label: String(event.name || "Tool"),
          text: typeof event.argsJson === "string" ? event.argsJson : "",
          code: true,
        },
      ];
    if (event.type === "tool.result" && text)
      return [
        {
          label: event.isError ? "Tool error" : "Tool result",
          text,
          code: true,
        },
      ];
    return [];
  });
}

export const childRunning = (child: ChildActivity) =>
  ["starting", "running"].includes(child.status);

export function progressTurns(view: AgentView, roster: SessionSubagentView[]) {
  const turns = transcriptTurns(view);
  const start = (seq: number | undefined) =>
    seq === undefined
      ? undefined
      : (view.turnTimings?.[seq]?.startedAt ??
        (view.activeTiming?.userSeq === seq
          ? view.activeTiming.startedAt
          : undefined));
  return turns.map((turn, index) => {
    const seq = turn.rows.find((row) => row.kind === "user")?.seq;
    const progress = seq === undefined ? undefined : view.progress?.[seq];
    const startedAt = start(seq);
    const nextStart = start(
      turns[index + 1]?.rows.find((row) => row.kind === "user")?.seq,
    );
    const catalog = roster.filter(
      (child) =>
        startedAt !== undefined &&
        (child.startedAt ?? child.createdAt) >= startedAt &&
        (nextStart === undefined || (child.startedAt ?? child.createdAt) < nextStart),
    );
    return {
      ...turn,
      progress,
      children: mergeChildren(progress, turn.rows, catalog),
    };
  });
}
export function currentTurnActivity(
  turn:
    | {
        active: boolean;
        rows: SessionViewRow[];
        progress?: TurnProgress;
      }
    | undefined,
) {
  if (!turn?.active) return "";
  let lastTool = "";
  for (let index = turn.rows.length - 1; index >= 0; index--) {
    const row = turn.rows[index];
    if (row.kind !== "tool" || !row.tool?.name) continue;
    if (row.tool.status === "running" || row.tool.status === "pending")
      return row.tool.name;
    if (!lastTool && ["ok", "error"].includes(row.tool.status))
      lastTool = `Last tool · ${row.tool.name}`;
  }
  return (
    turn.progress?.todos?.find((item) => item.status === "in_progress")
      ?.content || lastTool
  );
}

export function dockProgress(view: AgentView, roster: SessionSubagentView[]) {
  const children = new Map<string, ChildActivity>();
  const turns = progressTurns(view, roster);
  for (const turn of turns)
    for (const child of turn.children) {
      if (turn.active || childRunning(child)) children.set(child.id, child);
      else children.delete(child.id);
    }
  // A child may outlive its parent turn or the retained transcript window.
  for (const child of mergeChildren(undefined, [], roster)) {
    if (child.control || child.pending || childRunning(child) || child.overlap?.length)
      children.set(child.id, { ...children.get(child.id), ...child });
    else if (child.startedAt !== undefined && !view.working) children.delete(child.id);
  }
  const todos = turns.find(turn => turn.active)?.progress?.todos ?? [];
  return { children: [...children.values()], todos };
}

/** A bounded native-event summary, never an estimate of scientific progress. */
export function liveActivitySummary(
  rows: SessionViewRow[],
  status: string,
  currentTask?: string,
) {
  const task = currentTask ? `Current task · ${currentTask}` : "";
  const withTask = (detail: string) =>
    [detail, task].filter(Boolean).join(" · ");
  if (status !== "Working") return { label: status, detail: "" };
  const active = [...rows]
    .reverse()
    .find(
      (row) => row.tool && ["running", "pending"].includes(row.tool.status),
    );
  if (active?.tool) {
    const tool = toolPresentation(active.tool);
    return {
      label: tool.label,
      detail: withTask(tool.detail || "Waiting for tool output."),
    };
  }
  const latest = [...rows]
    .reverse()
    .find((row) => ["reasoning", "assistant", "tool"].includes(row.kind));
  const previous = [...rows].reverse().find((row) => row.tool)?.tool;
  if (previous) {
    const tool = toolPresentation(previous);
    const failed =
      previous.status === "error" ||
      !!previous.errorText ||
      (tool.exit !== undefined && tool.exit !== 0);
    return {
      label: latest?.kind === "reasoning" ? "Thinking" : "Working",
      detail: withTask(
        `Last tool · ${tool.label} · ${failed ? "Failed" : tool.status || "Finished"}${tool.detail ? " · " + tool.detail : ""}`,
      ),
    };
  }
  return {
    label: latest?.kind === "reasoning" ? "Thinking" : "Working",
    detail: task,
  };
}

// Read the current turn only. Missing or truncated tool output is never success.
export function teamReview(view: AgentView) {
  for (let i = view.order.length - 1; i >= 0; i--) {
    const row = view.rows[view.order[i]];
    if (row?.kind === "user") return;
    const tool = row?.tool;
    if (tool?.name !== "workbench_team") continue;
    try {
      return teamReports(JSON.parse(tool.resultFull || tool.resultText || "").reports);
    } catch { return; }
  }
}
