import { parser } from "@lezer/python";
import type { Diagnostic } from "../contracts/quantum-workspace";
import type { SourceDoc } from "./project-index";
import { inspect, moduleName, pathOf } from "./project-links.ts";

type Node = ReturnType<typeof parser.parse>["topNode"];
type SymbolInfo = {
  doc: SourceDoc;
  name: string;
  start: number;
  signature: string;
  result?: string;
};
type Module = {
  symbols: Map<string, SymbolInfo>;
  imports: ReturnType<typeof inspect>["bindings"];
  dynamic: boolean;
  scopes: Map<number, Set<string>>;
  assignments: { name: string; callee: string; start: number }[];
};
const modules = new WeakMap<SourceDoc, Module>();

function describe(doc: SourceDoc) {
  const cached = modules.get(doc);
  if (cached) return cached;
  const { tree, bindings } = inspect(doc);
  const info: Module = {
    imports: bindings.filter((b) => b.topLevel),
    symbols: new Map(),
    assignments: [],
    scopes: new Map(),
    dynamic: false,
  };
  const text = (node: Node) => doc.source.slice(node.from, node.to);
  function literal(node?: Node | null) {
    if (!node) return;
    if (node.name === "Number")
      return /^(?:0[xob]|[\d_]+$)/i.test(text(node))
        ? "int" : /j$/i.test(text(node)) ? "complex" : "float";
    if (node.name === "String") return /^[br]*b/i.test(text(node)) ? "bytes" : "str";
    return ({ Boolean: "bool", ArrayExpression: "list", DictionaryExpression: "dict",
      TupleExpression: "tuple", None: "None" } as Record<string, string>)[node.name];
  }
  tree.iterate({ enter(n) {
    if (n.type.isError) info.dynamic = true;
    if (n.name !== "VariableName") return;
    const node = n.node;
    const parent = node.parent?.name;
    const definition = parent === "FunctionDefinition" || parent === "ClassDefinition";
    if (!(definition || (parent === "ParamList" && node.prevSibling?.name !== "AssignOp") || parent === "ImportStatement" ||
          (parent === "AssignStatement" && ["AssignOp", "TypeDef"].includes(node.nextSibling?.name ?? "")) ||
          (parent === "ForStatement" && node.prevSibling?.name === "for"))) return;
    let scope = definition ? node.parent!.parent : node.parent;
    while (scope && !["FunctionDefinition", "LambdaExpression", "ClassDefinition"].includes(scope.name))
      scope = scope.parent;
    if (!scope) return;
    const names = info.scopes.get(scope.from) ?? new Set<string>();
    names.add(text(node));
    info.scopes.set(scope.from, names);
  } });
  for (let child = tree.topNode.firstChild; child; child = child.nextSibling) {
    const node = child.name === "DecoratedStatement" ? child.lastChild : child;
    if (!node) continue;
    if (node.name === "AssignStatement" &&
        (node.getChild(",") || node.getChildren("AssignOp").length > 1)) info.dynamic = true;
    if (node.name === "ImportStatement" && node.getChild("*")) info.dynamic = true;
    if (["IfStatement", "TryStatement", "ForStatement", "WithStatement"].includes(node.name))
      info.dynamic = true;
    const id = node.getChild("VariableName");
    if (!id) continue;
    const name = text(id);
    const annotation = node.getChild("TypeDef");
    const type = annotation && text(annotation).replace(/^(->|:)\s*/, "");
    const base = { name, doc, start: id.from };
    if (node.name === "FunctionDefinition" || node.name === "ClassDefinition") {
      if (name === "__getattr__") info.dynamic = true;
      const body = node.getChild("Body");
      const last = body?.lastChild;
      const inferred = last?.name === "ReturnStatement" && last.prevSibling?.name === ":"
        ? literal(last.lastChild) : undefined;
      const result = node.name === "ClassDefinition" ? name : type || inferred;
      const signature = doc.source.slice(node.from, body?.from ?? id.to).trim().replace(/\s+/g, " ");
      info.symbols.set(name, { ...base, result,
        signature: signature + (!type && inferred ? " -> " + inferred : "") });
    } else if (node.name === "AssignStatement" && node.firstChild?.from === id.from) {
      const value = node.getChild("AssignOp")?.nextSibling;
      const inferred = type || literal(value);
      info.symbols.set(name, { ...base, signature: inferred ? name + ": " + inferred : name });
      if (!type && value?.name === "CallExpression" && value.firstChild)
        info.assignments.push({ name, start: id.from, callee: text(value.firstChild) });
    }
  }
  modules.set(doc, info);
  return info;
}

function absoluteModule(name: string, doc: SourceDoc) {
  const depth = /^\.+/.exec(name)?.[0].length ?? 0;
  if (!depth) return name;
  const parts = pathOf(doc).split("/");
  if (depth >= parts.length) return "";
  return [...parts.slice(0, -depth), name.slice(depth)].filter(Boolean).join(".");
}

export function projectPython(docs: SourceDoc[], activeId: string, chinese = false) {
  const selected = docs.find((doc) => doc.id === activeId);
  if (!selected?.python || !selected.projectId) return;
  const active = selected;
  const files = docs.filter((doc) => doc.python && doc.projectId === active.projectId);
  const byName = new Map<string, SourceDoc | null>();
  for (const file of files) {
    const key = moduleName(pathOf(file));
    byName.set(key, byName.has(key) ? null : file);
  }
  const problems: { doc: SourceDoc; issue: Diagnostic }[] = [];
  for (const doc of files) {
    for (const binding of describe(doc).imports) {
      const { base, name, start, target } = binding;
      const from = byName.get(base);
      if (!from || byName.has(target) || from === doc) continue;
      const mod = describe(from);
      if (mod.dynamic || mod.symbols.has(name) || mod.imports.some((b) => b.local === name)) continue;
      problems.push({ doc, issue: {
        severity: "warning", start, length: name.length, line: binding.line,
        column: start - doc.source.lastIndexOf("\n", start - 1),
        message: chinese ? `在 ${pathOf(from)} 中未找到 ${name}` : `Cannot find ${name} in ${pathOf(from)}`,
      } });
    }
  }
  const { lookup, receivers, shadowed } = bindingsFor(active, byName);
  function complete(before: string, manual = false) {
    const line = before.slice(before.lastIndexOf("\n") + 1);
    const from = /^\s*from\s+([.\w]+)\s+import\s+(?:\w+\s*,\s*)*(\w*)$/.exec(line);
    const importing = /^\s*(?:from|import)\s+([\w.]*)$/.exec(line);
    if (importing) {
      const token = importing[1];
      const dot = token.lastIndexOf(".") + 1;
      const pkg = token.slice(0, dot);
      const prefix = token.slice(dot);
      const root = absoluteModule(pkg, active);
      const parent = root && !root.endsWith(".") ? root + "." : root;
      const cursor = parser.parse(before).resolveInner(before.length, -1);
      if (["Comment", "String", "FormatString"].includes(cursor.name)) return;
      const names = new Set<string>();
      for (const [key, doc] of byName) {
        if (!doc || doc === active || !key.startsWith(parent)) continue;
        const name = key.slice(parent.length).split(".")[0];
        if (name.startsWith(prefix) && /^[A-Za-z_]\w*$/.test(name)) names.add(name);
      }
      if (names.size && (manual || !names.has(prefix))) return {
        start: before.length - prefix.length,
        items: [...names].sort().slice(0, 20).map((name) => ({
          name, text: name, local: true, signature: name, help: parent + name,
        })),
      };
      return;
    }
    const member = /(?:^|[^.\w])([A-Za-z_]\w*(?:\.\w+)*)\.(\w*)$/.exec(line);
    const match = from ?? member;
    if (!match) return;
    const module = from ? byName.get(absoluteModule(match[1], active)) : receivers.get(match[1]);
    if (!module) return;
    const cursor = parser.parse(before).resolveInner(before.length, -1);
    if (["Comment", "String", "FormatString"].includes(cursor.name)) return;
    if (!from && (cursor.parent?.name !== "MemberExpression" ||
        shadowed(cursor, match[1].split(".")[0]))) return;
    const prefix = match[2];
    const entries = describe(module).symbols;
    if (!manual && prefix && entries.has(prefix)) return;
    const items = [...entries.values()]
      .filter((s) => s.name.startsWith(prefix) && (!s.name.startsWith("_") || prefix.startsWith("_")))
      .slice(0, 20).map((s) => ({
        name: s.name, text: s.name, local: true, signature: s.signature,
        help: pathOf(s.doc) + " · " + s.signature,
      }));
    if (items.length) return { items, start: before.length - prefix.length };
  }
  return {
    complete,
    at: (offset: number) => lookup(offset) ?? undefined,
    // A local binding can have the same spelling as an unrelated project export.
    allowSearchJump: (offset: number) => lookup(offset) !== null,
    problems,
  };
}
export type ProjectPython = ReturnType<typeof projectPython>;

function bindingsFor(active: SourceDoc, byName: Map<string, SourceDoc | null>) {
  const current = describe(active);
  const symbols = new Map(current.symbols);
  const receivers = new Map<string, SourceDoc>();
  for (const { local, target, base, name } of current.imports) {
    if (symbols.has(local)) continue;
    const module = byName.get(target);
    if (module) receivers.set(local, module);
    const from = byName.get(base);
    const symbol = from && describe(from).symbols.get(name);
    if (symbol) symbols.set(local, symbol);
  }
  function resolve(name: string) {
    const dot = name.lastIndexOf(".");
    if (dot < 0) return symbols.get(name);
    const receiver = receivers.get(name.slice(0, dot));
    if (receiver) return describe(receiver).symbols.get(name.slice(dot + 1));
  }
  for (const { name, callee, start } of current.assignments) {
    const result = resolve(callee)?.result;
    if (result && symbols.get(name)?.start === start)
      symbols.set(name, { doc: active, start, name, signature: name + ": " + result });
  }
  function shadowed(node: Node, name: string) {
    for (let scope = node.parent; scope; scope = scope.parent) {
      if (current.scopes.get(scope.from)?.has(name))
        return true;
    }
    return false;
  }
  function lookup(offset: number) {
    const node = inspect(active).tree.resolveInner(offset, -1);
    const word = !["VariableName", "PropertyName"].includes(node.name)
      ? inspect(active).tree.resolveInner(offset, 1) : node;
    if (word.name !== "VariableName" && word.name !== "PropertyName") return;
    const start = word.name === "PropertyName" ? word.parent!.from : word.from;
    const name = active.source.slice(start, word.to);
    if (shadowed(word, name.split(".")[0])) return null;
    const binding = current.imports.find((item) => item.start === start);
    if (binding?.base) return resolve(binding.local);
    return resolve(name);
  }
  return { lookup, receivers, shadowed };
}

export const reserved = new Set(("False None True and as assert async await break class continue def del " +
  "elif else except finally for from global if import in is lambda nonlocal not or pass raise " +
  "return try while with yield").split(" "));

// Reference results include uses through an explicit alias. Only the imported
// token changes in that case, so callers keep the alias they chose.
export function symbolReferences(docs: SourceDoc[], activeId: string, offset: number) {
  const active = docs.find((d) => d.id === activeId);
  if (!active?.projectId || !active.python) return;
  const files = docs.filter((d) => d.projectId === active.projectId && d.python);
  const modules = new Map<string, SourceDoc | null>();
  for (const doc of files) {
    const key = moduleName(pathOf(doc));
    modules.set(key, modules.has(key) ? null : doc);
  }
  const target = bindingsFor(active, modules).lookup(offset);
  if (!target) return;
  const key = moduleName(pathOf(target.doc));
  if (!modules.get(key)) return;
  const hits = new Map<string, Map<number, { length: number; edit: boolean }>>();
  const names = new Map<string, Set<string>>();
  let conflict = "";
  const forwarded = new Set<string>();
  for (const doc of files) {
    const { tree, bindings } = inspect(doc);
    tree.iterate({ enter(n) {
      if (n.name !== "ImportStatement") return;
      const star = /^from\s+([.\w]+)\s+import\s+\*/.exec(doc.source.slice(n.from, n.to));
      if (star && absoluteModule(star[1], doc) === key)
        conflict = "Wildcard import in " + pathOf(doc);
      return false;
    } });
    const direct = bindings.filter((b) => b.base === key && b.name === target.name);
    const member = bindings.some((b) => b.target === key);
    if (doc !== target.doc && !member && !direct.length) continue;
    const { lookup } = bindingsFor(doc, modules);
    const offsets = new Map<number, { length: number; edit: boolean }>();
    const variables = new Set<string>();
    const aliases = new Set(direct.map((b) => b.local));
    const explicit = new Set(direct.filter(b =>
      /^\s+as\s+/.test(doc.source.slice(b.start + b.name.length))).map(b => b.local));
    if (aliases.has(target.name) && !explicit.has(target.name))
      forwarded.add(moduleName(pathOf(doc)));
    if (bindings.some(b => (direct.includes(b) || b.target === key) &&
        (!b.topLevel || describe(doc).symbols.has(b.local) ||
         bindings.some(other => other !== b && other.local === b.local))))
      conflict = "Ambiguous import in " + pathOf(doc);
    tree.iterate({ enter(n) {
      if (n.name !== "VariableName" && n.name !== "PropertyName") return;
      const node = n.node;
      const word = doc.source.slice(n.from, n.to);
      if (n.name === "VariableName") variables.add(word);
      if (word !== target.name && !aliases.has(word)) return;
      if (node.parent?.name === "ImportStatement") {
        if (direct.some((b) => b.start === n.from))
          offsets.set(n.from, { length: word.length, edit: true });
        return;
      }
      if (node.parent?.name === "ArgList" && node.nextSibling?.name === "AssignOp") return;
      if (node.parent?.name === "ParamList" && node.prevSibling?.name !== "AssignOp") return;
      const symbol = lookup(n.from);
      if (symbol?.doc !== target.doc || symbol.start !== target.start) return;
      if (doc === target.doc && n.from !== target.start &&
          ["ClassDefinition", "FunctionDefinition"].includes(node.parent?.name ?? ""))
        conflict = "Multiple definitions in " + pathOf(doc);
      offsets.set(n.from, { length: word.length, edit: word === target.name &&
        (n.name === "PropertyName" || !explicit.has(word)) });
    } });
    if (!offsets.size) continue;
    hits.set(doc.id, offsets);
    if (doc === target.doc || aliases.has(target.name)) names.set(pathOf(doc), variables);
  }
  // A consumer of an intermediate module may depend on its public name.
  // A single-hop resolver cannot safely rename through that boundary.
  for (const doc of files) {
    if (!forwarded.size) break;
    if (inspect(doc).bindings.some(b => (forwarded.has(b.base) && b.name === target.name) ||
        (forwarded.has(b.target) && doc.source.includes("." + target.name))))
      conflict = "Review re-export in " + pathOf(doc);
  }
  return {
    target, hits,
    error(replacement: string) {
      if (conflict) return conflict;
      if (!replacement) return "";
      if (reserved.has(replacement) || !/^[A-Za-z_]\w*$/.test(replacement))
        return "Choose a valid Python identifier.";
      if (target.name === replacement) return "Choose a different name.";
      for (const [path, variables] of names)
        if (variables.has(replacement)) return "Name already in use in " + path;
      return "";
    },
  };
}
