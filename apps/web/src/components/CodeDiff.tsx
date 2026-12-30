import { Fragment, useMemo, useState } from "react";
import { gitDiffPage, lineDiff, reviewBlocks } from "../state/code-diff";
import { codeTokens, codeTokenLines } from "../state/code-tokens";
import { useLocale } from "./Locale";
import type { SourceLanguage } from "../contracts/quantum-workspace";
export function CodeDiff({
  before,
  after,
  language,
  selection,
  paged = false,
  beforeLabel = "Before",
  afterLabel = "Incoming",
}: {
  before: string;
  after: string;
  language: SourceLanguage | "plain";
  paged?: boolean;
  selection?: {
    ranges: [number, number, number, number][];
    lines: number[];
    disabled: boolean;
    label: (line: number) => string;
    toggle: (line: number) => void;
  };
  beforeLabel?: string;
  afterLabel?: string;
}) {
  const [all, setAll] = useState(false);
  const [limit, setLimit] = useState(1000);
  const ranges = selection?.ranges;
  const { chinese: cn } = useLocale();
  const [page, setPage] = useState(0);
  const batch = useMemo(() => {
    if (!paged) return;
    const split = (text: string) =>
      !text ? [] : text.replace(/\n$/, "").split("\n");
    const old = split(before),
      next = split(after);
    return { old, next };
  }, [paged, before, after]);
  const chunk = useMemo(
    () =>
      batch &&
      gitDiffPage(
        batch.old,
        batch.next,
        ranges ??
          (before === after
            ? []
            : [[0, batch.old.length, 0, batch.next.length]]),
        all,
        page,
      ),
    [batch, ranges, before, after, all, page],
  );
  const rows = useMemo(() => {
    if (chunk) return chunk.rows;
    if (!ranges) return lineDiff(before, after);
    // Git counts a trailing LF as part of the preceding line.
    const { rows } = reviewBlocks(before, after, ranges);
    if ((!before || before.endsWith("\n")) && rows.at(-1)?.kind === "equal")
      rows.pop();
    return rows;
  }, [before, after, ranges, chunk]);
  const highlighted = useMemo(
    () =>
      paged
        ? undefined
        : {
            before: codeTokenLines(codeTokens(before, language)),
            after: codeTokenLines(codeTokens(after, language)),
          },
    [before, after, language, paged],
  );
  const visible = new Set<number>();
  rows.forEach((row, index) => {
    if (chunk || row.kind !== "equal")
      for (
        let i = Math.max(0, index - 3);
        i <= Math.min(rows.length - 1, index + 3);
        i++
      )
        visible.add(i);
  });
  const canFold = !!chunk || visible.size < rows.length;
  if (all && !chunk) rows.forEach((_, index) => visible.add(index));
  const added =
      chunk?.added ?? rows.filter((row) => row.kind === "added").length,
    removed =
      chunk?.removed ?? rows.filter((row) => row.kind === "removed").length;
  let skipped = 0,
    rendered = 0;
  const totalVisible = visible.size;
  return (
    <section
      className="fq-code-diff"
      aria-label={selection || paged ? "Git diff" : "Agent code diff"}
    >
      <div className="fq-diff-heading">
        <span>
          {beforeLabel} → {afterLabel}
        </span>
        <span className="added">+{added}</span>
        <span className="removed">−{removed}</span>
        {chunk && chunk.pages > 1 && (
          <span className="fq-diff-pager">
            <button
              aria-label={cn ? "上一页" : "Previous diff page"}
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              ‹
            </button>
            {page + 1} / {chunk.pages}
            <button
              aria-label={cn ? "下一页" : "Next diff page"}
              disabled={page + 1 >= chunk.pages}
              onClick={() => setPage(page + 1)}
            >
              ›
            </button>
          </span>
        )}
        {canFold && (added > 0 || removed > 0) && (
          <button
            onClick={() => {
              setPage(0);
              setAll(!all);
            }}
          >
            {all ? (cn ? "仅看更改" : "Changes only") : (cn ? "显示未改动行" : "Show unchanged lines")}
          </button>
        )}
      </div>
      {!added && !removed ? (
        <p>No code differences.</p>
      ) : (
        <div
          key={page}
          className="fq-diff-lines"
          role="region"
          aria-label="Changed code lines"
          tabIndex={0}
        >
          {rows.map((row, index) => {
            if (!visible.has(index)) {
              skipped++;
              if (index < rows.length - 1 && !visible.has(index + 1))
                return null;
              const count = skipped;
              skipped = 0;
              return (
                <div key={index} className="fq-diff-fold">
                  ⋯ {count} unchanged lines
                </div>
              );
            }
            if (++rendered > limit) return null;
            const line =
              row.kind === "removed"
                ? -row.oldLine!
                : row.kind === "added"
                  ? row.newLine!
                  : 0;
            return (
              <Fragment key={index}>
                {!!chunk?.rows[index].gap && (
                  <div className="fq-diff-fold">
                    ⋯ {chunk.rows[index].gap}{" "}
                    {cn ? "行未更改" : "unchanged lines"}
                  </div>
                )}
                <div className={"fq-diff-row " + row.kind}>
                  {selection && (
                    <span className="fq-line-choice">
                      {line !== 0 && (
                        <input
                          type="checkbox"
                          disabled={selection.disabled}
                          aria-label={selection.label(line)}
                          checked={selection.lines.includes(line)}
                          onChange={() => selection.toggle(line)}
                        />
                      )}
                    </span>
                  )}
                  <span className="fq-diff-number">{row.oldLine ?? ""}</span>
                  <span className="fq-diff-number">{row.newLine ?? ""}</span>
                  <span className="fq-diff-sign">
                    {row.kind === "added"
                      ? "+"
                      : row.kind === "removed"
                        ? "−"
                        : " "}
                  </span>
                  <code>
                    {!highlighted
                      ? row.text
                      : (row.kind === "removed"
                          ? highlighted.before[row.oldLine! - 1]
                          : highlighted.after[row.newLine! - 1]
                        ).map((token, i) => (
                          <span key={i} className={"fq-token-" + token.kind}>
                            {token.text}
                          </span>
                        ))}
                    {selection &&
                      line !== 0 &&
                      (highlighted
                        ? (line < 0 ? highlighted.before : highlighted.after)
                            .length === Math.abs(line)
                        : Math.abs(line) ===
                            (line < 0 ? batch!.old : batch!.next).length &&
                          !(line < 0 ? before : after).endsWith("\n")) && (
                        <span
                          className="fq-no-lf"
                          title="No newline at end of file"
                        >
                          {" "}
                          ∅
                        </span>
                      )}
                  </code>
                </div>
              </Fragment>
            );
          })}
          {chunk && !!chunk.trailing && page + 1 === chunk.pages && (
            <div className="fq-diff-fold">
              ⋯ {chunk.trailing} {cn ? "行未更改" : "unchanged lines"}
            </div>
          )}
          {totalVisible > limit && (
            <button
              className="fq-diff-more"
              onClick={() => setLimit(limit + 1000)}
            >
              Show next {Math.min(1000, totalVisible - limit)} diff lines
            </button>
          )}
        </div>
      )}
    </section>
  );
}
