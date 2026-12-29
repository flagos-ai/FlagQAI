import { DocumentContext } from "../hooks/useDocuments";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "./Locale";
import { CloseButton } from "./CloseButton";
import { CodeDiff } from "./CodeDiff";
import { useTextSearch } from "../hooks/useTextSearch";
import type { WorkspaceSearch } from "./WorkspaceSearch";
import { substitute, type Group, type Options } from "../state/text-search";
import { editFiles } from "../state/edit-batch";
import { replaceDrafts } from "../state/search-replace";
import { rollbackBlock } from "../state/checkpoints";
import { projectsAPI } from "../api/projects";

export function TextSearch({
  state,
  request,
  sourceIndex,
  dispatch,
  jump,
  close,
}: React.ComponentProps<typeof WorkspaceSearch>) {
  const { chinese: cn } = useLocale();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const [options, update] = useState<Options>({
    query: request.query,
    word: false,
    exact: false,
    regex: false,
    include: "",
    exclude: "",
  });
  const [editing, edit] = useState(false),
    [value, replace] = useState(""),
    [filters, showFilters] = useState(false);
  const [limit, show] = useState(150);
  const [preview, review] = useState<ReturnType<typeof substitute>[]>();
  const [error, warn] = useState(""),
    [checking, check] = useState(false);
  const docs = useContext(DocumentContext)!;
  const [applied, remember] = useState<{
    previous: number;
    models: boolean;
    text: NonNullable<typeof preview>;
  }>();
  const latest = useRef({ state, docs });
  latest.current = { state, docs };
  const field = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const { result, stopped, cancel, refresh } = useTextSearch(
    options,
    sourceIndex,
    state.project,
    cn,
  );
  const { groups, done, limited, missing } = result;
  const count = groups.reduce((sum, g) => sum + g.hits.length, 0);
  const label = t("Search workspace", "搜索工作区");
  const back = () => {
    pending.current?.abort();
    check(false);
    review(undefined);
    warn("");
  };
  useEffect(() => {
    back();
    if (stopped) refresh();
    if (request.query) update((o) => ({ ...o, query: request.query }));
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.select();
    });
    return () => pending.current?.abort();
  }, [request]);
  const change = (patch: Partial<Options>) => {
    if (stopped) refresh();
    update({ ...options, ...patch });
    show(150);
    warn("");
  };
  function prepare(chosen: Group[]) {
    try {
      const edits = chosen
        .map((g) => substitute(g, value, options.regex))
        .filter((c) => c.after !== c.source);
      if (!edits.length) return warn(t("No changes", "无变更"));
      if (edits.filter((c) => c.projectId).length > 32)
        return warn(
          t(
            "Over 32 project files. Narrow the file filters.",
            "超过 32 个项目文件，请缩小筛选范围",
          ),
        );
      warn("");
      review(edits);
    } catch (e) {
      const path = (e as Error).message;
      const max = chosen.find((g) => (g.doc.path ?? g.doc.name) === path)?.doc
        .document
        ? "2 MiB"
        : "32 KiB";
      warn(path + t(" exceeds ", " 超过 ") + max);
    }
  }
  useEffect(() => {
    if (checking && (!done || !preview)) {
      pending.current?.abort();
      check(false);
    }
  }, [checking, done, preview]);
  const block = useMemo(() => {
    if (!preview) return;
    if (
      !done ||
      preview.some(
        (c) =>
          !groups.some(
            (g) =>
              g.doc.id === c.id &&
              g.doc.source === c.source &&
              g.doc.file?.revision === c.file?.revision,
          ),
      )
    )
      return t("Sources changed. Search again.", "源文件已变化，请重新搜索");
    if (!docs.canReplace(preview.filter((c) => c.document)))
      return t(
        "Review document conflicts or close tabs first.",
        "请先处理文档冲突或关闭部分标签页。",
      );
    const models = preview.filter((c) => !c.document);
    return models.length
      ? replaceDrafts(state, models).error?.message
      : undefined;
  }, [preview, done, groups, state, cn, docs]);
  async function apply() {
    if (!preview || block || checking) return;
    const controller = new AbortController();
    pending.current = controller;
    check(true);
    try {
      const drafts = editFiles(state);
      const files = preview.flatMap((c) => {
        const path = c.file?.path ?? c.path;
        const revision =
          c.file?.revision ?? drafts.find((d) => d.id === c.id)?.revision;
        return path && revision && c.projectId === state.project?.id
          ? [{ path, revision }]
          : [];
      });
      if (files.length && state.project) {
        const current = await projectsAPI.searchFiles(
          state.project.id,
          files.map((f) => f.path),
          controller.signal,
        );
        if (
          current.skipped.length ||
          files.some(
            (f, i) =>
              current.files[i]?.revision !== f.revision ||
              current.files[i]?.path !== f.path,
          )
        )
          throw Error(
            t(
              "Files changed on disk. Search again.",
              "磁盘文件已变化，请重新搜索",
            ),
          );
      }
      if (controller.signal.aborted) return;
      const models = preview.filter((c) => !c.document),
        text = preview.filter((c) => c.document);
      const now = latest.current;
      if (
        now.state.project?.id !== state.project?.id ||
        !now.docs.canReplace(text) ||
        (models.length && replaceDrafts(now.state, models).error)
      )
        throw Error(
          t("Sources changed. Search again.", "源文件已变化，请重新搜索"),
        );
      remember({
        previous: now.state.checkpoints?.[0]?.id ?? 0,
        models: !!models.length,
        text: text.map((c) => ({ ...c, source: c.after, after: c.source })),
      });
      now.docs.replaceDocuments(text);
      if (models.length) dispatch({ type: "replace-drafts", changes: models });
      back();
    } catch (e) {
      if (!controller.signal.aborted) {
        warn((e as Error).message);
        check(false);
      }
    }
  }
  const point = state.checkpoints?.[0];
  const undo =
    applied &&
    (!applied.models ||
      (point &&
        point.label === "Replace" &&
        point.id > applied.previous &&
        !rollbackBlock(state, point))) &&
    applied.text.every((c) =>
      docs.tabs.some(
        (tab) =>
          tab.file.id === c.id &&
          tab.source === c.source &&
          !tab.saving &&
          !tab.incoming &&
          tab.file.revision === c.file?.revision,
      ),
    );
  const host = document.querySelector(
    ".fq-app > .fq-sidebar:not(.fq-agent-right)",
  );
  if (!host) return null;
  let left = limit;
  const toggle = (
    key: "word" | "exact" | "regex",
    name: string,
    text: string,
  ) => (
    <button
      type="button"
      title={name}
      aria-label={name}
      aria-pressed={options[key]}
      onClick={() => change({ [key]: !options[key] })}
    >
      {text}
    </button>
  );
  const previewButton = (g: Group, name: string) => (
    <button
      className="fq-replace-one"
      title={name}
      aria-label={name}
      disabled={!done}
      onClick={(e) => {
        e.preventDefault();
        prepare([g]);
      }}
    >
      ↦
    </button>
  );
  return createPortal(
    <section
      className="fq-source-search fq-search-pane"
      aria-label={t("Workspace search", "工作区搜索")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          e.preventDefault();
          if (preview) back();
          else close();
        }
      }}
    >
      <header>
        <strong>
          {preview ? t("Review replacements", "预览替换") : t("Search", "搜索")}
        </strong>
        {!preview &&
          options.query &&
          (done ? (
            <button
              aria-label={t("Refresh search", "刷新搜索")}
              title={t("Refresh search", "刷新搜索")}
              onClick={() => {
                warn("");
                refresh();
              }}
            >
              ↻
            </button>
          ) : (
            <button onClick={cancel}>{t("Cancel", "取消")}</button>
          ))}
        <CloseButton label={t("Close search", "关闭搜索")} onClick={close} />
      </header>
      {!preview && (
        <>
          <div className="fq-search-line">
            <input
              ref={field}
              value={options.query}
              aria-label={label}
              placeholder={t("Search", "搜索")}
              onChange={(e) => change({ query: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  if (stopped) refresh();
                  else if (groups.length) {
                    const g = groups[0],
                      h = g.hits[0];
                    jump(g.doc, h.start, h.end - h.start);
                  }
                }
              }}
            />
            {toggle("exact", t("Match case", "区分大小写"), "Aa")}
            {toggle("word", t("Whole word", "全词匹配"), "ab")}
            {toggle("regex", t("Regular expression", "正则表达式"), ".*")}
          </div>
          <div className="fq-search-line">
            <button
              aria-label={t("Replace", "替换")}
              aria-expanded={editing}
              onClick={() => {
                edit(!editing);
                warn("");
              }}
            >
              {editing ? "⌄ " : "› "}
              <span>{t("Replace", "替换")}</span>
            </button>
            <button
              aria-label={t("File filters", "文件筛选")}
              aria-expanded={filters}
              onClick={() => showFilters(!filters)}
            >
              {filters ? "⌄ " : "› "}
              {t("Files", "文件")}
              {!filters && (options.include || options.exclude) ? " •" : ""}
            </button>
          </div>
          {editing && (
            <input
              aria-label={t("Replace with", "替换为")}
              placeholder={t("Replace with", "替换为")}
              value={value}
              onChange={(e) => {
                warn("");
                replace(e.target.value);
              }}
            />
          )}
          {filters && (
            <>
              <input
                aria-label={t("Files to include", "包含文件")}
                placeholder={t("Include", "包含") + "  *.py, src/**"}
                value={options.include}
                onChange={(e) => change({ include: e.target.value })}
              />
              <input
                aria-label={t("Files to exclude", "排除文件")}
                placeholder={t("Exclude", "排除") + "  **/tests/**"}
                value={options.exclude}
                onChange={(e) => change({ exclude: e.target.value })}
              />
            </>
          )}
          {options.query && (
            <div role="status">
              {stopped
                ? t("Cancelled", "已取消")
                : !done
                  ? t("Searching…", "搜索中…")
                  : result.error
                    ? ""
                    : cn
                      ? count + " 处匹配 · " + groups.length + " 个文件"
                      : count +
                        (count === 1 ? " match · " : " matches · ") +
                        groups.length +
                        (groups.length === 1 ? " file" : " files")}
              {missing > 0 && t(" · skipped ", " · 已跳过 ") + missing}
            </div>
          )}
          {limited && (
            <div role="alert">
              {t(
                "Result limit reached. Narrow the search.",
                "结果过多，请缩小范围",
              )}
            </div>
          )}
          {editing && (
            <button
              disabled={!done || !count || limited}
              onClick={() => prepare(groups)}
            >
              {t("Preview replacements", "预览全部替换")}
            </button>
          )}
          {undo && (
            <button
              onClick={() => {
                docs.replaceDocuments(applied.text);
                if (applied.models && point)
                  dispatch({ type: "restore-checkpoint", id: point.id });
                remember(undefined);
              }}
            >
              {t("Undo replacement", "撤销替换")}
            </button>
          )}
        </>
      )}
      {(block || error || result.error) && (
        <div role="alert">{block || error || result.error}</div>
      )}
      <div key={preview ? "diff" : "hits"} className="fq-results">
        {preview
          ? preview.map((c) => (
              <article key={c.id}>
                <strong>{c.path ?? c.name}</strong>
                <CodeDiff
                  beforeLabel={t("Before", "替换前")}
                  afterLabel={t("After", "替换后")}
                  before={c.source}
                  after={c.after}
                  language={c.document ? "plain" : c.python ? "python" : "qasm"}
                />
              </article>
            ))
          : groups.map((g) => {
              if (left <= 0) return null;
              const { doc, hits } = g,
                path = doc.path ?? doc.name;
              const shown = hits.slice(0, left);
              left -= shown.length;
              return (
                <details open key={doc.id}>
                  <summary>
                    <span title={path}>
                      <bdi>{path}</bdi>
                    </span>
                    <small>{hits.length}</small>
                    {editing &&
                      previewButton(g, t("Replace in ", "替换文件 ") + path)}
                  </summary>
                  {shown.map((h) => {
                    const { start, end, line } = h,
                      src = doc.source,
                      stop = src.indexOf("\n", end);
                    return (
                      <div className="fq-search-line" key={start}>
                        <button
                          className="fq-search-hit"
                          title={path + ":" + line}
                          onClick={() => jump(doc, start, end - start)}
                        >
                          <small>{line}</small>
                          <code>
                            {src.slice(
                              Math.max(
                                0,
                                start - 12,
                                src.lastIndexOf("\n", start - 1) + 1,
                              ),
                              start,
                            )}
                            <mark>
                              {src.slice(start, Math.min(end, start + 100)) ||
                                "│"}
                            </mark>
                            {src.slice(
                              end,
                              stop < 0 ? end + 100 : Math.min(stop, end + 100),
                            )}
                          </code>
                        </button>
                        {editing &&
                          previewButton(
                            { doc, hits: [h] },
                            t("Replace ", "替换 ") +
                              path +
                              ":" +
                              line +
                              ":" +
                              (start - src.lastIndexOf("\n", start - 1)),
                          )}
                      </div>
                    );
                  })}
                </details>
              );
            })}
        {!preview && count > limit && (
          <button onClick={() => show(limit + 150)}>
            {t("Show more", "显示更多")}
          </button>
        )}
      </div>
      {preview && (
        <div className="fq-search-line">
          <button onClick={back}>{t("Back", "返回")}</button>
          <button
            className="primary"
            disabled={!!block || !!error || checking}
            onClick={apply}
          >
            {cn
              ? "应用到 " + preview.length + " 份草稿"
              : "Apply to " + preview.length + " drafts"}
          </button>
        </div>
      )}
    </section>,
    host,
  );
}
