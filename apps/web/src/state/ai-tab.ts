import { proposeEdit } from "../../../../packages/workspace-service/selection-edit.mts";
import type { FlagQaiClient } from "../../../../packages/sdk/index.d.ts";
import type { EditorOptions } from "./editor-assist";
export function validModel(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const v = JSON.parse(value);
    return (
      Array.isArray(v) &&
      v.length === 2 &&
      v.every((x) => typeof x === "string" && x.length > 0)
    );
  } catch {
    return false;
  }
}
export function cleanInsertion(source: string, offset: number, text: string) {
  const prefix = source.slice(0, offset),
    line = prefix.slice(prefix.lastIndexOf("\n") + 1);
  let result = text.replace(/\n+$/, "");
  if (line.trim() && result.startsWith(line))
    result = result.slice(line.length);
  if (
    !result.trim() ||
    result.length > 700 ||
    result.split("\n").length > 6 ||
    result.includes("```") ||
    source.slice(offset).startsWith(result) ||
    prefix.endsWith(result)
  )
    return "";
  return result;
}
export async function suggestCode(
  client: FlagQaiClient,
  options: EditorOptions,
  cwd: string,
  source: string,
  offset: number,
  language: string,
  signal: AbortSignal,
  related?: { path: string; code: string }[],
) {
  if (
    !options.aiBackend ||
    !cwd ||
    !source.slice(0, offset).trim() ||
    (offset !== source.length && source[offset] !== "\n")
  )
    return "";
  const [provider, model] = options.aiModel ? JSON.parse(options.aiModel) : [];
  const response = await proposeEdit(
    client,
    {
      cwd,
      language: language === "python" ? "python" : "qasm",
      backendId: options.aiBackend,
      selection: source.slice(Math.max(0, offset - 3200), offset),
      instruction: "Complete at caret",
      completion: {
        related: options.projectContext ? related : undefined,
        suffix: source.slice(offset, offset + 800),
        model: model ? { provider, model } : undefined,
      },
    },
    signal,
  );
  return signal.aborted ? "" : cleanInsertion(source, offset, response);
}

export function nextWord(text: string) {
  return /^\s*(?:[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+)/u.exec(text)?.[0] ?? text;
}
