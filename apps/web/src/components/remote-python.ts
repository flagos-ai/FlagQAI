import { remoteTools } from "../api/remote-files";
type API = typeof import("../monaco-entry");
type Editor = import("../monaco-entry").editor.IStandaloneCodeEditor;
type Position = import("../monaco-entry").IPosition;
type Target = { path: string; line: number; column: number };
export type PythonLink = {
  path: string;
  session: string;
  lines: number[];
  toggle: (line: number) => void;
  go: (target: Target) => void;
  ready: (locate: (target: Target) => void) => void;
  error: (message: string) => void;
};

export function remotePython(api: API, editor: Editor, link: () => PythonLink) {
  const model = editor.getModel()!;
  const { session, path } = link();
  const controller = new AbortController();
  const locate = ({ line, column }: Target) => {
    editor.setPosition({ lineNumber: line, column });
    editor.revealLineInCenter(line);
    editor.focus();
  };
  const query = async (
    method: string,
    pos: Position,
    signal = controller.signal,
  ) => {
    const source = model.getValue();
    if (source.length > 524288) return;
    const version = model.getVersionId();
    const column = Array.from(
      model.getLineContent(pos.lineNumber).slice(0, pos.column - 1),
    ).length;
    const data = await remoteTools.python(
      session,
      path,
      method,
      source,
      pos.lineNumber,
      column,
      signal,
    );
    if (
      !signal.aborted &&
      !model.isDisposed() &&
      model.getVersionId() === version
    )
      return data;
  };
  const complete = api.languages.registerCompletionItemProvider("python", {
    triggerCharacters: ["."],
    async provideCompletionItems(m, pos, _, token) {
      if (m !== model) return;
      const cancel = new AbortController();
      const registration = token.onCancellationRequested(() => cancel.abort());
      try {
        await new Promise((r) => setTimeout(r, 180));
        if (cancel.signal.aborted || controller.signal.aborted) return;
        const data = await query(
          "complete",
          pos,
          AbortSignal.any([cancel.signal, controller.signal]),
        );
        const word = m.getWordUntilPosition(pos);
        return {
          suggestions: (data?.items || []).map((item) => ({
            label: item.name,
            detail: item.detail,
            insertText: item.name,
            sortText: "0" + item.name,
            kind: api.languages.CompletionItemKind.Text,
            range: new api.Range(
              pos.lineNumber,
              word.startColumn,
              pos.lineNumber,
              pos.column,
            ),
          })),
        };
      } catch {
        return;
      } finally {
        registration.dispose();
      }
    },
  });
  const hover = api.languages.registerHoverProvider("python", {
    async provideHover(m, pos, token) {
      if (m !== model || !m.getWordAtPosition(pos)) return;
      try {
        const data = await query("hover", pos);
        if (data?.text && !token.isCancellationRequested)
          return {
            contents: [
              {
                value: data.text
                  .split("\n")
                  .map((l) => "    " + l)
                  .join("\n"),
              },
            ],
          };
      } catch {
        return;
      }
    },
  });
  const definition = editor.addAction({
    id: "fq.remote.definition",
    label: "Go to Python definition",
    keybindings: [api.KeyCode.F12],
    run: async () => {
      try {
        const data = await query("definition", editor.getPosition()!);
        if (!data?.line || !data.path) {
          if (!controller.signal.aborted)
            link().error("No definition found inside this workspace.");
          return;
        }
        const target = {
          path: data.path,
          line: data.line,
          column: data.column || 1,
        };
        if (data.path === path) locate(target);
        else link().go(target);
      } catch (e) {
        if (!controller.signal.aborted) link().error(String(e));
      }
    },
  });
  editor.updateOptions({ glyphMargin: true });
  const breaks = editor.createDecorationsCollection();
  const mouse = editor.onMouseDown((e) => {
    if (
      e.target.type === api.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
      e.target.position
    )
      link().toggle(e.target.position.lineNumber);
  });
  editor.addCommand(api.KeyCode.F9, () =>
    link().toggle(editor.getPosition()!.lineNumber),
  );
  let timer = 0;
  const diagnose = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      try {
        const d = await query("diagnostics", { lineNumber: 1, column: 1 });
        if (!d) return;
        const line = d.line || 1,
          column = d.column || 1;
        api.editor.setModelMarkers(
          model,
          "remote-python",
          d.message
            ? [
                {
                  startLineNumber: line,
                  endLineNumber: line,
                  startColumn: column,
                  endColumn: column + 1,
                  severity: api.MarkerSeverity.Error,
                  message: d.message,
                },
              ]
            : [],
        );
      } catch {
        /* Editing remains available while SSH is offline. */
      }
    }, 1100);
  };
  const change = editor.onDidChangeModelContent(diagnose);
  diagnose();
  let previous = "";
  return {
    sync: () => {
      const rows = link().lines.filter((l) => l <= model.getLineCount());
      if (previous !== rows.join(",")) {
        previous = rows.join(",");
        breaks.set(
          rows.map((l) => ({
            range: new api.Range(l, 1, l, 1),
            options: { glyphMarginClassName: "fq-debug-dot" },
          })),
        );
      }
    },
    ready: () => link().ready(locate),
    dispose: () => {
      controller.abort();
      clearTimeout(timer);
      for (const d of [change, mouse, hover, complete, definition]) d.dispose();
    },
  };
}
