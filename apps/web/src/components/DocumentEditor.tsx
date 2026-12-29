import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { DocumentContext } from "../hooks/useDocuments";
import { documentLanguage } from "../state/document-language";
import { fonts, type EditorOptions } from "../state/editor-assist";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import { ProjectTabs } from "./ProjectTabs";
import type { ProjectWorkspace } from "../hooks/useProjectWorkspace";
import { useEditorPosition } from "../hooks/useEditorPosition";
import { useLocale } from "./Locale";

import { CodeDiff } from "./CodeDiff";
import { MonacoSource, type EditorHandle } from "./MonacoSource";
import { UIIcon } from "./UIIcon";

export function DocumentEditor({
  state,
  dispatch,
  workspace,
  secondary = false,
  onSelection,
  options: settings,
  monaco,
}: {
  workspace: ProjectWorkspace;
  secondary?: boolean;
  onSelection?: (range?: {
    id: string;
    start: number;
    end: number;
    source: string;
  }) => void;
  options: EditorOptions;
  monaco: boolean;
  state: WorkspaceState;
  dispatch: (a: WorkspaceAction) => void;
}) {
  const docs = useContext(DocumentContext)!;
  const tab = (secondary ? docs.side : docs.active)!;
  const { file, source, incoming, saving } = tab;
  function select(start: number, end: number) {
    onSelection?.(
      end > start ? { id: file.id, start, end, source } : undefined,
    );
  }
  useEffect(() => () => onSelection?.(undefined), [file.id, onSelection]);
  const error = tab.error ?? tab.saveError;
  const { chinese: cn } = useLocale();
  const [language, label] = documentLanguage(file.path)!;
  const [fallback, plain] = useState(false);
  const options = useMemo(
    () => ({
      ...settings,
      aiBackend: "",
      projectContext: false,
    }),
    [settings],
  );
  const host = useRef<HTMLElement>(null);
  const handle = useRef<EditorHandle | null>(null);
  const basic = useRef<HTMLTextAreaElement | null>(null);
  const position = useEditorPosition(
    file.id,
    basic,
    tab.restored !== "clean" && (fallback || !monaco),
    () => {},
  );
  useEffect(() => {
    const hit = docs.selection;
    if (!hit || hit.id !== file.id || tab.restored === "clean") return;
    let frame = 0;
    const reveal = () => {
      if (basic.current) {
        basic.current.focus();
        basic.current.setSelectionRange(hit.start, hit.start + hit.length);
      } else if (handle.current) handle.current.locate(hit.start, hit.length);
      else {
        frame = requestAnimationFrame(reveal);
        return;
      }
      docs.select(undefined);
    };
    reveal();
    return () => cancelAnimationFrame(frame);
  }, [docs.selection, file.id, tab.restored]);
  const tooLarge = useMemo(() => {
    const limit = 2 * 1024 * 1024;
    return (
      source.length > limit ||
      (source.length * 3 > limit &&
        new TextEncoder().encode(source).length > limit)
    );
  }, [source]);
  const canSave =
    !tab.restored &&
    !saving &&
    !incoming &&
    source !== file.source &&
    !tooLarge;
  const save = () => {
    if (canSave) void docs.save(tab);
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".fq-document-editor") === host.current &&
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "s" &&
        !event.isComposing &&
        !(
          event.target instanceof Element &&
          event.target.closest(".xterm,.fq-shell-panel")
        ) &&
        !document.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        event.stopPropagation();
        save();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  return (
    <section
      ref={host}
      className="fq-document-editor"
      aria-label={label + " · " + file.path}
    >
      <div className="fq-document-bar">
        <span title={file.path}>
          <bdi>{file.path}</bdi>
        </span>
        <span>{label}</span>
        <button disabled={!canSave} onClick={save}>
          <UIIcon name="save" size={14} />
          {saving ? (cn ? "保存中…" : "Saving…") : cn ? "保存" : "Save"}
        </button>
        {!secondary &&
          (docs.dirty ||
            state.projectTabs?.some(
              (t) => !t.closed && t.source !== t.editorLink.base,
            )) && (
            <button
              disabled={workspace.busy}
              onClick={() => void workspace.saveAll()}
            >
              {cn ? "全部保存" : "Save all"}
            </button>
          )}
      </div>
      <ProjectTabs
        state={state}
        dispatch={dispatch}
        secondary={secondary}
        onReview={(id) => {
          docs.activate();
          dispatch({ type: "project-tab", id });
        }}
        split={() => {}}
        canReopen={false}
        reopen={() => {}}
      />
      {workspace.error && !secondary && (
        <div role="alert">{workspace.error}</div>
      )}
      {(error || tooLarge || docs.storageError || fallback) && (
        <div role="alert">
          {error ||
            (tooLarge
              ? cn
                ? "文件超过 2 MiB"
                : "File exceeds 2 MiB"
              : docs.storageError
                ? cn
                  ? "草稿未能缓存"
                  : "Draft could not be cached"
                : cn
                  ? "高亮加载失败，已改用纯文本"
                  : "Highlighting unavailable. Using plain text.")}
        </div>
      )}
      {incoming && (
        <div className="fq-document-review">
          <div role="status">
            {cn ? "文件已在磁盘上修改" : "File changed on disk"}
            <button onClick={() => docs.resolve(false, file.path)}>
              {cn ? "保留草稿" : "Keep draft"}
            </button>
            <button onClick={() => docs.resolve(true, file.path)}>
              {cn ? "使用磁盘版本" : "Use disk version"}
            </button>
          </div>
          <CodeDiff
            before={source}
            after={incoming.source}
            language="plain"
            beforeLabel={cn ? "草稿" : "Draft"}
            afterLabel={cn ? "磁盘" : "Disk"}
          />
        </div>
      )}
      {tab.restored === "clean" ? (
        error ? null : (
          <span role="status">{cn ? "加载中…" : "Loading…"}</span>
        )
      ) : fallback || !monaco ? (
        <textarea
          style={{
            fontFamily: fonts[options.font],
            fontSize: options.size || 14,
            lineHeight: options.height + "px",
            tabSize: options.indent,
          }}
          wrap={options.wrap ? "soft" : "off"}
          ref={basic}
          onSelect={(e) => {
            position.capture(e.currentTarget);
            select(
              e.currentTarget.selectionStart,
              e.currentTarget.selectionEnd,
            );
          }}
          onScroll={(e) => position.capture(e.currentTarget)}
          aria-label={label}
          spellCheck={false}
          value={source}
          onChange={(e) => docs.change(e.target.value, file.path)}
        />
      ) : (
        <MonacoSource
          documentMode
          passive={secondary}
          position={position}
          options={options}
          source={source}
          language={language}
          change={(source) => docs.change(source, file.path)}
          handle={handle}
          issues={[]}
          symbols={[]}
          changed={[]}
          reviewing={false}
          select={select}
          askTab={async () => ""}
          save={save}
          fallback={() => plain(true)}
        />
      )}
    </section>
  );
}
