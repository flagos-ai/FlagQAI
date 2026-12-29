import { UIIcon } from "./UIIcon";
import { ProjectFileIcon } from "./ProjectFileIcon";
import { useContext } from "react";
import { DocumentContext, documentDirty } from "../hooks/useDocuments";
import { FileMenu } from "./FileMenu";
import { useLocale } from "./Locale";
import { groupTabs, openTabs } from "../state/editor-tabs";
import { CloseButton } from "./CloseButton";
import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { Modal } from "./Modal";
import { projectDirty, projectNeedsReview } from "../state/project-workspace";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
export function ProjectTabs({
  state,
  dispatch: send,
  secondary = false,
  onReview,
  fileReviews,
  split: splitModel,
  reopen: reopenModel,
  canReopen: canReopenModel,
  inactive = false,
  grouped = false,
}: {
  secondary?: boolean;
  inactive?: boolean;
  grouped?: boolean;
  split: (id: string, left: boolean) => void;
  reopen: () => void;
  canReopen: boolean;
  onReview: (id: string) => void;
  fileReviews?: Map<string, import("./ProjectExplorer").AgentFileReview>;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();
  const origin = useRef<HTMLButtonElement | null>(null);
  const showMenu = (
    target: HTMLButtonElement,
    id: string,
    x: number,
    y: number,
  ) => {
    origin.current = target;
    setMenu({
      id,
      x,
      y,
    });
  };
  const drag = useRef<string | null>(null);
  const docs = useContext(DocumentContext);
  const models = grouped ? groupTabs(state, inactive) : openTabs(state);
  const texts = (inactive ? [] : (docs?.tabs ?? []))
    .filter((t) => secondary === (t === docs?.side))
    .map((t) => ({
      id: t.file.id,
      path: t.file.path,
      source: t.source,
      base: t.file.source,
      document: t,
    }));
  const ranks = new Map(docs?.order?.map((id, i) => [id, i]));
  const open = [...(secondary ? [] : models), ...texts];
  if (ranks.size && !grouped)
    open.sort(
      (a, b) => (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity),
    );
  const text = (id?: string) => docs?.tabs.find((t) => t.file.id === id);
  const restoreFocus = useRef(false);
  const dispatch = (action: WorkspaceAction) => {
    if (action.type === "project-close-tab")
      restoreFocus.current = !!menu || !!bar.current?.contains(document.activeElement);
    if (docs && action.type === "project-tab") {
      const t = text(action.id);
      if (t) {
        if (!secondary) docs.activate(t.file.path);
        return;
      }
      docs.activate();
    }
    if (docs && action.type === "project-close-tab") {
      const t = text(action.id);
      if (t) {
        if (pins.includes(action.id))
          send({
            type: "project-layout",
            layout: { pins: pins.filter((id) => id !== action.id) },
          });
        return docs.close(t.file.path);
      }
    }
    if (
      docs &&
      action.type === "project-reorder" &&
      (texts.length || ranks.size)
    ) {
      const ids = open.map((t) => t.id);
      const from = ids.indexOf(action.id),
        to = ids.indexOf(action.target);
      if (from >= 0 && to >= 0) ids.splice(to, 0, ids.splice(from, 1)[0]);
      docs.reorder(ids);
      if (text(action.id) || text(action.target)) return;
    }
    send(action);
  };
  function split(id: string, left: boolean) {
    const t = text(id);
    if (docs && (t || docs.active)) {
      send({ type: "project-layout", layout: { split: undefined } });
      if (t) {
        const main =
          t === docs.active
            ? docs.tabs.find((other) => other !== t)?.file.path
            : docs.active?.file.path;
        docs.split(t.file.path, left, main);
      } else {
        docs.split(docs.active!.file.path, !left);
        send({ type: "project-tab", id });
      }
    } else {
      if (docs?.side) docs.split();
      splitModel(id, left);
    }
  }
  const canReopen = !secondary && (!!docs?.recent || canReopenModel);
  const reopen = () =>
    docs?.recent ? void docs.reopen(docs.recent) : reopenModel();
  const left = docs?.side
    ? secondary
      ? docs.left
      : !docs.left
    : inactive
      ? state.editorLayout?.split?.left
      : !state.editorLayout?.split?.left;
  const pins = state.editorLayout?.pins ?? [];
  const pinned = menu && pins.includes(menu.id);
  const dirty = open.map((tab) =>
    "project" in tab ? projectDirty(tab)
      : "document" in tab ? documentDirty(tab.document)
      : tab.source !== tab.base,
  );
  const unsaved = cn ? "未保存的更改" : "Unsaved changes";
  const names = open.map((tab) => tab.path.split("/").at(-1));
  const active = secondary
    ? docs?.side?.file.id
    : !inactive && docs?.active
      ? docs.active.file.id
      : inactive
        ? state.editorLayout?.split?.id
        : (state.activeProjectTab ?? state.activeLibraryTab);
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body)
      bar.current?.querySelector<HTMLButtonElement>('button[aria-current="true"]')?.focus();
  });

  useEffect(() => {
    const strip = bar.current;
    if (!strip) return;
    const reveal = () => {
      const selected = strip.querySelector<HTMLElement>(":scope > :focus-within") ??
        strip.querySelector<HTMLElement>(":scope > .selected");
      if (!selected || !strip.clientWidth) return;
      const bounds = strip.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
      else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [active]);
  const index = open.findIndex((t) => t.id === menu?.id);
  const right = open.slice(index + 1).filter((t) => !pins.includes(t.id));
  const [showDrafts, setShowDrafts] = useState(false);
  const retainedText = docs?.retained ?? [];
  const retained = [
    ...(state.libraryTabs ?? []).filter((t) => t.closed && t.source !== t.base),
    ...(state.projectTabs || []).filter(
      (tab) => tab.closed && (projectDirty(tab) || tab.editorLink.incoming),
    ),
  ];
  const count = retained.length + retainedText.length;
  if (!state.project && !open.length && !count) return null;
  return (
    <>
      <div
        ref={bar}
        className="fq-project-tabs"
        role="group"
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.nativeEvent.isComposing ||
              event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          const { key } = event;
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
          const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button[aria-current]",
          ));
          const index = tabs.indexOf(event.target as HTMLButtonElement);
          if (index < 0) return;
          event.preventDefault();
          event.stopPropagation();
          const next = key === "Home" ? 0 : key === "End" ? tabs.length - 1
            : (index + (key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
          tabs[next].focus();
        }}
        aria-label={
          grouped || docs?.side
            ? left
              ? cn
                ? "左侧编辑器组"
                : "Left editor group"
              : cn
                ? "右侧编辑器组"
                : "Right editor group"
            : cn
              ? "已打开的项目文件"
              : "Open project files"
        }
        onDragOver={(e) => {
          if (
            (grouped || docs?.side) &&
            e.dataTransfer.types.includes("application/x-flagqai-tab")
          )
            e.preventDefault();
        }}
        onDrop={(e) => {
          if ((!grouped && !docs?.side) || e.defaultPrevented) return;
          const id = e.dataTransfer.getData("application/x-flagqai-tab");
          if (!id || open.some((t) => t.id === id)) return;
          e.preventDefault();
          if (docs?.side && id === docs.side.file.id) {
            docs.split(undefined, false, docs.side.file.path);
          } else if (
            secondary &&
            docs?.side &&
            !text(id) &&
            models.some((t) => t.id === id)
          ) {
            send({ type: "project-tab", id });
            docs.split(docs.side.file.path, !left);
          } else split(id, !!left);
        }}
      >
        {!secondary && (!grouped || left) && (
          <button
            className={!active ? "selected" : ""}
            aria-current={!active}
            onClick={() => dispatch({ type: "project-tab" })}
          >
            {cn ? "临时草稿" : "Scratch"}
          </button>
        )}
        {!secondary && (!grouped || left) && !!count && (
          <button
            className="fq-retained-drafts"
            aria-label={`Retained drafts (${count})`}
            title="Reopen closed files with retained drafts"
            onClick={() => setShowDrafts(true)}
          >
            {cn ? "草稿" : "Drafts"} · {count}
          </button>
        )}
        {open.map((tab, i) => (
          <div
            className={tab.id === active ? "selected" : ""}
            data-split={inactive && tab.id === active}
            data-preview={tab.id === state.previewTab}
            onDoubleClick={() => dispatch({ type: "project-pin", id: tab.id })}
            key={tab.id}
            draggable
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              dispatch({ type: "project-close-tab", id: tab.id });
            }}
            onDragStart={(e) => {
              drag.current = tab.id;
              e.dataTransfer.setData("application/x-flagqai-tab", tab.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={() => (drag.current = null)}
            onDragOver={(e) => {
              if (drag.current) e.preventDefault();
            }}
            onDrop={(e) => {
              if (!drag.current) return;
              e.preventDefault();
              dispatch({
                type: "project-reorder",
                id: drag.current,
                target: tab.id,
              });
              drag.current = null;
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              showMenu(
                e.currentTarget.querySelector("button")!,
                tab.id,
                e.clientX,
                e.clientY,
              );
            }}
          >
            <button
              aria-haspopup="menu"
              aria-expanded={menu?.id === tab.id}
              aria-current={tab.id === active}
              aria-description={dirty[i] ? unsaved : undefined}
              onKeyDown={(e) => {
                if (
                  e.key === "ContextMenu" ||
                  (e.shiftKey && e.key === "F10")
                ) {
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  showMenu(e.currentTarget, tab.id, rect.left, rect.bottom + 3);
                }
              }}
              aria-label={cn ? `切换到 ${tab.path}` : `Switch to ${tab.path}`}
              title={
                tab.id === state.previewTab
                  ? tab.path + " · Preview · Double-click to keep"
                  : ("project" in tab ? tab.project.name + " / " : "") +
                    tab.path
              }
              onClick={() => dispatch({ type: "project-tab", id: tab.id })}
            >
              {pins.includes(tab.id) && (
                <span role="img" aria-label={cn ? "已固定" : "Pinned"}>
                  <UIIcon name="pin" size={13} />
                </span>
              )}
              <ProjectFileIcon path={tab.path} />
              <span className="fq-tab-name">{names[i]}</span>
              {names.indexOf(names[i]) !== names.lastIndexOf(names[i]) && (
                <span className="fq-tab-parent">
                  {tab.path.split("/").slice(0, -1).join("/") ||
                    ("project" in tab ? "./" : tr("Models"))}
                </span>
              )}
              {dirty[i] && (
                <span className="fq-tab-unsaved" title={unsaved} aria-hidden="true" />
              )}
            </button>
            {"project" in tab && (projectNeedsReview(tab) || fileReviews?.get(tab.path)?.pending) && (
              <button
                className="fq-tab-review"
                aria-label={`Review changes in ${tab.path}`}
                title={
                  tab.editorLink.incoming
                    ? "Agent changes available · Your draft is protected"
                    : "Updated by Agent · Review changes"
                }
                onClick={() => {
                  const review = fileReviews?.get(tab.path);
                  if (review?.pending && !tab.editorLink.incoming) review.open();
                  else onReview(tab.id);
                }}
              >
                <span aria-hidden="true" />
              </button>
            )}
            {tab.id === state.previewTab && (
              <button
                className="fq-pin-preview"
                aria-label={"Keep open " + tab.path}
                title={cn ? "固定标签页" : "Keep open"}
                onClick={() => dispatch({ type: "project-pin", id: tab.id })}
              >
                {cn ? "固定" : "Keep"}
              </button>
            )}
            <CloseButton
              title={cn ? "关闭标签页并保留草稿" : "Close tab · Draft retained"}
              label={
                "document" in tab
                  ? (cn ? "关闭 " : "Close ") + tab.path
                  : cn
                    ? `关闭 ${tab.path} 并保留草稿`
                    : `Close ${tab.path} (draft retained)`
              }
              onClick={() =>
                dispatch({ type: "project-close-tab", id: tab.id })
              }
            />
          </div>
        ))}
      </div>
      {menu && index >= 0 && (
        <FileMenu
          x={menu.x}
          y={menu.y}
          origin={origin.current}
          close={() => setMenu(undefined)}
        >
          <button
            role="menuitem"
            autoFocus
            onClick={() => dispatch({ type: "project-tab", id: menu.id })}
          >
            {cn ? "打开文件" : "Open file"}
          </button>
          <hr />
          {[-1, 1].map((n) => (
            <button
              key={n}
              role="menuitem"
              disabled={!open[index + n]}
              onClick={() => {
                origin.current?.focus();
                dispatch({
                  type: "project-reorder",
                  id: menu.id,
                  target: open[index + n].id,
                });
              }}
            >
              {cn
                ? n === 1
                  ? "右移"
                  : "左移"
                : n === 1
                  ? "Move right"
                  : "Move left"}
            </button>
          ))}
          <button role="menuitem" onClick={() => split(menu.id, false)}>
            {cn ? "向右拆分" : "Split right"}
          </button>
          <button role="menuitem" onClick={() => split(menu.id, true)}>
            {cn ? "向左拆分" : "Split left"}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              origin.current?.focus();
              dispatch({ type: "project-pin", id: menu.id });
              dispatch({
                type: "project-layout",
                layout: {
                  pins: pinned
                    ? pins.filter((id) => id !== menu.id)
                    : [...pins, menu.id],
                },
              });
            }}
          >
            {pinned
              ? cn
                ? "取消固定"
                : "Unpin tab"
              : cn
                ? "固定标签页"
                : "Pin tab"}
          </button>
          <hr />
          <button
            role="menuitem"
            onClick={() => dispatch({ type: "project-close-tab", id: menu.id })}
          >
            {cn ? "关闭标签页" : "Close tab"}
          </button>
          <button
            role="menuitem"
            disabled={
              !open.some((t) => t.id !== menu.id && !pins.includes(t.id))
            }
            onClick={() => {
              if (!inactive) dispatch({ type: "project-tab", id: menu.id });
              open
                .filter((t) => t.id !== menu.id && !pins.includes(t.id))
                .forEach((t) =>
                  dispatch({ type: "project-close-tab", id: t.id }),
                );
            }}
          >
            {cn ? "关闭其他标签页" : "Close other tabs"}
          </button>
          <button
            role="menuitem"
            disabled={!right.length}
            onClick={() => {
              right.forEach((t) =>
                dispatch({ type: "project-close-tab", id: t.id }),
              );
            }}
          >
            {cn ? "关闭右侧标签页" : "Close tabs to the right"}
          </button>
          <button role="menuitem" disabled={!canReopen} onClick={reopen}>
            {cn ? "重新打开关闭的标签页" : "Reopen closed tab"}
          </button>
        </FileMenu>
      )}
      {showDrafts && (
        <Modal
          className="fq-attachment-preview fq-retained-draft-dialog"
          label={cn ? "保留的项目草稿" : "Retained project drafts"}
          onClose={() => setShowDrafts(false)}
        >
          <header>
            <h2>{cn ? "保留的草稿" : "Retained drafts"}</h2>
            <CloseButton
              label="Close retained drafts"
              onClick={() => setShowDrafts(false)}
            />
          </header>
          {count ? (
            <div className="fq-retained-draft-list">
              {retainedText.map((t) => (
                <button
                  key={t.file.id}
                  onClick={() => {
                    setShowDrafts(false);
                    void docs?.reopen(t.file.path);
                  }}
                >
                  <strong>{t.file.path}</strong>
                </button>
              ))}
              {retained.map((tab) => (
                <button
                  key={tab.id}
                  aria-label={`Reopen ${"project" in tab ? tab.project.name : "Models"} / ${tab.path}`}
                  onClick={() => {
                    setShowDrafts(false);
                    dispatch({ type: "project-tab", id: tab.id });
                  }}
                >
                  <strong>{tab.path}</strong>
                  <small>
                    {"project" in tab ? tab.project.name : tr("Models")} ·{" "}
                    {!("project" in tab) || projectDirty(tab)
                      ? "Unsaved changes"
                      : "Saved code"}
                    {tab.editorLink?.incoming
                      ? " · Agent changes to review"
                      : ""}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <p>No closed drafts to recover.</p>
          )}
        </Modal>
      )}
    </>
  );
}
