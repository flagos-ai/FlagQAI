export type CodeToken = { text: string; kind: string };
export function codeTokenLines(tokens: CodeToken[]) {
  const lines: CodeToken[][] = [[]];
  for (const token of tokens) {
    const parts = token.text.split("\n");
    parts.forEach((text, index) => {
      if (index) lines.push([]);
      if (text) lines[lines.length - 1].push({ text, kind: token.kind });
    });
  }
  return lines;
}
export function codeTokens(
  source: string,
  language: "python" | "qasm" | "plain",
): CodeToken[] {
  if (language === "plain") return [{ text: source, kind: "plain" }];
  const pattern =
    language === "python"
      ? /#[^\n]*|(?:\b(?:[rRuUbBfF]|[rR][fFbB]|[fFbB][rR]))?(?:"""(?:\\[\s\S]|(?!""")[^\\])*(?:"""|$)|'''(?:\\[\s\S]|(?!''')[^\\])*(?:'''|$)|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_]\w*\b/g
      : /\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_]\w*\b/g;
  const keywords = new Set(
    language === "python"
      ? [
          "False",
          "None",
          "True",
          "__peg_parser__",
          "and",
          "as",
          "assert",
          "async",
          "await",
          "break",
          "class",
          "continue",
          "def",
          "del",
          "elif",
          "else",
          "except",
          "finally",
          "for",
          "from",
          "global",
          "if",
          "import",
          "in",
          "is",
          "lambda",
          "nonlocal",
          "not",
          "or",
          "pass",
          "raise",
          "return",
          "try",
          "while",
          "with",
          "yield",
        ]
      : [
          "OPENQASM",
          "include",
          "qreg",
          "creg",
          "qubit",
          "bit",
          "measure",
          "reset",
          "barrier",
        ],
  );
  const tokens: CodeToken[] = [];
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index!,
      text = match[0];
    if (index > cursor)
      tokens.push({ text: source.slice(cursor, index), kind: "plain" });
    const kind = (
      language === "python" ? text.startsWith("#") : text.startsWith("//")
    )
      ? "comment"
      : /^(?:[rRuUbBfF]|[rR][fFbB]|[fFbB][rR])?["']/.test(text)
        ? "string"
        : /^\d/.test(text)
          ? "number"
          : keywords.has(text)
            ? "keyword"
            : text === "pi"
              ? "constant"
              : /^\s*\(/.test(source.slice(index + text.length))
                ? "function"
                : "plain";
    tokens.push({ text, kind });
    cursor = index + text.length;
  }
  if (cursor < source.length)
    tokens.push({ text: source.slice(cursor), kind: "plain" });
  return tokens;
}
