import { parser } from "@lezer/python";

export function pythonMemberContext(before: string) {
  const cursor = parser.parse(before).resolveInner(before.length, -1);
  return cursor.parent?.name === "MemberExpression";
}

// Only offer bindings seen before the caret. Never import or execute a module.
export function localCompletions(before: string, language: string, manual: boolean) {
  const prefix = /[A-Za-z_]\w*$/.exec(before)?.[0] ?? "";
  if (!manual && prefix.length < 2) return;
  const start = before.length - prefix.length;
  if (/[.\w]/.test(before[start - 1] ?? "")) return;
  const bindings = new Map<string, string>();
  let exact = false;
  const add = (name: string, info: string) => {
    if (name === prefix) exact = true;
    if (name !== prefix && name.startsWith(prefix)) bindings.set(name, info);
  };
  if (language === "python") {
    const tree = parser.parse(before);
    const cursor = tree.resolveInner(before.length, -1);
    if (cursor.name === "Comment" || cursor.name === "String" ||
        cursor.parent?.name === "String" ||
        (prefix && cursor.name !== "VariableName")) return;
    if (["ImportStatement", "FunctionDefinition", "ClassDefinition", "ParamList"]
        .includes(cursor.parent?.name ?? "")) return;
    tree.iterate({
      enter({ node }) {
        if (node.from >= start) return false;
        const parent = node.parent?.name;
        if (node.name === "FunctionDefinition" || node.name === "ClassDefinition") {
          const name = node.getChild("VariableName");
          if (name) add(before.slice(name.from, name.to),
            before.slice(node.from, Math.min(node.to, node.from + 120)).split("\n", 1)[0]);
          if (node.to <= start) return false;
        }
        if (node.name !== "VariableName") return;
        const prev = node.prevSibling?.name;
        const next = node.nextSibling?.name;
        if ((parent === "AssignStatement" && next === "AssignOp") ||
            (parent === "ForStatement" && prev === "for") ||
            (parent === "ParamList" && prev !== "AssignOp") ||
            (parent === "WithStatement" && prev === "as") ||
            (parent === "ImportStatement" &&
              (prev === "as" || (["import", ","].includes(prev ?? "") && next !== "as"))))
          add(before.slice(node.from, node.to), before.slice(node.parent!.from, Math.min(node.parent!.to, node.parent!.from + 120))
            .split("\n", 1)[0]);
      },
    });
  } else if (language === "qasm") {
    let insideCommentOrString = false;
    const code = before.replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"[^"]*(?:"|$)/g,
      (token, offset) => {
        if (offset + token.length === before.length) insideCommentOrString = true;
        return " ".repeat(token.length);
      });
    if (insideCommentOrString) return;
    for (const match of code.matchAll(/\b(?:qreg|creg|qubit|bit|gate|let|const\s+\w+)\b\s*(?:\[\s*\d+\s*\]\s*)?([A-Za-z_]\w*)/g))
      add(match[1], match[0]);
  }
  // Enter after a complete name should keep inserting a newline.
  if (exact && !manual) return;
  const items = Array.from(bindings, ([name, help]) => ({
    name, text: name, signature: name, help, local: true,
  })).reverse().slice(0, 10);
  if (items.length) return { items, start };
}
