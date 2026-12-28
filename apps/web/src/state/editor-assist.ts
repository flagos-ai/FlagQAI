import { localCompletions, pythonMemberContext } from "./local-completions.ts";
import { validModel } from "./ai-tab.ts";
export const defaults = {
  font: "System mono",
  size: 0,
  height: 22,
  indent: 4,
  wrap: false,
  aiBackend: "",
  aiModel: "",
  projectContext: false,
};
export type EditorOptions = typeof defaults;
export const fonts: Record<string, string> = {
  "System mono": "ui-monospace, SFMono-Regular, Consolas, monospace",
  Menlo: "Menlo, Consolas, monospace",
  "Courier New": '"Courier New", monospace',
};
export const optionsKey = "fq-editor-options-v1";
export function readOptions(): EditorOptions {
  try {
    const value = JSON.parse(localStorage.getItem(optionsKey) ?? "{}");
    return {
      font: Object.hasOwn(fonts, value.font) ? value.font : defaults.font,
      size: [12, 13, 14, 15, 16, 18, 20].includes(value.size) ? value.size : 0,
      height: [20, 22, 24, 28, 32].includes(value.height) ? value.height : 22,
      indent: value.indent === 2 ? 2 : 4,
      wrap: value.wrap === true,
      aiBackend: ["dsh", "codex"].includes(value.aiBackend)
        ? value.aiBackend
        : "",
      projectContext: value.projectContext === true,
      aiModel: validModel(value.aiModel) ? value.aiModel : "",
    };
  } catch {
    return defaults;
  }
}
const algorithms = [
  [
    "qaoa_circuit",
    "qaoa_circuit(n_qubits, edges, gammas, betas)",
    "qaoa_circuit(n_qubits, edges, gammas, betas)",
    "Build a QAOA circuit for Max-Cut.",
  ],
  [
    "maxcut_hamiltonian",
    "maxcut_hamiltonian(n_qubits, edges)",
    "maxcut_hamiltonian(n_qubits, edges)",
    "Build a Max-Cut Hamiltonian.",
  ],
  [
    "VQESolver",
    "VQESolver(operator, ansatz)",
    "VQESolver(operator, ansatz)",
    "Create a variational eigensolver.",
  ],
  [
    "CobylaOptimizer",
    "CobylaOptimizer(maxiter=200)",
    "CobylaOptimizer(maxiter=200)",
    "Create a derivative-free optimizer.",
  ],
];
const sdk = [
  [
    "Circuit",
    "Circuit(2)",
    "Circuit(qubits)",
    "Create a circuit with the given number of qubits.",
  ],
  [
    "run",
    "run(circuit, outputs=fq.counts())",
    "run(circuit, outputs, options)",
    "Run the circuit and collect measurement counts.",
  ],
  [
    "counts",
    "counts()",
    "counts()",
    "Request a histogram of measurement outcomes.",
  ],
  [
    "ExecutionOptions",
    "ExecutionOptions(shots=1024, seed=42)",
    "ExecutionOptions(shots, seed)",
    "Set the sample count and random seed.",
  ],
  [
    "save",
    'save("result.fqx", result.plan, result=result)',
    "save(path, plan, result)",
    "Export an experiment with its result.",
  ],
  [
    "probabilities",
    "probabilities()",
    "probabilities(qubits)",
    "Request computational basis probabilities.",
  ],
  [
    "compile",
    "compile(circuit)",
    "compile(program)",
    "Compile a quantum program.",
  ],
  ["load", 'load("result.fqx")', "load(path)", "Load an experiment."],
];
const gates = [
  ["h", "h(0)", "h(qubit)", "Apply a Hadamard gate."],
  ["x", "x(0)", "x(qubit)", "Flip the target qubit."],
  [
    "cx",
    "cx(0, 1)",
    "cx(control, target)",
    "Flip the target when the control is set.",
  ],
  ...["rx", "ry", "rz"].map((g) => [
    g,
    g + "(0, theta=0.5)",
    g + "(qubit, theta=angle)",
    "Rotate around the " + g[1].toUpperCase() + " axis.",
  ]),
  ...["y", "z", "s", "t", "reset", "measure"].map((g) => [
    g,
    g + "(0)",
    g + "(qubit)",
    "Apply " + g + " to a qubit.",
  ]),
  ["cz", "cz(0, 1)", "cz(control, target)", "Controlled Z."],
  ["swap", "swap(0, 1)", "swap(first, second)", "Exchange two qubits."],
  ["ccx", "ccx(0, 1, 2)", "ccx(control1, control2, target)", "Toffoli gate."],
];
export function suggestions(before: string, language: string, manual = false) {
  const line = before.slice(before.lastIndexOf("\n") + 1);
  if (language !== "python") return localCompletions(before, language, manual);
  const m = /(?:^|[^.\w])(\w+(?:\.algorithms)?)\.(\w*)$/.exec(line);
  if (!m) return localCompletions(before, language, manual);
  if (!pythonMemberContext(before)) return;
  const alias =
    /^\s*import\s+flagquantum\s+as\s+(\w+)/m.exec(before)?.[1] ?? "fq";
  const module = m[1] === alias || m[1] === "flagquantum";
  const direct =
    /^\s*from\s+flagquantum\s+import\s+Circuit\b(?:[ \t]+as[ \t]+(\w+))?/m.exec(
      before,
    );
  const constructor =
    "(?:" +
    alias +
    "|flagquantum)\\.Circuit" +
    (direct ? "|" + (direct[1] ?? "Circuit") : "");
  const circuit =
    m[1] === "circuit" ||
    (/^\w+$/.test(m[1]) &&
      new RegExp(
        "^\\s*" + m[1] + "\\s*=\\s*(?:" + constructor + ")\\s*\\(",
        "m",
      ).test(before));
  const imported =
    /^\s*(import\s+flagquantum\.algorithms|from\s+flagquantum\s+import\s+algorithms)\b(?:[ \t]+as[ \t]+(\w+))?/m.exec(
      before,
    );
  const algorithmAlias =
    imported &&
    (imported[2] ??
      (imported[1].startsWith("from")
        ? "algorithms"
        : "flagquantum.algorithms"));
  const items = (
    m[1] === algorithmAlias ? algorithms : module ? sdk : circuit ? gates : []
  )
    .filter(([name]) => name.toLowerCase().startsWith(m[2].toLowerCase()))
    .map(([name, text, signature, help]) => ({
      name,
      local: false,
      text: text.replace("fq.", m[1] + "."),
      signature,
      help,
    }));
  if (items.length) return { items, start: before.length - m[2].length };
}
