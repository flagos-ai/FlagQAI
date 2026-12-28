import { RefactorReview } from "./RefactorReview";
import { symbolReferences } from "../state/project-python";
import { useLocale } from "./Locale";
import { useState, useMemo, useRef, useEffect } from "react";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";

import { replaceDrafts } from "../state/search-replace";
import {
  matches,
  replaceOffsets,
  type SearchMode,
} from "../state/source-tools";
import type {
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import type { ProjectFile } from "../state/project-workspace";
import { CodeDiff } from "./CodeDiff";
export type SearchRequest = {
  mode: SearchMode | "Semantic";
  query: string;
  rename?: boolean;
  symbolOffset?: number;
  direct?: boolean;
};
export type SearchDoc = {
  id: string;
  name: string;
  source: string;
  file?: ProjectFile;
  python: boolean;
};
export function WorkspaceSearch({
  sourceIndex,
  onText,
  state,
  request,
  close,
  jump,
  dispatch,
}: {
  onText?: (query:string)=>void;
  sourceIndex: import("../hooks/useProjectIndex").SourceIndex;
  state: WorkspaceState;
  request: SearchRequest;
  close: () => void;
  jump: (d: SearchDoc, start: number, length: number) => void;
  dispatch: (a: WorkspaceAction) => void;
}) {
  const { t: tr, chinese } = useLocale();
  const [mode, setMode] = useState(request.mode),
    [q, setQ] = useState(request.query),
    [exact, setExact] = useState(false);
  const [editing, setEditing] = useState(!!request.rename),
    [replacement, setReplacement] = useState("");
  const [preview, setPreview] = useState<typeof sourceIndex.index.docs>();
  const initial = state,
    input = useRef<HTMLInputElement>(null);
  const { index, loading, missing } = sourceIndex;
  const docs = preview ?? index.docs;
  const [origin] = useState(sourceIndex.activeId);
  const scoped = request.symbolOffset !== undefined && mode === "References" && q === request.query;
  const symbol = useMemo(() => scoped
    ? symbolReferences(docs, origin, request.symbolOffset!)
    : undefined, [docs, scoped, origin, request.symbolOffset]);
  const lengthAt = (doc: SearchDoc, start: number) =>
    symbol?.hits.get(doc.id)?.get(start)?.length ?? q.length;
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const semantic = useMemo(
    () => (mode === "Semantic" ? index.search(q) : []),
    [mode, index, q],
  );
  const hitCache = useRef(
    new WeakMap<
      SearchDoc,
      { q: string; mode: SearchMode; exact: boolean; offsets: number[] }
    >(),
  );
  function hits(doc: SearchDoc) {
    if (mode === "Semantic") return [];
    if (scoped && !symbol) return [];
    if (symbol) return [...(symbol.hits.get(doc.id)?.keys() ?? [])];
    const cached = hitCache.current.get(doc);
    if (
      cached &&
      cached.q === q &&
      cached.mode === mode &&
      cached.exact === exact
    )
      return cached.offsets;
    const offsets = matches(doc.source, q, mode, doc.python, exact);
    hitCache.current.set(doc, { q, mode, exact, offsets });
    return offsets;
  }
  const groups = useMemo(
    () =>
      docs
        .map((doc) => ({
          doc,
          offsets: hits(doc),
        }))
        .filter((g) => g.offsets.length),
    [docs, q, mode, exact, symbol, scoped],
  );
  const count = groups.reduce((n, g) => n + g.offsets.length, 0);
  const [direct, setDirect] = useState(request.direct);
  useEffect(() => {
    if (
      !loading &&
      direct &&
      count === 1 &&
      !missing &&
      !initial.project?.truncated
    ) {
      setDirect(false);
      jump(groups[0].doc, groups[0].offsets[0], lengthAt(groups[0].doc, groups[0].offsets[0]));
    }
  }, [loading, direct, count]);
  const changes = useMemo(
    () =>
      !preview
        ? []
        : groups
            .filter((g) => !skip.has(g.doc.id))
            .map(({ doc, offsets }) => ({
              ...doc,
              after: replaceOffsets(doc.source, symbol
                ? offsets.filter((start) => symbol.hits.get(doc.id)?.get(start)?.edit)
                : offsets, symbol?.target.name.length ?? q.length, replacement),
            }))
            .filter((c) => c.after !== c.source),
    [preview, groups, skip, q, replacement, symbol],
  );
  const check = useMemo(
    () =>
      preview && changes.length
        ? loading ||
          changes.some(
            (c) =>
              !index.docs.some(
                (doc) =>
                  doc.id === c.id &&
                  doc.source === c.source &&
                  doc.file?.revision === c.file?.revision,
              ),
          )
          ? "Sources changed. Review the latest results."
          : replaceDrafts(state, changes).error?.message
        : undefined,
    [state, changes, preview, loading, index],
  );
  const [limit, setLimit] = useState(150);
  let remaining = limit;
  const incomplete =
    missing || initial.project?.truncated || initial.project?.errors?.length;
  const diskChanged = scoped && state.project?.files?.some(file => {
    const tab = state.projectTabs?.find(t => !t.closed && t.project.id === state.project?.id && t.path === file.path);
    const link = tab && tab.id === state.activeProjectTab ? state.editorLink : tab?.editorLink;
    return link && (link.incoming || link.change?.outcome === "pending" ||
      (file.revision && file.revision !== link.revision));
  });
  const conflict = scoped && !loading
    ? !symbol ? "Cannot resolve a project symbol here."
      : !editing ? ""
      : diskChanged ? "Review pending disk changes before renaming."
      : incomplete ? "Complete the project index before renaming."
      : symbol.error(replacement)
    : "";
  const stale = scoped && preview && (origin !== sourceIndex.activeId || preview.length !== index.docs.length ||
    preview.some((d) => !index.docs.some((now) => now.id === d.id && now.source === d.source &&
      now.file?.revision === d.file?.revision)));
  if (scoped && preview) {
    return (
      <RefactorReview
        label={(symbol?.target.name ?? q) + " → " + replacement}
        files={changes.map(c => ({ path: c.path ?? c.name, before: c.source, after: c.after }))}
        apply={chinese ? `应用到 ${changes.length} 份草稿` : `Apply to ${changes.length} drafts`}
        cancel={tr("Back")}
        error={stale ? "Project changed. Review the latest results." : conflict || check}
        onClose={() => setPreview(undefined)}
        onApply={() => {
          dispatch({ type: "replace-drafts", changes });
          close();
        }}
      />
    );
  }
  return (
    <Modal
      className="fq-source-search"
      label="Workspace search"
      onClose={close}
      initialFocus={input}
    >
      <header>
        <strong>{preview ? "Review replacements" : "Workspace search"}</strong>
        {mode === "Semantic" && (
          <button disabled={loading} onClick={sourceIndex.refresh}>
            Reindex
          </button>
        )}
        <CloseButton label="Close search" onClick={close} />
      </header>
      {!preview && (
        <>
          <div className="fq-query">
            <select
              aria-label="Search mode"
              disabled={!!request.rename && scoped}
              value={mode}
              onChange={(e) => {
                if (e.target.value==="Text" && onText) return onText(q);
                setDirect(false);
                setMode(e.target.value as SearchRequest["mode"]);
                setEditing(false);
                setSkip(new Set());
              }}
            >
              {["Text", "Semantic", "Definitions", "References"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <input
              ref={request.rename ? undefined : input}
              readOnly={!!request.rename && scoped}
              aria-label="Search workspace"
              placeholder={
                mode === "Semantic"
                  ? "Describe a task, e.g. 创建纠缠态"
                  : "Search project and open drafts"
              }
              value={request.rename && symbol ? symbol.target.name : q}
              onChange={(e) => {
                setDirect(false);
                setQ(e.target.value);
                setSkip(new Set());
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                if (!semantic.length && !groups.length) return;
                // Closing search restores focus to the launcher before keyup.
                e.preventDefault();
                if (semantic.length) {
                  const b = semantic[0].block;
                  jump(b.doc, b.start, 0);
                } else {
                  jump(groups[0].doc, groups[0].offsets[0], lengthAt(groups[0].doc, groups[0].offsets[0]));
                }
              }}
            />
            {mode === "Text" && (
              <button
                aria-pressed={exact}
                onClick={() => {
                  setExact(!exact);
                  setSkip(new Set());
                }}
              >
                Aa
              </button>
            )}
            {mode !== "Semantic" && (
              <button
                aria-pressed={editing}
                onClick={() => setEditing(!editing)}
              >
                Replace
              </button>
            )}
          </div>
          {editing && (
            <div className="fq-query">
              <input
                ref={request.rename ? input : undefined}
                aria-label="Replace with"
                placeholder="Replace with…"
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
              />
              <button
                disabled={
                  loading ||
                  !!conflict ||
                  !count ||
                  skip.size === groups.length ||
                  (mode !== "Text" && !/^[a-zA-Z_]\w*$/.test(replacement))
                }
                onClick={() => setPreview(docs)}
              >
                Preview replacements
              </button>
            </div>
          )}
        </>
      )}
      {conflict && <div role="alert">{conflict}</div>}
      <small role="status">
        {loading
          ? "Searching…"
          : mode === "Semantic"
            ? semantic.length +
              " results · " +
              index.blocks +
              " indexed sections"
            : count + " matches in " + groups.length + " files"}{" "}
        · {docs.length} sources
        {incomplete ? " · Partial results — some files unavailable" : ""}
      </small>
      <section className="fq-results">
        {mode === "Semantic" && (
          <>
            {!loading && !!q.trim() && !semantic.length && (
              <p role="status">No matching code</p>
            )}
            {semantic.map(({ block: b, direct }) => (
              <article key={b.doc.id + ":" + b.start}>
                <button
                  className="fq-semantic-hit"
                  onClick={() => jump(b.doc, b.start, 0)}
                >
                  <strong>
                    {b.doc.name} · L{b.line}–{b.endLine}
                    {b.label ? " · " + b.label : ""}
                    {direct ? "" : " · Related"}
                  </strong>
                  <code>
                    {b.text.split("\n").slice(0, 4).join("\n").slice(0, 320)}
                  </code>
                </button>
              </article>
            ))}
          </>
        )}
        {preview
          ? changes.map((c) => (
              <article key={c.id}>
                <strong>{c.name}</strong>
                <CodeDiff
                  before={c.source}
                  after={c.after}
                  language={c.python ? "python" : "qasm"}
                />
              </article>
            ))
          : groups.map(({ doc, offsets }) => {
              if (remaining <= 0) return null;
              const shown = offsets.slice(0, remaining);
              remaining -= shown.length;
              let pos = 0,
                line = 1;
              return (
                <article key={doc.id}>
                  <strong>
                    {editing && !symbol && (
                      <input
                        type="checkbox"
                        aria-label={"Include " + doc.name}
                        checked={!skip.has(doc.id)}
                        onChange={() => {
                          const n = new Set(skip);
                          if (!n.delete(doc.id)) n.add(doc.id);
                          setSkip(n);
                        }}
                      />
                    )}
                    {doc.name} · {offsets.length}
                  </strong>
                  {shown.map((start) => {
                    const end = start + lengthAt(doc, start);
                    line += doc.source.slice(pos, start).split("\n").length - 1;
                    pos = start;
                    const stop = doc.source.indexOf("\n", end);
                    return (
                      <button
                        key={start}
                        onClick={() => jump(doc, start, lengthAt(doc, start))}
                      >
                        <small>{line}</small>
                        <code>
                          {doc.source.slice(
                            Math.max(
                              start - 60,
                              doc.source.lastIndexOf("\n", start - 1) + 1,
                            ),
                            start,
                          )}
                          <mark>{doc.source.slice(start, end)}</mark>
                          {doc.source.slice(
                            end,
                            stop < 0 ? end + 120 : Math.min(end + 120, stop),
                          )}
                        </code>
                      </button>
                    );
                  })}
                </article>
              );
            })}
        {!preview && count > limit && (
          <button onClick={() => setLimit(limit + 150)}>Show more</button>
        )}
      </section>
      {preview && (
        <footer>
          <span>
            {(stale && "Project changed. Review the latest results.") || check ||
              (!changes.length ? "No changes." : null) ||
              "Drafts only · Review all changes before saving."}
          </span>
          <button
            onClick={() => {
              setPreview(undefined);
            }}
          >
            {tr("Back")}
          </button>
          <button
            className="primary"
            disabled={!changes.length || !!check || !!conflict || !!stale}
            onClick={() => {
              dispatch({ type: "replace-drafts", changes });
              close();
            }}
          >
            Apply to {changes.length} drafts
          </button>
        </footer>
      )}
    </Modal>
  );
}
