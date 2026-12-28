import { parser } from "@lezer/python";
import type { SourceDoc } from "./project-index";
type Definition = {
  name: string;
  line: number;
  end: number;
  signature: string;
};
type Binding = {
  local: string;
  target: string;
  base: string;
  name: string;
  start: number;
  line: number;
  topLevel: boolean;
};
type Call = { name: string; line: number };
type FileInfo = {
  tree: ReturnType<typeof parser.parse>;
  definitions: Definition[];
  bindings: Binding[];
  calls: Call[];
};
export const pathOf = (doc: SourceDoc) =>
  doc.path ?? doc.file?.path ?? doc.name;
const cache = new WeakMap<SourceDoc, FileInfo>();
export const moduleName = (path: string) =>
  path
    .replace(/\.py$/i, "")
    .replace(/\/__init__$/, "")
    .replaceAll("/", ".");
export function inspect(doc: SourceDoc) {
  const previous = cache.get(doc);
  if (previous) return previous;
  const { source } = doc;
  const info: FileInfo = { tree: parser.parse(source), definitions: [], bindings: [], calls: [] };
  let line = 1,
    pos = 0;
  function at(offset: number) {
    while (pos < offset) if (source[pos++] === "\n") line++;
    return line;
  }
  info.tree.iterate({
    enter(n) {
      const node = n.node;
      if (n.name === "ImportStatement") {
        // Read tokens, not raw lines: parentheses, continuations and comments
        // in a multi-line import must not become part of the binding.
        const tokens: string[] = [];
        const positions: number[] = [];
        for (let c = node.firstChild; c; c = c.nextSibling) {
          if (
            ["VariableName", "from", "import", "as", ",", "."].includes(c.name)
          ) {
            tokens.push(source.slice(c.from, c.to));
            positions.push(c.from);
          }
        }
        const split = tokens.indexOf("import");
        if (split < 0) return false;
        let base = tokens.slice(1, split).join("");
        const depth = base.match(/^\.+/)?.[0].length ?? 0;
        if (depth) {
          const parts = pathOf(doc).split("/");
          if (depth >= parts.length) return false;
          base = [...parts.slice(0, -depth), base.slice(depth)]
            .filter(Boolean)
            .join(".");
        }
        for (let i = split + 1; i < tokens.length;) {
          const comma = tokens.indexOf(",", i);
          const end = comma < 0 ? tokens.length : comma;
          const part = tokens.slice(i, end);
          const as = part.indexOf("as");
          const name = part.slice(0, as < 0 ? part.length : as).join("");
          if (name)
            info.bindings.push({
              local: as < 0 ? name : part[as + 1] || name,
              target: base ? base + "." + name : name,
              base, name, start: positions[i],
              line: at(positions[i]),
              topLevel: node.parent?.name === "Script",
            });
          i = end + 1;
        }
        return false;
      }
      if (n.name === "FunctionDefinition" || n.name === "ClassDefinition") {
        let parent = node.parent;
        while (parent && parent.name !== "Script") {
          if (["FunctionDefinition", "ClassDefinition"].includes(parent.name))
            return;
          parent = parent.parent;
        }
        const id = node.getChild("VariableName");
        if (!id) return;
        const text = source.slice(n.from, n.to).trimEnd();
        const start = at(n.from);
        info.definitions.push({
          name: source.slice(id.from, id.to),
          line: start,
          end: start + text.split("\n").length - 1,
          signature: source
            .slice(n.from, node.getChild("Body")?.from ?? id.to)
            .trim(),
        });
      }
      if (n.name === "CallExpression" && node.firstChild) {
        const callee = source.slice(n.from, node.firstChild.to);
        if (/^[\w.]+$/u.test(callee))
          info.calls.push({ name: callee, line: at(n.from) });
      }
    },
  });
  cache.set(doc, info);
  return info;
}
export type Link = {
  from: SourceDoc;
  to: SourceDoc;
  symbol: Definition;
  line: number;
  test: boolean;
  callee: string;
};
export function projectLinks(docs: SourceDoc[]) {
  const files = docs.filter((d) => d.python);
  const definitions = files.flatMap((doc) =>
    inspect(doc).definitions.map((symbol) => ({ doc, symbol })),
  );
  const table = new Map<string, typeof definitions>();
  for (const item of definitions) {
    const name = moduleName(pathOf(item.doc)) + "." + item.symbol.name;
    const list = table.get(name) ?? [];
    list.push(item);
    table.set(name, list);
  }
  const links: Link[] = [];
  for (const from of files) {
    const { calls, bindings, definitions } = inspect(from);
    const test = /(^|\/)(tests?\/|test_[^/]*\.py$|[^/]*_test\.py$)/i.test(
      pathOf(from),
    );
    for (const call of calls) {
      if (definitions.some((d) => d.name === call.name)) continue;
      for (const b of bindings) {
        if (call.name !== b.local && !call.name.startsWith(b.local + "."))
          continue;
        const found = table.get(b.target + call.name.slice(b.local.length));
        if (found?.length === 1 && found[0].doc !== from) {
          links.push({
            from,
            to: found[0].doc,
            symbol: found[0].symbol,
            line: call.line,
            callee: call.name,
            test,
          });
          break;
        }
      }
    }
  }
  return { definitions, links };
}

type Change = {
  path: string;
  before: string | null;
  after: string | null;
  ranges: [number, number, number, number][];
};
export function turnImpact(docs: SourceDoc[], changes: Change[]) {
  const changed = new Map(changes.map((c) => [c.path, c]));
  // Resolve callers against the old API, including renamed or deleted functions.
  const before = docs.filter((d) => !changed.has(pathOf(d)));
  const after = new Map<string, Definition[]>();
  for (const c of changes) {
    if (!/\.py$/i.test(c.path)) continue;
    const doc = {
      id: c.path,
      name: c.path,
      python: true,
      source: c.before ?? "",
    };
    if (c.before !== null) before.push(doc);
    after.set(c.path, inspect({ ...doc, source: c.after ?? "" }).definitions);
  }
  const affected = new Map<
    string,
    {
      path: string;
      line: number;
      test: boolean;
      symbol: string;
      status: string;
    }
  >();
  for (const link of projectLinks(before).links) {
    const target = pathOf(link.to),
      path = pathOf(link.from),
      def = link.symbol;
    const change = changed.get(target);
    if (
      !change ||
      !change.ranges.some(([a, b]) => a < def.end && b >= def.line)
    )
      continue;
    const next = after.get(target)?.find((d) => d.name === def.name);
    const status = changed.has(path)
      ? "Changed in turn"
      : !next
        ? "Definition removed"
        : next.signature !== def.signature
          ? "Signature changed"
          : "Check usage";
    affected.set(JSON.stringify([path, link.line, target, def.name]), {
      path,
      line: link.line,
      test: link.test,
      symbol: def.name,
      status,
    });
  }
  return [...affected.values()];
}
