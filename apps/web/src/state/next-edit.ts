import { parser } from "@lezer/python";
import type { SourceDoc, ProjectIndex } from "./project-index";
import type { ProjectTab } from "./project-workspace";

type Signature = {
  name: string;
  parameters: { name: string; optional: boolean }[];
  label: string;
};
type Call = {
  name: string;
  start: number;
  length: number;
  positional: number;
  keys: string[];
  offsets: number[];
  available: ReadonlyMap<string, number>;
};
type Parsed = {
  definitions: Map<string, Signature>;
  calls: Call[];
  imports: string[];
};
const cache = new WeakMap<SourceDoc, Parsed>();

// Deliberately skip dynamic argument lists and methods. Only flag callers
// that bound successfully before the edit and no longer bind afterwards.
function parse(source: string): Parsed {
  const definitions = new Map<string, Signature>(),
    calls: Call[] = [],
    imports: string[] = [];
  const bindings = new Map<string, number>();
  parser.parse(source).iterate({
    enter(ref) {
      const node = ref.node;
      if (ref.name === "ImportStatement" && node.parent?.name === "Script")
        imports.push(source.slice(node.from, node.to));
      if (ref.name === "FunctionDefinition" && node.parent?.name === "Script") {
        const id = node.getChild("VariableName"),
          params = node.getChild("ParamList");
        if (!id || !params) return;
        const name = source.slice(id.from, id.to),
          label = source.slice(params.from, params.to);
        if (
          !label.endsWith(")") ||
          label.includes("*") ||
          label.includes("/") ||
          params.getChild("⚠")
        )
          return;
        const parameters: Signature["parameters"] = [];
        let first = true;
        for (let n = params.firstChild; n; n = n.nextSibling) {
          if (n.name === ",") {
            first = true;
            continue;
          }
          if (n.name === "VariableName" && first) {
            parameters.push({
              name: source.slice(n.from, n.to),
              optional: false,
            });
            first = false;
          }
          if (n.name === "AssignOp" && parameters.length)
            parameters[parameters.length - 1].optional = true;
        }
        definitions.set(name, { name, parameters, label: name + label });
      }
      if (
        ref.name === "AssignStatement" &&
        node.parent?.name === "Script" &&
        node.firstChild?.name === "VariableName" &&
        node.firstChild.nextSibling?.name === "AssignOp"
      ) {
        const variable = source.slice(node.firstChild.from, node.firstChild.to);
        // Only completed statements count as prior bindings.
        if (!bindings.has(variable)) bindings.set(variable, node.to);
      }
      if (ref.name !== "CallExpression") return;
      const args = node.getChild("ArgList");
      if (!args || source[args.to - 1] !== ")") return;
      const name = source.slice(node.from, args.from).trim();
      if (!/^\w+(?:\.\w+)*$/.test(name)) return;
      const call: Call = {
        name,
        start: args.from + 1,
        length: args.to - args.from - 2,
        positional: 0,
        keys: [],
        offsets: [],
        available: bindings,
      };
      let first = true;
      for (let n = args.firstChild; n; n = n.nextSibling) {
        if (n.name === "⚠" || n.name === "*" || n.name === "**") return;
        if (n.name === "(" || n.name === ")" || n.name === "Comment") continue;
        if (n.name === ",") {
          first = true;
          continue;
        }
        if (!first) continue;
        first = false;
        if (n.nextSibling?.name === "AssignOp") {
          call.offsets.push(n.from - call.start);
          call.keys.push(source.slice(n.from, n.to));
        } else call.positional++;
      }
      calls.push(call);
    },
  });
  return { definitions, calls, imports };
}
function parsed(doc: SourceDoc) {
  let result = cache.get(doc);
  if (!result) {
    result = parse(doc.source);
    cache.set(doc, result);
  }
  return result;
}
function binds(sig: Signature, call: Call) {
  const rest = sig.parameters.slice(call.positional);
  return (
    call.positional <= sig.parameters.length &&
    call.keys.every((key) => rest.some((p) => p.name === key)) &&
    rest.every((p) => p.optional || call.keys.includes(p.name))
  );
}
function importedNames(module: string, name: string, imports: string[]) {
  const names = new Set<string>();
  for (const line of imports) {
    const from = /^from\s+([\w.]+)\s+import\s+(.+)$/.exec(line);
    if (from && from[1] !== module) continue;
    const entries = from ? from[2] : line.replace(/^import\s+/, "");
    for (const item of entries.split(",")) {
      const [original, alias] = item.trim().split(/\s+as\s+/);
      if (from && original === name) names.add(alias || name);
      if (!from && original === module)
        names.add((alias || module) + "." + name);
    }
  }
  return names;
}
// Preserve expressions verbatim. Never guess values or drop arguments.
function predict(old: Signature, sig: Signature, call: Call, source: string) {
  const before = old.parameters,
    after = sig.parameters;
  let args = source.slice(call.start, call.start + call.length);
  if (args.includes("#") || args.includes("\n") || args.length > 200) return;
  const keys = [...call.keys];
  if (before.length === after.length) {
    const changed = before.filter((p, i) => p.name !== after[i].name);
    if (changed.length !== 1) return;
    const index = before.indexOf(changed[0]),
      k = keys.indexOf(changed[0].name);
    if (k < 0 || keys.includes(after[index].name)) return;
    const at = call.offsets[k];
    args =
      args.slice(0, at) + after[index].name + args.slice(at + keys[k].length);
    keys[k] = after[index].name;
  } else {
    if (before.some((p, i) => after[i]?.name !== p.name)) return;
    for (const p of after.slice(call.positional)) {
      if (p.optional || keys.includes(p.name)) continue;
      if ((call.available.get(p.name) ?? Infinity) > call.start) return;
      args = args.trimEnd();
      args +=
        (args ? (args.endsWith(",") ? " " : ", ") : "") + p.name + "=" + p.name;
      keys.push(p.name);
    }
  }
  if (new Set(keys).size === keys.length && binds(sig, { ...call, keys }))
    return args;
}
export function nextEdits(
  docs: SourceDoc[],
  tabs: ProjectTab[],
  projectId: string,
) {
  const local = docs.filter((d) => d.python && d.projectId === projectId);
  const results: {
    doc: SourceDoc;
    start: number;
    length: number;
    signature: string;
    origin: SourceDoc;
    replacement?: string;
    line: number;
  }[] = [];
  for (const tab of tabs) {
    const doc = local.find((d) => d.id === tab.id);
    if (!doc || tab.editorLink.incoming || doc.source === tab.editorLink.base)
      continue;
    const baseline = parse(tab.editorLink.base);
    for (const [name, sig] of parsed(doc).definitions) {
      const old = baseline.definitions.get(name);
      if (!old || old.label === sig.label) continue;
      for (const other of local) {
        const data = parsed(other);
        const names =
          doc === other
            ? new Set([name])
            : importedNames(
                tab.path.replace(/\.py$/, "").replaceAll("/", "."),
                name,
                data.imports,
              );
        for (const call of data.calls) {
          if (names.has(call.name) && binds(old, call) && !binds(sig, call)) {
            results.push({
              doc: other,
              start: call.start,
              length: call.length,
              signature: sig.label,
              origin: doc,
              replacement: predict(old, sig, call, other.source),
              line: other.source.slice(0, call.start).split("\n").length,
            });
            if (results.length === 40) return results;
          }
        }
      }
    }
  }
  return results;
}
export function completionContext(
  index: ProjectIndex,
  activeId: string,
  projectId: string | undefined,
  prefix: string,
) {
  if (
    !projectId ||
    !index.docs.some((d) => d.id === activeId && d.projectId === projectId)
  )
    return [];
  const snippets: { path: string; code: string }[] = [];
  for (const { block, direct } of index.search(prefix.slice(-750), 16)) {
    const d = block.doc;
    if (
      !direct ||
      d.projectId !== projectId ||
      d.id === activeId ||
      snippets.some((s) => s.path === d.name)
    )
      continue;
    snippets.push({
      path: d.name.slice(0, 200),
      code: block.text.slice(0, 900),
    });
    if (snippets.length === 2) break;
  }
  return snippets;
}
