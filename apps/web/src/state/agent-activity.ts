import type { SessionViewRow } from "../../../../packages/sdk/index.d.ts";
import { workbenchActivity } from "./workbench-activity.ts";
export type Tool = NonNullable<SessionViewRow["tool"]>;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const word = (value: unknown) => (typeof value === "string" ? value : "");
// Process output is data: remove terminal controls before putting it in the DOM.
export function cleanToolOutput(value: string) {
  return value
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .split("\n")
    .map((line) =>
      line
        .replace(/\r$/, "")
        .split("\r")
        .at(-1)!
        .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "")
        .replace(/\t/g, "    "),
    )
    .join("\n");
}
export function activityDuration(ms: number | undefined) {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  return ms < 1000
    ? `${Math.max(0, Math.round(ms))} ms`
    : `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
}
export function toolPresentation(tool: Tool) {
  const view = object(tool.resultView ?? tool.callView),
    raw = tool.argsFull || tool.argsText || "";
  let args: Record<string, unknown> = {};
  try {
    args = object(JSON.parse(raw));
  } catch {
    /* Incomplete streamed arguments stay readable. */
  }
  const detail =
    word(view.title) ||
    word(args.command) ||
    (Array.isArray(args.paths)
      ? args.paths.map(word).filter(Boolean).join(", ")
      : "") ||
    word(args.file_path) ||
    word(args.path) ||
    word(args.file) ||
    word(args.pattern) ||
    word(args.query) ||
    raw;
  let body = tool.errorText || tool.resultFull || tool.resultText || "";
  if (!tool.errorText) {
    if (view.card === "terminal" && typeof view.output === "string")
      body = view.output;
    else if (Array.isArray(view.content))
      body = view.content.map((part) => word(object(part).text)).join("");
    else if (view.card === "search") {
      if (Array.isArray(view.paths)) body = view.paths.map(word).join("\n");
      else if (Array.isArray(view.files))
        body = view.files
          .map((file) => {
            const f = object(file);
            return (
              word(f.path) +
              "\n" +
              (Array.isArray(f.matches)
                ? f.matches
                    .map((m) => {
                      const match = object(m);
                      return `${match.lineNumber}: ${word(match.line)}`;
                    })
                    .join("\n")
                : "")
            );
          })
          .join("\n");
    } else if (view.card === "diff" && Array.isArray(view.diffs))
      body = view.diffs
        .map((file) => {
          const f = object(file);
          return (
            word(f.path) +
            "\n" +
            (typeof f.patch === "string"
              ? f.patch
              : word(f.oldText)
                  .split("\n")
                  .map((l) => "- " + l)
                  .join("\n") +
                "\n" +
                word(f.newText)
                  .split("\n")
                  .map((l) => "+ " + l)
                  .join("\n"))
          );
        })
        .join("\n");
  }
  const category = toolCategory(tool);
  const workbench = workbenchActivity(
    tool.name,
    args,
    cleanToolOutput(body),
    !!tool.errorText || tool.status === "error",
  );
  return {
    label: workbench?.label || tool.name,
    workbench: !!workbench,
    status: workbench?.status,
    tone: workbench?.tone,
    runningLabel: workbench?.runningLabel,
    runId: workbench?.runId,
    detail: cleanToolOutput(workbench ? workbench.detail : detail)
      .replace(/\s+/g, " ")
      .slice(0, 480),
    body: cleanToolOutput(workbench ? workbench.body : body),
    category,
    diff:
      view.card === "diff" ||
      (category === "mutate" && /^(@@|[+-])/m.test(body)),
    exit: typeof view.exitCode === "number" ? view.exitCode : undefined,
  };
}
export function previewOutput(text: string, live = false) {
  const lines = cleanToolOutput(text).trimEnd().split("\n");
  const limit = live ? 5 : 3;
  return {
    text: (live ? lines.slice(-limit) : lines.slice(0, limit)).join("\n"),
    omitted: Math.max(0, lines.length - limit),
  };
}

export function toolCategory(tool: Tool) {
  const view = object(tool.resultView ?? tool.callView);
  return view.category === "mutate" ||
    /^(edit|write|multiedit|notebookedit|file change|apply_patch|edit_file|write_file)$/i.test(
      tool.name,
    )
    ? "mutate"
    : view.category === "exec" ||
        /^(bash|bashpersistent|sh|shell|terminal|powershell|command|exec_command)$/i.test(
          tool.name,
        )
      ? "exec"
      : /^(read|read_file|readfile|glob|grep|search|list_dir|ls)$/i.test(
            tool.name,
          ) ||
          view.category === "read" ||
          view.card === "search"
        ? "read"
        : "other";
}

// Prefer in-flight calls even when a concurrent tool finished more recently.
export function liveTools(rows: SessionViewRow[]) {
  const tools = rows.flatMap((row) => (row.tool ? [row.tool] : []));
  const busy = (t: Tool) => t.status === "pending" || t.status === "running";
  return [...tools.filter((t) => !busy(t)), ...tools.filter(busy)]
    .slice(-3)
    .map((tool) => {
      const p = toolPresentation(tool);
      const failed =
        tool.status === "error" ||
        !!tool.errorText ||
        p.tone === "error" ||
        (p.exit !== undefined && p.exit !== 0);
      const state = busy(tool)
        ? tool.status
        : failed
          ? "failed"
          : tool.status === "cancelled"
            ? "cancelled"
            : "done";
      let args: Record<string, unknown> = {};
      try {
        args = object(JSON.parse(tool.argsFull || tool.argsText || ""));
      } catch {}
      const path =
        word(args.file_path) ||
        word(args.filePath) ||
        word(args.path) ||
        word(args.file) ||
        (Array.isArray(args.paths)
          ? args.paths.map(word).filter(Boolean).join(", ")
          : "");
      const command = word(args.command);
      const paths = command.match(
        /[\w./-]+\.(?:py|qasm|ipynb|fqx|tsx?|jsx?|json)\b/g,
      );
      const target =
        path ||
        paths?.join(", ") ||
        word(object(tool.callView).title) ||
        word(args.pattern) ||
        command.trim().split(/\s+/)[0] ||
        p.label;
      return {
        id: tool.callId,
        state,
        category: p.category,
        target: cleanToolOutput(target).slice(0, 300),
        label: { read: "Read", mutate: "Edit", exec: "Run", other: "Tool" }[
          p.category
        ],
      };
    });
}
