import type { SourceDoc } from "./project-index";
export type Options = {
  query: string;
  exact: boolean;
  word: boolean;
  regex: boolean;
  include: string;
  exclude: string;
};
export type Hit = {
  start: number;
  end: number;
  line: number;
  captures?: (string | undefined)[];
  named?: Record<string, string>;
};
export type Group = { doc: SourceDoc; hits: Hit[] };
const escape = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");

function globs(value: string) {
  return value
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((pattern) => {
      const p = pattern.replace(/^\.\//, "").replace(/\/$/, "/**");
      const parts = p.match(/\*\*\/|\*\*|./gu) ?? [];
      const expr = parts
        .map((x) =>
          x === "**/"
            ? "(?:.*/)?"
            : x === "**"
              ? ".*"
              : x === "*"
                ? "[^/]*"
                : x === "?"
                  ? "[^/]"
                  : escape(x),
        )
        .join("");
      return new RegExp((p.includes("/") ? "^" : "(?:^|/)") + expr + "$", "u");
    });
}
export function matcher(options: Options) {
  const include = globs(options.include),
    exclude = globs(options.exclude);
  const pattern = options.regex ? options.query : escape(options.query);
  const re = new RegExp(
    options.word
      ? "(?<![\\p{L}\\p{M}\\p{N}_])(?:" + pattern + ")(?![\\p{L}\\p{M}\\p{N}_])"
      : pattern,
    options.exact ? "gmu" : "gimu",
  );
  return {
    accepts(path: string) {
      return (
        (!include.length || include.some((p) => p.test(path))) &&
        !exclude.some((p) => p.test(path))
      );
    },
    find(source: string, limit: number) {
      const hits: Hit[] = [];
      let line = 1,
        prev = 0;
      for (const m of source.matchAll(re)) {
        const start = m.index!;
        for (; prev < start; prev++) if (source[prev] === "\n") line++;
        hits.push({
          start,
          end: start + m[0].length,
          line,
          ...(options.regex && m.length > 1
            ? { captures: m.slice(1), named: m.groups }
            : {}),
        });
        if (hits.length >= limit) break;
      }
      return hits;
    },
  };
}
export function substitute(
  { doc, hits }: Group,
  value: string,
  regex: boolean,
) {
  const max = doc.document ? 2 * 1024 * 1024 : 32768;
  let result = "",
    pos = 0;
  for (const hit of hits) {
    result += doc.source.slice(pos, hit.start);
    result += regex
      ? value.replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (raw, key: string) => {
          if (key === "$") return "$";
          if (key === "&") return doc.source.slice(hit.start, hit.end);
          if (key.startsWith("<"))
            return hit.named ? (hit.named[key.slice(1, -1)] ?? "") : raw;
          if (+key > 0 && +key <= (hit.captures?.length ?? 0))
            return hit.captures![+key - 1] ?? "";
          if (
            key.length === 2 &&
            +key[0] > 0 &&
            +key[0] <= (hit.captures?.length ?? 0)
          )
            return (hit.captures![+key[0] - 1] ?? "") + key[1];
          return raw;
        })
      : value;
    if (result.length > max) throw Error(doc.path ?? doc.name);
    pos = hit.end;
  }
  result += doc.source.slice(pos);
  if (new TextEncoder().encode(result).length > max)
    throw Error(doc.path ?? doc.name);
  return { ...doc, after: result };
}
