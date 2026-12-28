import { suggestions } from "./state/editor-assist";
import "monaco-editor/esm/vs/editor/editor.all.js";
import "monaco-editor/esm/vs/basic-languages/python/python.contribution.js";
import "monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js";
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js";
import "monaco-editor/esm/vs/basic-languages/css/css.contribution.js";
import "monaco-editor/esm/vs/basic-languages/html/html.contribution.js";
import "monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution.js";
import "monaco-editor/esm/vs/basic-languages/go/go.contribution.js";
import "monaco-editor/esm/vs/basic-languages/rust/rust.contribution.js";
import "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js";
import * as api from "monaco-editor/esm/vs/editor/editor.api.js";
export * from "monaco-editor/esm/vs/editor/editor.api.js";
// A model can outlive a render. Read its current project only when requested.
export const projectServices = new WeakMap<
  api.editor.ITextModel, () => import("./state/project-python").ProjectPython
>();
Object.assign(globalThis, {
  MonacoEnvironment: {
    getWorker: () => new Worker("/assets/editor.worker.js"),
  },
});
api.editor.defineTheme("fq-light", {
  base: "vs",
  inherit: true,
  colors: {
    "editor.foreground": "#192333",
    "editor.selectionBackground": "#287ce52e",
    "editorLineNumber.foreground": "#636e85",
  },
  rules: [
    { token: "identifier", foreground: "192333" },
    { token: "keyword", foreground: "73209c", fontStyle: "bold" },
    { token: "function", foreground: "004bb0" },
    { token: "string", foreground: "006140" },
    { token: "number", foreground: "9a3900" },
    { token: "comment", foreground: "525f72" },
  ],
});
api.languages.register({ id: "qasm" });
api.languages.setLanguageConfiguration("qasm", {
  comments: { lineComment: "//" },
  brackets: [
    ["{", "}"],
    ["(", ")"],
    ["[", "]"],
  ],
});
api.languages.setMonarchTokensProvider("qasm", {
  tokenizer: {
    root: [
      [/\/\/.*/, "comment"],
      [/"[^"]*"/, "string"],
      [
        /\b(OPENQASM|include|qreg|creg|gate|if|qubit|bit|measure|reset|barrier|cx|h|x|rz|ry|rx)\b/,
        "keyword",
      ],
      [/\d+(\.\d+)?/, "number"],
    ],
  },
});
for (const [id, words] of Object.entries({
  python: [
    "import flagquantum as fq",
    "fq.Circuit",
    "from flagquantum import synth",
    "qfunc",
    "QArray",
    "QBit",
    "QNum",
    "Output",
    "allocate",
    "prepare_ghz_state",
    "qft",
    "fq.run",
    "fq.ExecutionOptions",
    "fq.save",
    "print",
    "def",
    "return",
    "import",
    "from",
    "range",
    "for",
    "class",
    "while",
  ],
  qasm: [
    "OPENQASM",
    "include",
    "qreg",
    "creg",
    "measure",
    "barrier",
    "gate",
    "reset",
    "cx",
    "rz",
    "ry",
    "rx",
  ],
})) {
  api.languages.registerCompletionItemProvider(id, {
    triggerCharacters: ["."],
    provideCompletionItems(model, pos, context) {
      const word = model.getWordUntilPosition(pos);
      const prefix = model
        .getLineContent(pos.lineNumber)
        .slice(0, word.startColumn - 1);
      const range = new api.Range(
        pos.lineNumber,
        word.startColumn,
        pos.lineNumber,
        pos.column,
      );
      const before = model.getValueInRange(new api.Range(1, 1, pos.lineNumber, pos.column));
      const manual = context.triggerKind === api.languages.CompletionTriggerKind.Invoke && !word.word;
      const match = projectServices.get(model)?.()?.complete(before, manual) ??
        suggestions(before, id, manual);
      if (match)
        return {
          suggestions: match.items.map((item) => ({
            label: item.name,
            detail: item.signature,
            documentation: item.help,
            kind: item.local ? api.languages.CompletionItemKind.Variable : api.languages.CompletionItemKind.Function,
            insertText:
              model.getLineContent(pos.lineNumber)[pos.column - 1] === "("
                ? item.name
                : item.text,
            range,
          })),
        };
      if (id === "python" && prefix.endsWith("synth.")) {
        return {
          suggestions: [
            "synthesize",
            "InputState",
            "UInt",
            "QArray",
            "QBit",
            "QNum",
            "Output",
            "qfunc",
            "allocate",
            "prepare_ghz_state",
            "qft",
          ].map((label) => ({
            label,
            kind: api.languages.CompletionItemKind.Reference,
            insertText: label,
            range,
          })),
        };
      }
      if (prefix.endsWith(".")) return { suggestions: [] };
      return {
        suggestions: words
          .filter((w) => !prefix.endsWith("fq.") || w.startsWith("fq."))
          .map((label) => ({
            label,
            kind: api.languages.CompletionItemKind.Snippet,
            insertText: prefix.endsWith("fq.") ? label.slice(3) : label,
            range,
          })),
      };
    },
  });
}
