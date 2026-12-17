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
  state,
  request,
  close,
  jump,
  dispatch,
}: {
  sourceIndex: import("../hooks/useProjectIndex").SourceIndex;
  state: WorkspaceState;
  request: SearchRequest;
  close: () => void;
  jump: (d: SearchDoc, start: number, length: number) => void;
  dispatch: (a: WorkspaceAction) => void;
}) {
  const { t: tr } = useLocale();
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
    [docs, q, mode, exact],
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
      jump(groups[0].doc, groups[0].offsets[0], q.length);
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
              after: replaceOffsets(doc.source, offsets, q.length, replacement),
            }))
            .filter((c) => c.after !== c.source),
    [preview, groups, skip, q, replacement],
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
              value={mode}
              onChange={(e) => {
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
              ref={input}
              aria-label="Search workspace"
              placeholder={
                mode === "Semantic"
                  ? "Describe a task, e.g. 创建纠缠态"
                  : "Search project and open drafts"
              }
              value={q}
              onChange={(e) => {
                setDirect(false);
                setQ(e.target.value);
                setSkip(new Set());
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  semantic.length
                ) {
                  const b = semantic[0].block;
                  jump(b.doc, b.start, 0);
                  return;
                }
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  groups.length
                )
                  jump(groups[0].doc, groups[0].offsets[0], q.length);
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
                aria-label="Replace with"
                placeholder="Replace with…"
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
              />
              <button
                disabled={
                  loading ||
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
        {mode !== "Text" && mode !== "Semantic"
          ? " · Matches by name, including other scopes"
          : ""}
      </small>
      <section className="fq-results">
        {mode === "Semantic" && (
          <>
            {!loading && !semantic.length && (
              <p>
                {q.trim()
                  ? "No matching code. Try a symbol or a different description."
                  : "Search by meaning in English or Chinese. Project sources and open drafts stay local."}
              </p>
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
                    {editing && (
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
                    const end = start + q.length;
                    line += doc.source.slice(pos, start).split("\n").length - 1;
                    pos = start;
                    const stop = doc.source.indexOf("\n", end);
                    return (
                      <button
                        key={start}
                        onClick={() => jump(doc, start, q.length)}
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
            {check ||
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
            disabled={!changes.length || !!check}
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
