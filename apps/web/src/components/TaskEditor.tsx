import { createPortal } from "react-dom";
import { useLocale } from "./Locale";
import { useEffect, useRef, useState } from "react";
import type { ProjectTask } from "../api/projects";
import { stringAt } from "../state/agent-code-preview";
import { reviewBlocks, selectedSource } from "../state/code-diff";
import { ChangeBlocks } from "./ChangeBlocks";
import { CodeDiff } from "./CodeDiff";
import { CloseButton } from "./CloseButton";

export type InlineTaskReview = {
  path: string;
  host: HTMLDivElement | null;
  close: () => void;
};
type Picks = Record<number, boolean>;
type Action = (action: string, extra?: object) => Promise<void>;

// A partial response is display-only. The final, validated proposal replaces it.
function streamedFiles(raw = "") {
  const files = new Map<string, string>();
  const match = /^\s*(?:```(?:json)?\s*)?\{\s*"files"\s*:\s*\{\s*/i.exec(raw);
  if (!match) return files;
  let i = match[0].length;
  function skip() {
    while (i < raw.length && /\s/.test(raw[i])) i++;
  }
  while (i < raw.length && files.size < 16) {
    const key = stringAt(raw, i);
    if (!key?.complete || !key.value.endsWith(".py") || key.value.length > 240)
      break;
    i = key.end;
    skip();
    if (raw[i++] !== ":") break;
    skip();
    const value = stringAt(raw, i);
    if (!value) break;
    files.set(key.value, value.value);
    i = value.end;
    skip();
    if (raw[i++] !== ",") break;
    skip();
  }
  return files;
}
function Timeline({ task }: { task: ProjectTask }) {
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [task.events.length]);
  return (
    <div
      className="te-timeline"
      ref={log}
      role="log"
      aria-label="Task timeline"
    >
      {task.events.map((event, i) => {
        const [title, ...output] = event.split("\n");
        const stamp = task.stamps?.[i];
        return (
          <div key={i} className="te-event">
            <time>
              {stamp
                ? new Date(stamp * 1000).toLocaleTimeString([], {
                    hour12: false,
                  })
                : i + 1}
            </time>
            <div>
              {title}
              {output.length > 0 && <pre>{output.join("\n")}</pre>}
            </div>
          </div>
        );
      })}
      {task.error && <p role="alert">{task.error}</p>}
    </div>
  );
}
export function TaskEditor({
  task,
  busy,
  applying,
  inlineReview,
  blocked,
  error,
  call,
  hidden,
  minimize,
  close,
  create,
}: {
  task: ProjectTask;
  busy: boolean;
  applying: boolean;
  inlineReview?: InlineTaskReview;
  blocked: boolean;
  error: string;
  call: Action;
  hidden: boolean;
  minimize: (hide: boolean) => void;
  close: () => void;
  create: () => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const storageKey = "fq-task-decisions:" + task.id;
  const [saved] = useState(() => {
    if (task.status === "review")
      try {
        const value = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
        if (
          value &&
          Array.isArray(value.excluded) &&
          value.choices &&
          typeof value.choices === "object"
        )
          return value;
      } catch {
        /* Session storage can be disabled. */
      }
    return {};
  });
  const [pinned, pin] = useState<string>(saved.path ?? "");
  const [choices, setChoices] = useState<Record<string, Picks>>(
    saved.choices ?? {},
  );
  const [excluded, setExcluded] = useState<string[]>(saved.excluded ?? []);
  useEffect(() => {
    try {
      if (task.status === "review")
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({ choices, excluded, path: pinned }),
        );
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* Decisions remain in memory. */
    }
  }, [storageKey, task.status, choices, excluded, pinned]);
  const [timeline, showTimeline] = useState(false);
  const running = task.status === "running" || !!task.checking,
    review = task.status === "review" && !task.checking;
  const stream = streamedFiles(task.stream);
  const paths = [
    ...new Set([...task.changes.map((c) => c.path), ...stream.keys()]),
  ];
  const focused = inlineReview?.path;
  useEffect(() => {
    if (focused) pin(focused);
  }, [focused]);
  const path =
    (hidden && focused) ||
    (paths.includes(pinned) ? pinned : ([...stream.keys()].at(-1) ?? paths[0]));
  const file = task.changes.find((c) => c.path === path);
  const blocks: Record<string, number[]> = {};
  const selected: string[] = [];
  let pending = 0;
  for (const c of task.changes) {
    if (excluded.includes(c.path)) continue;
    const picked = choices[c.path] ?? {};
    const count = c.ranges?.length ?? 0;
    if (count && Object.keys(picked).length) {
      pending += count - Object.keys(picked).length;
      const kept = Object.keys(picked)
        .map(Number)
        .filter((i) => picked[i]);
      if (!kept.length) continue;
      if (kept.length < count) blocks[c.path] = kept;
    }
    selected.push(c.path);
  }
  const [previewPath, setPreviewPath] = useState("");
  const diff =
    review && file?.ranges
      ? reviewBlocks(file.before ?? "", file.after, file.ranges)
      : undefined;
  const picks = choices[path] ?? {};
  const canPreview =
    diff &&
    selected.includes(path) &&
    (!Object.keys(picks).length ||
      diff.blocks.every((_, i) => typeof picks[i] === "boolean"));
  const showing = canPreview && previewPath === path;
  const live =
    showing && diff
      ? Object.keys(picks).length
        ? selectedSource(diff, picks)
        : file!.after
      : stream.get(path);
  const preview = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!showing && !pinned && preview.current)
      preview.current.scrollTop = preview.current.scrollHeight;
  }, [path, live, pinned, showing]);
  const partial =
    selected.length !== paths.length || Object.keys(blocks).length > 0;
  const latest = stream.size
    ? "Writing " + [...stream.keys()].at(-1)
    : task.events.at(-1)?.split("\n")[0];
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!hidden)
      nav.current
        ?.querySelector("[data-active=true]")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [path, hidden]);
  const blocksView = diff && (
    <fieldset disabled={busy || excluded.includes(path)}>
      <ChangeBlocks
        inline
        diff={diff}
        choices={choices[path] ?? {}}
        setChoices={(next) => setChoices({ ...choices, [path]: next })}
      />
    </fieldset>
  );
  if (hidden && inlineReview?.host && blocksView)
    return createPortal(
      <section
        className="fq-task-editor fq-inline-task"
        aria-label={cn ? "审阅 Agent 更改" : "Agent changes"}
      >
        <div className="te-file-meta">
          <strong>{path}</strong>
          <button onClick={() => minimize(false)}>
            {cn ? "审阅全部" : "Review all"} ({paths.length})
          </button>
          <CloseButton
            label={cn ? "关闭内联审阅" : "Close inline review"}
            onClick={inlineReview.close}
          />
        </div>
        <div className="te-source" key={path}>
          {blocksView}
        </div>
      </section>,
      inlineReview.host,
    );
  if (hidden)
    return (
      <button className="te-resume" onClick={() => minimize(false)}>
        Agent task · {task.status} ·{" "}
        {running ? latest : paths.length + " files"} ↗
      </button>
    );
  return (
    <section role="dialog" aria-label="Project task" className="fq-task-editor">
      <header>
        <strong>{task.backend === "dsh" ? "DSH" : "Codex"}</strong>
        <span className="te-state">{task.status}</span>
        <span title={task.goal} className="te-goal">
          {task.goal}
        </span>
        <button
          aria-label="Refresh task"
          disabled={busy}
          onClick={() => void call("status")}
        >
          {tr("Refresh")}
        </button>
        <button aria-label="Minimize task" onClick={() => minimize(true)}>
          −
        </button>
        <CloseButton
          label="Close project task"
          onClick={running ? () => minimize(true) : close}
        />
      </header>
      {error && <p role="alert">{error}</p>}
      {!!task.checks?.length && (
        <div className="te-checks" aria-label="Verification results">
          <strong>
            {task.tests ? "Project tests" : task.entry || "Syntax"}
          </strong>
          {task.checks.map((c) => (
            <span
              key={c.attempt}
              data-passed={c.passed}
              title={c.diagnostic || c.files.join(", ")}
            >
              {c.attempt ? "Repair " + c.attempt : "Proposal"}{" "}
              {c.passed ? "✓" : "✗"}
            </span>
          ))}
        </div>
      )}
      {paths.length > 0 && (
        <>
          <nav ref={nav} aria-label="Task files">
            {paths.map((p) => (
              <div key={p} className="te-tab" data-active={p === path}>
                {review && (
                  <input
                    type="checkbox"
                    aria-label={"Accept " + p}
                    checked={
                      !excluded.includes(p) &&
                      (!Object.keys(choices[p] ?? {}).length ||
                        Object.values(choices[p]).some(Boolean))
                    }
                    disabled={busy}
                    onChange={() => {
                      setExcluded(
                        !selected.includes(p)
                          ? excluded.filter((f) => f !== p)
                          : [...excluded, p],
                      );
                      setChoices({ ...choices, [p]: {} });
                    }}
                  />
                )}
                <button
                  aria-pressed={p === path}
                  title={p}
                  onClick={() => {
                    setPreviewPath("");
                    pin(p);
                  }}
                >
                  {p}
                </button>
              </div>
            ))}
          </nav>
          <div className="te-file-meta">
            <strong>{path}</strong>
            {stream.has(path)
              ? "Streaming · Preview only"
              : file?.before === null
                ? "New file"
                : null}
            {running && pinned && (
              <button onClick={() => pin("")}>Follow Agent</button>
            )}
            {review && file?.ranges && (
              <span>
                {excluded.includes(path)
                  ? "Skipped"
                  : Object.keys(choices[path] ?? {}).length +
                    " / " +
                    file.ranges.length +
                    " reviewed"}
              </span>
            )}
            {diff && (
              <button
                disabled={!canPreview}
                aria-pressed={!!showing}
                onClick={() => setPreviewPath(showing ? "" : path)}
              >
                {showing
                  ? cn
                    ? "查看差异"
                    : "Show diff"
                  : cn
                    ? "预览所选"
                    : "Preview selected"}
              </button>
            )}
            {task.accepted && (
              <span>
                {task.accepted.includes(path) ? task.status : "Skipped"}
              </span>
            )}
          </div>
          <div className="te-source" key={path}>
            {live !== undefined ? (
              <pre ref={preview} className="te-live">
                {live.split("\n").map((line, i) => (
                  <div key={i}>
                    <span>{i + 1}</span>
                    {line}
                  </div>
                ))}
              </pre>
            ) : diff ? (
              blocksView
            ) : (
              file && (
                <CodeDiff
                  language="python"
                  before={file.before ?? ""}
                  after={file.after}
                  afterLabel={running ? "Checking" : "Task"}
                />
              )
            )}
          </div>
        </>
      )}
      <div className="te-progress">
        <button
          aria-expanded={!paths.length || timeline || running}
          disabled={!paths.length || running}
          onClick={() => showTimeline(!timeline)}
        >
          Timeline {task.events.length}{" "}
          {paths.length && !running ? (timeline ? "⌄" : "›") : ""}
        </button>
        <span>{task.error || latest}</span>
      </div>
      {(!paths.length || timeline || running) && <Timeline task={task} />}
      <footer>
        {running ? (
          <>
            <span>Preview only · No files saved</span>
            <button disabled={busy} onClick={() => void call("cancel")}>
              Stop task
            </button>
          </>
        ) : review ? (
          <>
            {partial && applying ? (
              <button onClick={() => void call("cancel")}>
                {cn ? "停止检查" : "Stop checks"}
              </button>
            ) : (
              <button disabled={busy} onClick={() => void call("discard")}>
                Reject all
              </button>
            )}
            <span>
              {blocked
                ? "Save drafts and resolve incoming changes first."
                : pending
                  ? pending + " changes still need a decision."
                  : applying && partial
                    ? cn
                      ? "正在检查…"
                      : "Checking selection…"
                    : ""}
            </span>
            <button
              className="primary"
              title={
                partial
                  ? task.tests
                    ? "Re-run project tests before saving"
                    : task.entry
                      ? "Re-run " + task.entry + " before saving"
                      : "Recheck Python syntax before saving"
                  : "Save checked files"
              }
              disabled={busy || blocked || !!pending || !selected.length}
              onClick={() => void call("apply", { paths: selected, blocks })}
            >
              Apply selected ({selected.length})
            </button>
          </>
        ) : (
          <>
            {task.status === "applied" && (
              <button
                disabled={busy || blocked}
                onClick={() => void call("undo")}
              >
                Undo task
              </button>
            )}
            <span>
              {blocked
                ? "Resolve project drafts first."
                : task.partial
                  ? task.verified_selection
                    ? task.tests
                      ? "Tests passed"
                      : task.entry
                        ? task.entry + " passed"
                        : "Syntax passed · No code executed"
                    : "Selection not verified."
                  : ""}
            </span>
            {task.resumable && (
              <button
                className="primary"
                disabled={busy || blocked}
                onClick={() => void call("resume")}
              >
                {cn ? "继续任务" : "Resume task"}
              </button>
            )}
            <button
              disabled={busy}
              className={task.resumable ? undefined : "primary"}
              onClick={create}
            >
              New task
            </button>
          </>
        )}
      </footer>
    </section>
  );
}
