import { parser } from "@lezer/python";
import type { SyntaxNode } from "@lezer/common";
import type { Diagnostic } from "../contracts/quantum-workspace";
import type { SynthesisSettings } from "./synthesis-recipe";

type Range = { lo: bigint; hi: bigint };
export type Register = {
  name: string;
  width: number;
  range?: Range;
  line: number;
  start: number;
  length: number;
  kind: "input" | "local" | "output";
};
export type Analysis = {
  registers: Register[];
  minimum?: number;
  temporary?: number;
  issues: Diagnostic[];
};
const bits = (n: bigint) => n.toString(2).length;
function children(n: SyntaxNode) {
  const out: SyntaxNode[] = [];
  for (let c = n.firstChild; c; c = c.nextSibling)
    if (c.name !== "Comment") out.push(c);
  return out;
}
function location(body: string, start: number, length: number) {
  const prefix = body.slice(0, start);
  return {
    start,
    length,
    line: prefix.split("\n").length,
    column: start - prefix.lastIndexOf("\n"),
  };
}

// Mirror the UInt bounds in FlagQuantum frontend/python.py without evaluating Python.
// Leave other profiles and control flow to the SDK.
export function preflight(
  body: string,
  s: SynthesisSettings,
  cn = false,
): Analysis {
  const registers: Register[] = [],
    issues: Diagnostic[] = [];
  const report: Analysis = { registers, issues };
  if (!body.trim() || body.length > 65536) return report;
  const tree = parser.parse(body);
  let bad = false,
    nodes = 0;
  tree.iterate({
    enter(n) {
      if (n.type.isError || ++nodes > 4096) bad = true;
    },
  });
  if (bad) return report;
  const text = (n: SyntaxNode) => body.slice(n.from, n.to);
  const loc = (n: SyntaxNode) => location(body, n.from, n.to - n.from);
  const issue = (n: SyntaxNode, message: string) => {
    issues.push({ ...loc(n), message, severity: "error" });
  };
  const roots = children(tree.topNode);
  const fn = roots
    .map((n) =>
      n.name === "DecoratedStatement" ? n.getChild("FunctionDefinition") : n,
    )
    .find(
      (n) =>
        n?.name === "FunctionDefinition" &&
        n.getChild("VariableName") &&
        text(n.getChild("VariableName")!) === "main",
    );
  if (!fn) {
    if (roots.some((n) => n.name === "FunctionDefinition"))
      issue(
        roots
          .find((n) => n.name === "FunctionDefinition")!
          .getChild("VariableName")!,
        cn ? "请将入口函数命名为 main。" : "Name the entry function main.",
      );
    return report;
  }
  const block = fn.getChild("Body");
  if (!block) return report;
  const statements = children(block).slice(1);
  const checkLimit = (n: SyntaxNode) => {
    if (report.minimum! > s.width)
      issue(
        n,
        cn
          ? `至少需要 ${report.minimum} 个量子比特。请提高上限或减小输入位宽。`
          : `At least ${report.minimum} qubits required. Raise Max qubits or reduce input widths.`,
      );
  };
  if (s.input !== "polynomial") {
    for (const stmt of statements) {
      const call = stmt.getChild("CallExpression");
      if (!call) continue;
      const name = call.getChild("VariableName");
      if (!name || !["allocate", "prepare_ghz_state"].includes(text(name)))
        continue;
      const args = children(call.getChild("ArgList")!);
      if (args.length !== 5 || args[3].name !== "VariableName") return report;
      const size = text(args[1]);
      if (size !== "SIZE" && !/^\d{1,4}$/.test(size)) return report;
      const width = size === "SIZE" ? s.size : Number(size);
      if (!width) {
        issue(
          args[1],
          cn ? "寄存器至少需要一位。" : "Allocate at least one qubit.",
        );
        return report;
      }
      registers.push({
        ...loc(args[3]),
        name: text(args[3]),
        width,
        kind: "output",
      });
      // Independent allocations may reuse wires after a drop.
      report.minimum = Math.max(report.minimum ?? 0, width);
      if (width > s.width) checkLimit(args[1]);
    }
    return report;
  }
  const params = fn.getChild("ParamList")!;
  const names = params.getChildren("VariableName");
  if (
    names.length !== 2 ||
    !["x", "y"].every((k) => names.some((n) => text(n) === k))
  ) {
    issue(
      params,
      cn
        ? "当前算术模板绑定 x 和 y，请使用 main(x, y)。"
        : "This arithmetic template supplies x and y. Use main(x, y).",
    );
    return report;
  }
  for (const t of params.getChildren("TypeDef"))
    if (!/^:\s*(int|'int'|"int")$/.test(text(t)))
      issue(
        t,
        cn
          ? "输入请使用 int 或省略注解。"
          : "Use int for UInt inputs or omit the annotation.",
      );
  const values = new Map<string, Range>();
  for (const n of names) {
    const width = text(n) === "x" ? s.x : s.y;
    const range = { lo: 0n, hi: (1n << BigInt(width)) - 1n };
    values.set(text(n), range);
    registers.push({ ...loc(n), name: text(n), kind: "input", width, range });
  }
  report.minimum = s.x + s.y;
  let temporary = 0;
  function read(n: SyntaxNode, depth = 0): Range | undefined {
    if (depth > 80) return;
    if (n.name === "VariableName") {
      const value = values.get(text(n));
      if (!value)
        issue(
          n,
          cn
            ? "请先定义变量或使用输入 x、y。"
            : "Define this variable first or use input x or y.",
        );
      return value;
    }
    if (n.name === "Number") {
      const literal = text(n).replaceAll("_", "");
      if (!/^\d+$/.test(literal)) return;
      if (literal.length > 78 || bits(BigInt(literal)) > 256) {
        issue(
          n,
          cn
            ? "常量需限制在 256 位以内。"
            : "Reduce the constant to 256 bits or fewer.",
        );
        return;
      }
      return { lo: BigInt(literal), hi: BigInt(literal) };
    }
    const parts = children(n);
    if (n.name === "ParenthesizedExpression" && parts.length === 3)
      return read(parts[1], depth + 1);
    if (n.name !== "BinaryExpression" || parts.length !== 3) return;
    const [left, operator, right] = parts;
    const op = text(operator);
    if (["-", "/", "//"].includes(op)) {
      issue(
        operator,
        cn
          ? "UInt 算术不支持减法或除法。请改写为非负加法和乘法。"
          : "UInt does not support subtraction or division here. Rewrite with unsigned addition and multiplication.",
      );
      return;
    }
    if (op === "%") {
      const raw = text(right).replaceAll("_", "");
      if (right.name === "Number" && /^\d{1,78}$/.test(raw)) {
        const n = BigInt(raw);
        if (n === 0n || n > 1n << 256n || (n & (n - 1n)) !== 0n)
          issue(
            right,
            cn
              ? "模数必须是正的 2 的幂，例如 4。"
              : "Use a positive power of two for the modulus, such as 4.",
          );
      }
      return;
    }
    if (!["+", "*", "**"].includes(op)) return;
    const a = read(left, depth + 1);
    if (!a) return;
    if (
      op === "**" &&
      (right.name !== "Number" ||
        !Number.isInteger(Number(text(right))) ||
        Number(text(right)) < 1 ||
        Number(text(right)) > 8)
    ) {
      issue(
        right,
        cn
          ? "指数必须为 1 到 8 的整数字面量。"
          : "Use a literal exponent from 1 to 8.",
      );
      return;
    }
    const b = read(right, depth + 1);
    if (!b) return;
    const apply = (v: bigint, w: bigint) =>
      op === "+" ? v + w : op === "*" ? v * w : v ** w;
    const hi = apply(a.hi, b.hi);
    if (bits(hi) > 256) {
      issue(
        n,
        cn
          ? "表达式超过 256 位，请减小输入位宽。"
          : "Expression exceeds 256 bits. Reduce input widths.",
      );
      return;
    }
    return { lo: apply(a.lo, b.lo), hi };
  }
  if (
    statements.length &&
    !statements.some((n) => n.name === "ReturnStatement") &&
    statements.every((n) =>
      ["PassStatement", "AssignStatement"].includes(n.name),
    )
  )
    issue(
      fn.getChild("VariableName")!,
      cn
        ? "请用 return 返回算术结果。"
        : "Return the arithmetic result with a return statement.",
    );
  for (const stmt of statements) {
    if (stmt.name === "PassStatement") continue;
    const ret = stmt.name === "ReturnStatement";
    const parts = children(stmt);
    if (
      !ret &&
      (stmt.name !== "AssignStatement" ||
        parts.length !== 3 ||
        parts[0].name !== "VariableName")
    )
      break;
    const expr = parts[ret ? 1 : 2];
    if (!expr) break;
    const value = read(expr);
    if (!value) break;
    const width = bits(value.hi);
    const name = ret ? "return" : text(parts[0]);
    registers.push({
      ...loc(ret ? expr : parts[0]),
      name,
      width,
      range: value,
      kind: ret ? "output" : "local",
    });
    if (ret) {
      report.minimum += width;
      report.temporary = temporary;
      checkLimit(expr);
      return report;
    }
    values.set(name, value);
    if (value.lo !== value.hi) temporary += width;
  }
  checkLimit(params);
  return report;
}

// CPython AST columns count UTF-8 bytes. Monaco offsets count UTF-16 units.
export function compilerIssue(
  body: string,
  offset: number,
  log: string,
): Diagnostic | undefined {
  const hits = [
    ...log.matchAll(/(?:[^\s:]+\.py|<python>):(\d+):(\d+):\s*([^\n]+)/g),
  ];
  const m = hits.at(-1);
  if (!m) return;
  const rows = body.split("\n"),
    line = Number(m[1]) - offset,
    row = rows[line - 1];
  if (!row) return;
  let bytes = 0,
    col = 0;
  for (const c of row) {
    if (bytes >= Number(m[2]) - 1) break;
    bytes += new TextEncoder().encode(c).length;
    col += c.length;
  }
  if (col >= row.length) return;
  const start =
    rows.slice(0, line - 1).reduce((n, r) => n + r.length + 1, 0) + col;
  const node = parser.parse(body).resolveInner(start, 1);
  return {
    ...location(body, start, Math.max(1, node.to - start)),
    severity: "error",
    message: m[3],
  };
}
