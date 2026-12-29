import type { CodeToken } from "./code-tokens.ts";
export type CodeMatch = { start: number; end: number };

export function findCodeMatches(
  source: string,
  query: string,
  matchCase = false,
): CodeMatch[] {
  if (!query) return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [
    ...source.matchAll(new RegExp(literal, matchCase ? "gu" : "giu")),
  ].map((match) => ({
    start: match.index!,
    end: match.index! + match[0].length,
  }));
}

type PaintedToken = CodeToken & { matched?: boolean; problem?: boolean };

export function markCodeMatch(
  tokens: PaintedToken[],
  start: number,
  end: number,
  mark: "matched" | "problem" = "matched",
): PaintedToken[] {
  if (end <= start || end <= 0) return tokens;
  let offset = 0;
  return tokens.flatMap((token) => {
    const from = Math.max(0, start - offset);
    const to = Math.min(token.text.length, end - offset);
    offset += token.text.length;
    if (to <= from) return [{ ...token, [mark]: false }];
    return [
      { ...token, text: token.text.slice(0, from), [mark]: false },
      { ...token, text: token.text.slice(from, to), [mark]: true },
      { ...token, text: token.text.slice(to), [mark]: false },
    ].filter((part) => part.text);
  });
}

/** Diagnostic offsets use UTF-16. Anchor a missing character at the line end. */
export function markDiagnostic(
  tokens: PaintedToken[],
  line: string,
  start: number,
  length: number,
) {
  let from = Math.max(0, Math.min(start, line.length - 1));
  let to = Math.max(from + 1, start + length);
  if (from && /[\uDC00-\uDFFF]/.test(line.charAt(from))) from--;
  if (/[\uDC00-\uDFFF]/.test(line.charAt(to))) to++;
  return markCodeMatch(tokens, from, to, "problem");
}
