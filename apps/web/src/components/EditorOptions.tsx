import { useLocale } from "./Locale";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { defaults, fonts, type EditorOptions } from "../state/editor-assist";
import { harnessClient } from "../api/harness";
import { useState, useEffect } from "react";
export function EditorSettings({
  value,
  apply,
  close,
}: {
  value: EditorOptions;
  apply: (v: EditorOptions) => void;
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const [draft, set] = useState(value);
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    setModels([]);
    if (!draft.aiBackend) return;
    const c = new AbortController();
    harnessClient
      .listProviders({ backendId: draft.aiBackend, signal: c.signal })
      .then((list) => {
        if (!c.signal.aborted)
          setModels(
            Array.from(
              new Set(
                list.configured.flatMap((p) =>
                  p.models.map((m) => JSON.stringify([p.route, m])),
                ),
              ),
            ),
          );
      })
      .catch(() => {});
    return () => c.abort();
  }, [draft.aiBackend]);
  return (
    <Modal
      label={tr("Editor settings")}
      className="fq-editor-options"
      onClose={close}
    >
      <header>
        <strong>{tr("Editor settings")}</strong>
        <CloseButton label="Close settings" onClick={close} />
      </header>
      <label>
        Font
        <select
          value={draft.font}
          onChange={(e) => set({ ...draft, font: e.target.value })}
        >
          {Object.keys(fonts).map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </label>
      {(["size", "height", "indent"] as const).map((k) => (
        <label key={k}>
          {
            { size: "Font size", height: "Line height", indent: "Indentation" }[
              k
            ]
          }
          <select
            value={draft[k]}
            onChange={(e) => set({ ...draft, [k]: Number(e.target.value) })}
          >
            {{
              size: [0, 12, 13, 14, 15, 16, 18, 20],
              height: [20, 22, 24, 28, 32],
              indent: [2, 4],
            }[k].map((n) => (
              <option key={n} value={n}>
                {n ? n + (k === "indent" ? " spaces" : " px") : tr("Default")}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label>
        Word wrap (Monaco)
        <input
          type="checkbox"
          checked={draft.wrap}
          onChange={(e) => set({ ...draft, wrap: e.target.checked })}
        />
      </label>
      <label>
        AI Tab
        <select
          aria-label="AI Tab"
          value={draft.aiBackend}
          onChange={(e) =>
            set({
              ...draft,
              aiBackend: e.target.value,
              aiModel: "",
              projectContext: false,
            })
          }
        >
          <option value="">Off</option>
          <option value="dsh">DSH</option>
          <option value="codex">Codex</option>
        </select>
      </label>
      {draft.aiBackend && (
        <>
          <label>
            Completion model
            <select
              value={draft.aiModel}
              onChange={(e) => set({ ...draft, aiModel: e.target.value })}
            >
              <option value="">Backend default</option>
              {Array.from(
                new Set([...models, ...(draft.aiModel ? [draft.aiModel] : [])]),
              ).map((m) => (
                <option key={m} value={m}>
                  {JSON.parse(m).reverse().join(" · ")}
                </option>
              ))}
            </select>
          </label>
          <label>
            Include related project code
            <input
              type="checkbox"
              checked={draft.projectContext}
              onChange={(e) =>
                set({ ...draft, projectContext: e.target.checked })
              }
            />
          </label>
          <small>
            {draft.projectContext
              ? "Includes up to two related snippets from this project, including open drafts. "
              : ""}
            After typing pauses, nearby code is sent to this provider. Requests
            may incur charges. Tab accepts · ⌘/Ctrl + → accepts a word · Esc
            dismisses.
          </small>
        </>
      )}
      <pre
        style={{
          fontFamily: fonts[draft.font],
          fontSize: draft.size || 14,
          lineHeight: draft.height + "px",
        }}
      >
        <span className="fq-token-keyword">def</span> build():
        {"\n" + " ".repeat(draft.indent)}
        <span className="fq-token-keyword">return</span> fq.
        <span className="fq-token-function">{tr("Circuit")}</span>(2)
      </pre>
      <footer>
        <button onClick={() => set(defaults)}>Reset</button>
        <button className="primary" onClick={() => apply(draft)}>
          {tr("Apply")}
        </button>
      </footer>
    </Modal>
  );
}
