import type { FileOperation } from "../api/projects";
import type { SourceDoc } from "./project-index";
import { inspect, pathOf, moduleName } from "./project-links.ts";
import { reserved } from "./project-python.ts";

export type ImportEdit = { path: string; before: string; after: string; revision: string };
export type MovePlan = { id: string; hash: string; actions: FileOperation[]; edits: ImportEdit[] };

export function moveImports(docs: SourceDoc[], actions: FileOperation[]) {
  const moves = new Map<string, string>();
  const occupied = new Set(docs.map(d => moduleName(pathOf(d))));
  for (const { path, target } of actions) {
    if (!target || !/\.py$/i.test(path)) continue;
    const old = moduleName(path), next = moduleName(target);
    if (/(^|\/)__init__\.py$/.test(path) || /(^|\/)__init__\.py$/.test(target) ||
        occupied.has(next) || docs.filter(d => moduleName(pathOf(d)) === old).length !== 1)
      throw Error("Ambiguous module move: " + path);
    occupied.add(next);
    moves.set(old, next);
  }
  const edits: Omit<ImportEdit, "revision">[] = [];
  for (const doc of docs) {
    const path = pathOf(doc), source = doc.source;
    const { tree, bindings } = inspect(doc);
    const moved = moves.get(moduleName(path));
    const relocated = moved && moved.split(".").slice(0,-1).join(".") !== moduleName(path).split(".").slice(0,-1).join(".");
    const changes: { start: number; end: number; text: string }[] = [];
    tree.iterate({ enter(n) {
      if (n.name !== "ImportStatement") return;
      const parts = bindings.filter(b => b.start >= n.from && b.start < n.to);
      const raw = source.slice(n.from, n.to);
      const fail = (): never => { throw Error("Review this import manually: " + path + " · " + raw); };
      const validate = (name: string) => {
        if (name.split(".").some(s => reserved.has(s) || !/^[a-zA-Z_]\w*$/.test(s))) fail();
      };
      const from = /^from\s*([.\w]+?)\s*import\b/.exec(raw);
      if (from && !parts.length && (relocated && from[1].startsWith(".") ||
          [...moves.keys()].some(key => key.endsWith(from[1].replace(/^\.+/, ""))))) fail();
      const base = parts[0]?.base;
      if (base && (moves.has(base) || (relocated && /^from\s*\./.test(raw)))) {
        if (!from || parts.some(b => moves.has(b.target))) fail();
        const name = moves.get(base) ?? base;
        validate(name);
        const start = n.from + raw.indexOf(from![1], 4);
        changes.push({ start, end: start + from![1].length, text: name });
      }
      for (const b of parts) {
        const name = moves.get(b.target);
        if (!name) continue;
        validate(name);
        const end = b.start + b.name.length;
        if (source.slice(b.start, end) !== b.name) fail();
        const alias = /^\s+as\s+/.test(source.slice(end, n.to));
        if (b.base) {
          if (parts.length !== 1 || !/^from\s*[.\w]+\s+import\s+\w+(?:\s+as\s+\w+)?$/.test(raw)) fail();
          const fields = name.split("."), leaf = fields.pop()!;
          const prefix = fields.length ? "from " + fields.join(".") + " import " : "import ";
          changes.push({ start: n.from, end: n.to, text: prefix + leaf + (alias || leaf !== b.local ? " as " + b.local : "") });
        } else {
          // A dotted import without an alias binds its first package. Changing
          // that binding could also affect unrelated accesses to the package.
          if (!alias && b.name.includes(".")) fail();
          changes.push({ start: b.start, end, text: name + (alias ? "" : " as " + b.local) });
        }
      }
      return false;
    } });
    let after = source;
    for (const c of changes.sort((a,b) => b.start - a.start))
      after = after.slice(0, c.start) + c.text + after.slice(c.end);
    if (after !== source) edits.push({ path, before: source, after });
  }
  return edits;
}
