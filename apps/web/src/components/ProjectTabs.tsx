import { useLocale } from "./Locale";
import { openTabs } from "../state/editor-tabs";
import { CloseButton } from "./CloseButton";
import { useState, useRef, useEffect } from "react";
import { Modal } from "./Modal";
import { projectDirty, projectNeedsReview } from "../state/project-workspace";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
export function ProjectTabs({
  state,
  dispatch,
  onReview,
}: {
  onReview: (id: string) => void;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const { t: tr } = useLocale();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();
  const drag = useRef<string | null>(null);
  const open = openTabs(state);
  const active = state.activeProjectTab ?? state.activeLibraryTab;
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bar.current
      ?.querySelector(".selected")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  const index = open.findIndex((t) => t.id === menu?.id);
  const [showDrafts, setShowDrafts] = useState(false);
  const retained = [
    ...(state.libraryTabs ?? []).filter((t) => t.closed),
    ...(state.projectTabs || []).filter(
      (tab) => tab.closed && (projectDirty(tab) || tab.editorLink.incoming),
    ),
  ];
  if (!state.project && !open.length && !retained.length) return null;
  return (
    <>
      <div
        ref={bar}
        className="fq-project-tabs"
        aria-label="Open project files"
      >
        <button
          className={!active ? "selected" : ""}
          onClick={() => dispatch({ type: "project-tab" })}
        >
          Scratch
        </button>
        {!!retained.length && (
          <button
            className="fq-retained-drafts"
            aria-label={`Retained drafts (${retained.length})`}
            title="Reopen closed files with retained drafts"
            onClick={() => setShowDrafts(true)}
          >
            Drafts · {retained.length}
          </button>
        )}
        {open.map((tab) => (
          <div
            className={tab.id === active ? "selected" : ""}
            data-preview={tab.id === state.previewTab}
            onDoubleClick={() => dispatch({ type: "project-pin", id: tab.id })}
            key={tab.id}
            draggable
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
              setMenu({
                id: tab.id,
                x: Math.max(0, Math.min(e.clientX, window.innerWidth - 210)),
                y: Math.max(0, Math.min(e.clientY, window.innerHeight - 196)),
              });
            }}
          >
            <button
              aria-label={`Switch to ${tab.path}`}
              title={
                tab.id === state.previewTab
                  ? tab.path + " · Preview · Double-click to keep"
                  : ("project" in tab ? tab.project.name + " / " : "") +
                    tab.path
              }
              onClick={() => dispatch({ type: "project-tab", id: tab.id })}
            >
              {tab.path.split("/").at(-1)}
              {("project" in tab
                ? projectDirty(tab)
                : tab.source !== tab.base) && (
                <span
                  className="fq-tab-unsaved"
                  title="Unsaved changes"
                  aria-label="Unsaved changes"
                />
              )}
            </button>
            {"project" in tab && projectNeedsReview(tab) && (
              <button
                className="fq-tab-review"
                aria-label={`Review changes in ${tab.path}`}
                title={
                  tab.editorLink.incoming
                    ? "Agent changes available · Your draft is protected"
                    : "Updated by Agent · Review changes"
                }
                onClick={() => onReview(tab.id)}
              >
                <span aria-hidden="true" />
              </button>
            )}
            {tab.id === state.previewTab && (
              <button
                className="fq-pin-preview"
                aria-label={"Keep open " + tab.path}
                title="Keep open"
                onClick={() => dispatch({ type: "project-pin", id: tab.id })}
              >
                Keep
              </button>
            )}
            <CloseButton
              title="Close tab · Draft retained"
              label={`Close ${tab.path} (draft retained)`}
              onClick={() =>
                dispatch({ type: "project-close-tab", id: tab.id })
              }
            />
          </div>
        ))}
      </div>
      {menu && index >= 0 && (
        <div
          className="fq-tab-overlay"
          onPointerDown={() => setMenu(undefined)}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu(undefined);
          }}
        >
          <div
            role="menu"
            aria-label="File actions"
            style={{ left: menu.x, top: menu.y }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setMenu(undefined)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setMenu(undefined);
              }
            }}
          >
            <button
              role="menuitem"
              autoFocus
              onClick={() => dispatch({ type: "project-tab", id: menu.id })}
            >
              Open file
            </button>
            {[-1, 1].map((n) => (
              <button
                key={n}
                role="menuitem"
                disabled={!open[index + n]}
                onClick={() =>
                  dispatch({
                    type: "project-reorder",
                    id: menu.id,
                    target: open[index + n].id,
                  })
                }
              >
                Move {n === 1 ? "right" : "left"}
              </button>
            ))}
            <button
              role="menuitem"
              onClick={() =>
                dispatch({ type: "project-close-tab", id: menu.id })
              }
            >
              Close tab
            </button>
            <button
              role="menuitem"
              disabled={open.length < 2}
              onClick={() => {
                dispatch({ type: "project-tab", id: menu.id });
                open
                  .filter((t) => t.id !== menu.id)
                  .forEach((t) =>
                    dispatch({ type: "project-close-tab", id: t.id }),
                  );
              }}
            >
              Close other tabs
            </button>
          </div>
        </div>
      )}
      {showDrafts && (
        <Modal
          className="fq-attachment-preview fq-retained-draft-dialog"
          label="Retained project drafts"
          onClose={() => setShowDrafts(false)}
        >
          <header>
            <h2>Retained drafts</h2>
            <CloseButton
              label="Close retained drafts"
              onClick={() => setShowDrafts(false)}
            />
          </header>
          <p>
            Your closed drafts are kept here. Reopen a file to continue editing.
          </p>
          {retained.length ? (
            <div className="fq-retained-draft-list">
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
