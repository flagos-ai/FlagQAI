import { useLocale } from "./Locale";
import type { reviewBlocks } from "../state/code-diff";
type Choices = Record<number, boolean>;
export function ChangeBlocks({
  diff,
  choices,
  setChoices,
  offset = 0,
  inline = false,
  readOnly = false,
}: {
  diff: ReturnType<typeof reviewBlocks>;
  choices: Choices;
  setChoices: (next: Choices) => void;
  offset?: number;
  inline?: boolean;
  readOnly?: boolean;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const equal = (start: number, end: number) =>
    start < end ? (
      <div className="dr-code fq-unchanged">
        {diff.rows.slice(start, end).map((r, k) => (
          <div key={k} className="fq-diff-row equal">
            <span className="fq-diff-number">{r.oldLine! + offset}</span>
            <span className="fq-diff-number">{r.newLine! + offset}</span>
            <span />
            <code>{r.text || " "}</code>
          </div>
        ))}
      </div>
    ) : null;
  return diff.blocks.map((b, i) => {
    const context = diff.rows
      .slice(Math.max(0, b.start - 2), b.start)
      .filter((r) => r.kind === "equal");
    return (
      <div key={i}>
        {inline && equal(diff.blocks[i - 1]?.end ?? 0, b.start)}
        <section className="dr-block" data-choice={choices[i]} data-block={i}
          role={inline ? "group" : undefined} tabIndex={inline ? -1 : undefined} aria-label={inline ? tr("Line") + " " + (b.line + offset) : undefined}>
          <header>
            <strong>{tr("Line")} {b.line + offset}</strong>
            {readOnly ? (
              <span>{choices[i] ? (cn ? "已接受" : "Accepted") : (cn ? "已拒绝" : "Rejected")}</span>
            ) : (
              <>
                {choices[i] !== undefined && (
                  <button
                    aria-label={"Undo decision at line " + (b.line + offset)}
                    onClick={event => {
                      if (inline) event.currentTarget.closest<HTMLElement>(".dr-block")?.focus({preventScroll:true});
                      const next = { ...choices };
                      delete next[i];
                      setChoices(next);
                    }}
                  >
                    {tr("Undo")}
                  </button>
                )}
                <button
                  className="reject-block"
                  aria-pressed={choices[i] === false}
                  onClick={() => setChoices({ ...choices, [i]: false })}
                >
                  {cn ? "拒绝" : "Reject"}
                </button>
                <button
                  aria-pressed={choices[i] === true}
                  onClick={() => setChoices({ ...choices, [i]: true })}
                >
                  {tr("Accept")}
                </button>
              </>
            )}
          </header>
          <div className="dr-code">
            {(inline ? b.rows : [...context, ...b.rows]).map((r, j) => (
              <div className={"fq-diff-row " + r.kind} key={j}>
                <span className="fq-diff-number">
                  {r.oldLine === null ? "" : r.oldLine + offset}
                </span>
                <span className="fq-diff-number">
                  {r.newLine === null ? "" : r.newLine + offset}
                </span>
                <span className="fq-diff-sign">
                  {r.kind === "removed" ? "−" : r.kind === "added" ? "+" : ""}
                </span>
                <code>{r.text || " "}</code>
              </div>
            ))}
          </div>
        </section>
        {inline &&
          i === diff.blocks.length - 1 &&
          equal(b.end, diff.rows.length)}
      </div>
    );
  });
}
