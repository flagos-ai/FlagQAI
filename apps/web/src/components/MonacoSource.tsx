import {remotePython,type PythonLink} from "./remote-python";
import { fonts, type EditorOptions } from "../state/editor-assist";
import { useRef, useLayoutEffect, useContext } from "react";
import { WorkspaceTheme } from "./WorkspaceTheme";
import type { Diagnostic } from "../contracts/quantum-workspace";
type API = typeof import("../monaco-entry");
export type EditorHandle = {
  find: () => void;
  locate: (offset: number, length: number) => void;
};
const path = "/assets/monaco.mjs";
export function MonacoSource(props: {
  options: EditorOptions;
  askTab: (
    source: string,
    offset: number,
    signal: AbortSignal,
  ) => Promise<string>;
  symbols: import("../state/source-tools").SymbolToken[];
  changed: number[];
  heat?: { line: number; level: number; label: string }[];
  inspectHeat?: (line: number) => void;
  onSourceLine?: (line: number) => void;
  reviewing: boolean;
  readOnly?: boolean;
  source: string;
  language: string;
  issues: Diagnostic[];
  change: (source: string) => void;
  initialOffset?: number;
  remotePython?: PythonLink;
  select: (start: number, end: number) => void;
  save: () => void;
  edit?: (start: number, end: number) => void;
  run?: () => void;
  handle: React.MutableRefObject<EditorHandle | null>;
  fallback: () => void;
}) {
  const { theme } = useContext(WorkspaceTheme);
  const host = useRef<HTMLDivElement>(null),
    latest = useRef(props),
    sync = useRef<() => void>(() => {}),
    dark = useRef(false);
  useLayoutEffect(() => {
    latest.current = props;
    dark.current = theme === "dark";
    sync.current();
  });
  useLayoutEffect(() => {
    let disposed = false,
      cleanup = () => {};
    if (!document.getElementById("fq-monaco-css")) {
      const link = document.createElement("link");
      link.id = "fq-monaco-css";
      link.rel = "stylesheet";
      link.href = "/assets/monaco.css";
      document.head.append(link);
    }
    import(path)
      .then((api: API) => {
        if (disposed || !host.current) return;
        const scheme = () => (dark.current ? "vs-dark" : "fq-light");
        const instance = api.editor.create(host.current, {
          value: latest.current.source,
          language: props.language,
          automaticLayout: true,
          theme: scheme(),
          minimap: { enabled: false },
          fontSize: 14,
          scrollBeyondLastLine: false,
          ariaLabel: "Monaco code editor",
          padding: { top: 10 },
          fixedOverflowWidgets: true,
        });
        const model = instance.getModel()!;
        const python=props.remotePython?remotePython(api,instance,()=>latest.current.remotePython!):undefined;
        const hover = api.languages.registerHoverProvider(props.language, {
          provideHover(m, position) {
            if (m !== model) return;
            const word = m.getWordAtPosition(position)?.word;
            const sym = latest.current.symbols.find(
              (s) => s.name === word && s.definition,
            );
            return sym
              ? { contents: [{ value: "    " + sym.info }] }
              : undefined;
          },
        });
        let pending: AbortController | undefined;
        const tab = api.languages.registerInlineCompletionsProvider(
          props.language,
          {
            async provideInlineCompletions(m, position, context, token) {
              const p = latest.current;
              if (
                m !== model ||
                !p.options.aiBackend ||
                p.reviewing ||
                !instance.hasTextFocus() ||
                !instance.getSelection()?.isEmpty() ||
                context.selectedSuggestionInfo ||
                position.column !== m.getLineMaxColumn(position.lineNumber)
              )
                return;
              pending?.abort();
              const c = (pending = new AbortController()),
                version = m.getVersionId();
              const cancel = token.onCancellationRequested(() => c.abort());
              try {
                await new Promise((done) => setTimeout(done, 900));
                if (
                  c.signal.aborted ||
                  token.isCancellationRequested ||
                  !instance.hasTextFocus() ||
                  latest.current.options !== p.options ||
                  version !== m.getVersionId()
                )
                  return;
                const text = await p.askTab(
                  m.getValue(),
                  m.getOffsetAt(position),
                  c.signal,
                );
                if (text && !c.signal.aborted && version === m.getVersionId())
                  return {
                    items: [
                      {
                        insertText: text,
                        range: api.Range.fromPositions(position, position),
                      },
                    ],
                  };
              } catch {
                return;
              } finally {
                cancel.dispose();
              }
            },
            freeInlineCompletions() {},
          },
        );
        cleanup = () => {
          pending?.abort();
          python?.dispose();
          tab.dispose();
          hover.dispose();
          instance.dispose();
          model.dispose();
        };
        instance.onDidChangeModelContent(() => {
          if (model.getValue() !== latest.current.source)
            latest.current.change(model.getValue());
        });
        if (props.onSourceLine) {
          instance.onMouseDown(({target}) => {
            if (target.position && target.element?.closest(".fq-line-cost")) {
              latest.current.inspectHeat?.(target.position.lineNumber);
              return;
            }
            if (target.position) latest.current.onSourceLine?.(target.position.lineNumber);
          });
          instance.onDidChangeCursorPosition(({source, position}) => {
            if (source === "keyboard") latest.current.onSourceLine?.(position.lineNumber);
          });
        }
        instance.onDidChangeCursorSelection(({ selection }) =>
          latest.current.select(
            model.getOffsetAt(selection.getStartPosition()),
            model.getOffsetAt(selection.getEndPosition()),
          ),
        );
        if (props.edit) instance.addAction({
          id: "fq.inlineEdit",
          label: "Edit with Agent",

          contextMenuGroupId: "1_modification",
          keybindings: [api.KeyMod.CtrlCmd | api.KeyCode.KeyI],
          run: () => {
            const range = instance.getSelection();
            if (range)
              latest.current.edit?.(
                model.getOffsetAt(range.getStartPosition()),
                model.getOffsetAt(range.getEndPosition()),
              );
          },
        });
        instance.addCommand(api.KeyMod.CtrlCmd | api.KeyCode.KeyS, () =>
          latest.current.save(),
        );
        if (props.run) instance.addCommand(api.KeyMod.CtrlCmd | api.KeyCode.Enter, () =>
          latest.current.run?.(),
        );
        props.handle.current = {
          find: () => instance.trigger("keyboard", "actions.find", null),
          locate: (start, length) => {
            const range = api.Range.fromPositions(
              model.getPositionAt(start),
              model.getPositionAt(start + length),
            );
            instance.setSelection(range);
            instance.revealRangeInCenter(range);
            instance.focus();
          },
        };
        const highlights = instance.createDecorationsCollection();
        const heat = instance.createDecorationsCollection();
        let lastHeat: typeof props.heat;
        let lastChanges: number[] | undefined;
        let lastOptions: EditorOptions | undefined;
        let prevTheme = scheme(),
          issues: Diagnostic[] | undefined;
        let readOnly = false;
        sync.current = () => {
          const p = latest.current;
          if (readOnly !== !!p.readOnly) {
            readOnly = !!p.readOnly;
            instance.updateOptions({ readOnly });
          }
          python?.sync();
          if (p.reviewing || !p.options.aiBackend) pending?.abort();
          if (lastOptions !== p.options) {
            const o = (lastOptions = p.options);
            instance.updateOptions({
              fontFamily: fonts[o.font],
              fontSize: o.size || 14,
              lineHeight: o.height,
              wordWrap: o.wrap ? "on" : "off",
            });
            model.updateOptions({ tabSize: o.indent, insertSpaces: true });
          }
          if (model.getValue() !== p.source) {
            const view = p.initialOffset !== undefined ? instance.saveViewState() : null;
            model.setValue(p.source);
            if (view) instance.restoreViewState(view);
          }
          if (lastHeat !== p.heat) {
            lastHeat = p.heat;
            heat.set((p.heat ?? []).map(({ line, level, label }) => {
              const end = model.getLineMaxColumn(line);
              return {
                range: new api.Range(line, 1, line, end),
                options: {
                  isWholeLine: true,
                  className: "fq-heat-" + level,
                  after: { content: "   " + label, inlineClassName: "fq-line-cost fq-cost-" + level },
                },
              };
            }));
          }
          if (!p.reviewing && lastChanges !== p.changed) {
            lastChanges = p.changed;
            highlights.set(
              p.changed.map((line) => ({
                range: new api.Range(line, 1, line, 1),
                options: {
                  isWholeLine: true,
                  className: p.onSourceLine ? "fq-synth-linked-line" : "fq-agent-changed-line",
                },
              })),
            );
            if (p.changed.length) {
              if (p.onSourceLine) instance.revealLineInCenterIfOutsideViewport(p.changed[0]);
              else instance.revealLineInCenter(p.changed[0]);
            }
          }
          if (prevTheme !== scheme())
            api.editor.setTheme((prevTheme = scheme()));
          if (issues !== p.issues) {
            issues = p.issues;
            api.editor.setModelMarkers(
              model,
              "flagqai",
              issues.map((d) => ({
                ...api.Range.fromPositions(
                  model.getPositionAt(d.start),
                  model.getPositionAt(d.start + Math.max(1, d.length)),
                ),
                severity:
                  d.severity === "error"
                    ? api.MarkerSeverity.Error
                    : api.MarkerSeverity.Warning,
                message: d.message,
              })),
            );
          }
        };
        sync.current();
        if (props.initialOffset && Number.isFinite(props.initialOffset)) {
          const position = model.getPositionAt(props.initialOffset);
          instance.setPosition(position);
          instance.revealPositionInCenter(position);
        }
        python?.ready();
      })
      .catch(() => {
        if (!disposed) latest.current.fallback();
      });
    return () => {
      disposed = true;
      props.handle.current = null;
      sync.current = () => {};
      cleanup();
    };
  }, []);
  return (
    <div
      ref={host}
      className="fq-monaco"
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    />
  );
}
