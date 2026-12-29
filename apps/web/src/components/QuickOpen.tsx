import { documentLanguage } from "../state/document-language";
import { useLocale } from "./Locale";
import { projectsAPI } from "../api/projects";
import { UIIcon } from "./UIIcon";
import { useEffect, useMemo, useRef, useState } from "react";

import { findProjectFiles } from "../state/workspace-continuity";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
export function QuickOpen({
  project,
  activePath,
  recent,
  initialQuery = "",
  onOpen,
  onClose,
  onProject,
  error,
  workspaceBusy = false,
}: {
  project?: { id?: string; truncated?: boolean; name: string; documents?: {path:string;kind:string}[]; files?: { path: string; kind?: string }[] };
  activePath?: string;
  recent?: string[];
  initialQuery?: string;
  onOpen: (path: string) => Promise<boolean | undefined>;
  onClose: () => void;
  onProject?: () => void;
  error: string;
  workspaceBusy?: boolean;
}) {
  const { t: tr } = useLocale();
  const [query, setQuery] = useState(initialQuery),
    [index, setIndex] = useState(0),
    [busy, setBusy] = useState(false),
    [attemptedPath, setAttemptedPath] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null),
    lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [catalog, setCatalog] = useState<{path: string; kind: string}[]>();
  const [catalogError, setCatalogError] = useState("");
  useEffect(() => {
    if (!project?.truncated || !project.id) return;
    const controller = new AbortController();
    projectsAPI.names(project.id, undefined, controller.signal).then(({paths}) => {
      if (!controller.signal.aborted)
        setCatalog(paths.map(path => ({path, kind: /\.fqx$/i.test(path) ? "artifact" : "source"})));
    }).catch(e => { if (!controller.signal.aborted) setCatalogError(e.message); });
    return () => controller.abort();
  }, [project?.id, project?.truncated]);
  const loading = !!project?.truncated && !catalog && !catalogError;
  const matches = useMemo(
    () => findProjectFiles(catalog ?? [...(project?.files ?? []), ...(project?.documents ?? [])], query, activePath, recent),
    [catalog, project?.files, project?.documents, query, activePath, recent],
  );
  const absolute = Math.min(index, Math.max(0, matches.length - 1));
  const offset = Math.floor(absolute / 40) * 40;
  const files = loading ? [] : matches.slice(offset, offset + 40);
  const selected = absolute - offset;
  const goToPage = (start: number) => {
    setIndex(start);
    input.current?.focus({ preventScroll: true });
  };
  const open = async (path: string) => {
    if (lock.current || workspaceBusy) return;
    lock.current = true;
    setBusy(true);
    setAttemptedPath(path);
    try {
      const opened = await onOpen(path);
      if (alive.current) {
        if (opened) onClose();
        else input.current?.focus({ preventScroll: true });
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <Modal
      layout="flush"
      className="fq-quick-open"
      label="Find project file"
      onClose={onClose}
      initialFocus={input}
    >
      <header>
        <span>
          {tr("Find file")} <small>{project?.name || "Local workspace"}</small>
        </span>
        <CloseButton label="Close file search" onClick={onClose} />
      </header>
      <input
        ref={input}
        role="combobox"
        aria-label={tr("Find file")}
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls="fq-file-matches"
        aria-describedby="fq-file-match-count"
        aria-activedescendant={
          files.length ? `fq-file-match-${selected}` : undefined
        }
        placeholder="Search by filename or path…"
        maxLength={128}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setIndex(0);
          setAttemptedPath(null);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Home" || event.key === "End") {
            // Keep modified caret-navigation shortcuts available inside the query.
            if (
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              event.shiftKey
            )
              return;
            event.preventDefault();
            setIndex(event.key === "Home" ? 0 : Math.max(0, matches.length - 1));
          }
          if (event.key === "PageDown" || event.key === "PageUp") {
            event.preventDefault();
            setIndex(Math.max(0, Math.min(matches.length - 1, absolute + (event.key === "PageDown" ? 40 : -40))));
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setIndex(
              files.length
                ? (absolute +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    matches.length) %
                    matches.length
                : 0,
            );
          }
          if (event.key === "Enter") {
            event.preventDefault();
            if (!event.repeat && files[selected])
              void open(files[selected].path);
          }
        }}
      />
      {catalogError && <div role="alert">{catalogError}</div>}
      <small className="fq-quick-count">
        <span id="fq-file-match-count" role="status">
        {loading ? tr("Loading…") : offset
          ? `${offset + 1}–${offset + files.length} / ${matches.length}`
          : matches.length > 40
          ? `Showing 40 of ${matches.length} matching files`
          : `${matches.length} matching ${matches.length === 1 ? "file" : "files"}`}
        </span>
        {!loading && matches.length > 40 && (
          <>
            <button type="button" disabled={!offset} aria-label={tr("Previous page")} onClick={() => goToPage(offset - 40)}>
              <UIIcon name="chevron" size={14} />
            </button>
            <button type="button" disabled={offset + 40 >= matches.length} aria-label={tr("Next page")} onClick={() => goToPage(offset + 40)}>
              <UIIcon name="chevron" size={14} />
            </button>
          </>
        )}
      </small>
      <div
        id="fq-file-matches"
        role="listbox"
        aria-label="Matching project files"
      >
        {files.map((file, position) => (
          <button
            id={`fq-file-match-${position}`}
            key={file.path}
            role="option"
            aria-selected={position === selected}
            tabIndex={-1}
            disabled={busy || workspaceBusy}
            onClick={() => void open(file.path)}
            ref={(element) => {
              if (element && position === selected)
                element.scrollIntoView({ block: "nearest" });
            }}
          >
            <span aria-hidden="true">
              <UIIcon
                name={file.kind === "artifact" ? "circuit" : "file"}
                size={14}
              />
            </span>
            <span>
              <b>{file.path.split("/").at(-1)}</b>
              <small>{file.path}</small>
            </span>
            <small>
              {file.kind === "artifact"
                ? "Experiment"
                : file.path.toLowerCase().endsWith(".py")
                  ? "Python"
                  : /\.qasm$/i.test(file.path)
                    ? "OpenQASM"
                    : documentLanguage(file.path)?.[1] ?? "Text"}
            </small>
          </button>
        ))}
      </div>
      {!project ? (
        <div className="fq-quick-empty">
          <button onClick={onProject}>{tr("Open project")}</button>
        </div>
      ) : (
        !loading && !files.length && (
          <p className="fq-quick-empty">
            {query ? "No matching files." : "This project has no files yet."}
          </p>
        )
      )}
      {attemptedPath && error && !busy && !workspaceBusy && (
        <div className="fq-quick-error" role="alert">
          <strong>
            {activePath === attemptedPath
              ? "Could not refresh"
              : "Could not open"}{" "}
            {attemptedPath}
          </strong>
          <p>{error}</p>
          <button
            onClick={() => void open(attemptedPath)}
            aria-label={`Retry opening ${attemptedPath}`}
          >
            Retry opening
          </button>
        </div>
      )}
      {(busy || workspaceBusy) && (
        <footer role="status">
          {busy ? "Opening…" : "Waiting for current project operation…"}
        </footer>
      )}
    </Modal>
  );
}
