import type { Diagnostic } from "../contracts/quantum-workspace";

export function quickFix(source: string, issue: Diagnostic, python: boolean) {
  if (issue.fix) return issue.fix;
  if (!python && issue.message === "Missing semicolon at the end of this statement.") {
    const at = issue.start + 1;
    return { kind: "semicolon" as const, edits: [{ start: at, end: at, text: ";" }] };
  }
  if (python && /expected ['"]:/i.test(issue.message)) {
    const start = issue.start - issue.column + 1;
    const line = source.slice(start).split("\n", 1)[0];
    const code = line.split("#", 1)[0].trimEnd();
    if (!/^\s*(?:async\s+)?(?:if|elif|else|for|while|class|def|with|try|except|finally)\b/.test(code) ||
        code.endsWith(":") || code.includes('"') || code.includes("'")) return;
    const at = start + code.length;
    if (issue.start !== at) return;
    return { kind: "colon" as const, edits: [{ start: at, end: at, text: ":" }] };
  }
}

export function applyFix(source: string, fix: NonNullable<ReturnType<typeof quickFix>>) {
  let boundary = source.length;
  let result = source;
  for (const { start, end, text } of [...fix.edits].sort((a, b) => b.start - a.start)) {
    if (!Number.isInteger(start) || !Number.isInteger(end) ||
        start < 0 || end < start || end > boundary) return source;
    result = result.slice(0, start) + text + result.slice(end);
    boundary = start;
  }
  return result;
}
