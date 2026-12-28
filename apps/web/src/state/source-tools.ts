import { parser } from "@lezer/python";
import type { Diagnostic } from "../contracts/quantum-workspace";
export type SymbolToken = {
  name: string;
  start: number;
  definition: boolean;
  info: string;
};
export function analyze(source: string, python = true) {
  const symbols: SymbolToken[] = [],
    issues: Diagnostic[] = [];
  const scopes: { name: string; start: number; from: number; to: number }[] = [];
  const rows = source.split("\n"),
    starts: number[] = [];
  let pos = 0;
  for (const line of rows) {
    starts.push(pos);
    pos += line.length + 1;
  }
  const lineAt = (offset: number) => {
    let l = 0,
      r = starts.length;
    while (l + 1 < r) {
      const mid = (l + r) >> 1;
      if (starts[mid] <= offset) l = mid;
      else r = mid;
    }
    return l;
  };
  const warn = (
    start: number,
    length: number,
    message: string,
    severity: Diagnostic["severity"] = "warning",
  ) => {
    const i = lineAt(start);
    issues.push({
      start,
      length,
      line: i + 1,
      column: start - starts[i] + 1,
      message,
      severity,
    });
  };
  if (python) {
    const tree = parser.parse(source);
    const names = new Map<number, Set<string>>();
    const imports: SymbolToken[] = [];
    const used = new Set<string>();
    tree.iterate({
      enter(n) {
        const node = n.node,
          p = node.parent;
        if (!p) return;

        if (n.name === "ReturnStatement") {
          let up = node.parent;
          while (
            up &&
            !["FunctionDefinition", "ClassDefinition"].includes(up.name)
          )
            up = up.parent;
          if (up?.name !== "FunctionDefinition")
            warn(n.from, 6, "Return outside a function", "error");
        }
        if (n.name !== "VariableName" && n.name !== "PropertyName") return;
        const text = source.slice(n.from, n.to);
        const previous = node.prevSibling,
          next = node.nextSibling;
        const parameter =
          p.name === "ParamList" && previous?.name !== "AssignOp";
        const binding =
          p.name === "AssignStatement" && next?.name === "AssignOp";
        const declaration =
          ["FunctionDefinition", "ClassDefinition"].includes(p.name) &&
          previous?.name !== "TypeDef";
        const definition =
          declaration ||
          binding ||
          parameter ||
          (p.name === "ForStatement" && previous?.name === "for") ||
          (p.name === "WithStatement" && previous?.name === "as");
        const line = rows[lineAt(n.from)].trim();
        let info = line.slice(0, 160);
        if (binding) {
          const rhs = next?.nextSibling;
          const type =
            rhs?.name === "Number"
              ? /[.eE]/.test(source.slice(rhs.from, rhs.to))
                ? "float"
                : "int"
              : (
                  {
                    String: "str",
                    ArrayExpression: "list",
                    DictionaryExpression: "dict",
                    Boolean: "bool",
                    TupleExpression: "tuple",
                  } as Record<string, string>
                )[rhs?.name ?? ""];
          if (type) info = text + " · " + type + " — " + info;
        }
        const sym = { name: text, start: n.from, definition, info };
        symbols.push(sym);
        if (declaration && p.getChild("VariableName")?.from === n.from)
          scopes.push({name:text, start:n.from, from:p.from, to:p.to});
        if (parameter || (p.name === "ArgList" && next?.name === "AssignOp")) {
          const seen = names.get(p.from) ?? new Set<string>();
          if (seen.has(text))
            warn(
              n.from,
              text.length,
              "Duplicate " +
                (parameter ? "parameter" : "keyword argument") +
                " ‘" +
                text +
                "’",
              "error",
            );
          seen.add(text);
          names.set(p.from, seen);
        }
        if (p.name === "ImportStatement") {
          if (
            previous?.name === "as" ||
            ((/^import\s+\w+$/.test(line) ||
              /^from\s+[.\w]+\s+import\s+\w+$/.test(line)) &&
              n.to === p.to &&
              !line.startsWith("from __future__"))
          )
            imports.push(sym);
        } else if (!definition) used.add(text);
      },
    });
    for (const sym of imports)
      if (!used.has(sym.name) && !sym.name.startsWith("_"))
        warn(sym.start, sym.name.length, "Unused import ‘" + sym.name + "’");
  } else {
    for (const m of source.matchAll(
      /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|[A-Za-z_]\w*/g,
    )) {
      if (!/^\w/.test(m[0])) continue;
      const i = lineAt(m.index);
      symbols.push({
        start: m.index,
        name: m[0],
        definition:
          /\b(?:gate|def|qreg|creg|qubit|bit|let|const)(?:\[.*?\])?\s+$/.test(
            rows[i].slice(0, m.index - starts[i]),
          ),
        info: rows[i].trim(),
      });
    }
  }
  return { symbols, issues, lineAt, rows, starts, scopes };
}
export function wordAt(source: string, offset: number) {
  return (
    (source.slice(0, offset).match(/[\w]+$/)?.[0] ?? "") +
    (source.slice(offset).match(/^\w+/)?.[0] ?? "")
  );
}
export type SearchMode = "Text" | "Definitions" | "References";
export function matches(
  source: string,
  q: string,
  mode: SearchMode,
  python: boolean,
  exact: boolean,
) {
  if (!q) return [];
  if (mode !== "Text")
    return analyze(source, python)
      .symbols.filter(
        (s) => s.name === q && (mode !== "Definitions" || s.definition),
      )
      .map((s) => s.start);
  const pattern = new RegExp(
    q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    exact ? "g" : "gi",
  );
  return Array.from(source.matchAll(pattern), (m) => m.index);
}
export function replaceOffsets(
  source: string,
  offsets: number[],
  size: number,
  replacement: string,
) {
  let pos = 0,
    out = "";
  for (const i of offsets) {
    out += source.slice(pos, i) + replacement;
    pos = i + size;
  }
  return out + source.slice(pos);
}
