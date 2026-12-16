import { useLocale } from "./Locale";
import { checkRepair, repairLoop } from "../state/repair-loop";
import { useRef, useState, useMemo, useEffect } from "react";
import { proposeEdits } from "../../../../packages/workspace-service/selection-edit.mts";
import { harnessClient } from "../api/harness";
import type { AgentConversation } from "../hooks/useAgentConversation";
import { reviewBlocks, selectedSource } from "../state/code-diff";
import { ChangeBlocks } from "./ChangeBlocks";
import {
  matchesFiles,
  type EditFile,
  type DraftChange,
} from "../state/edit-batch";
import { CloseButton } from "./CloseButton";

export type EditTarget = {
  source: string;
  start: number;
  end: number;
  language: "python" | "qasm";
  identity: string;
  instruction?: string;
  autoRepair?: boolean;
};
export function InlineEdit({
  agent,
  target,
  stale,
  close,
  apply,
  verify,
  files,
}: {
  agent: AgentConversation;
  target: EditTarget;
  stale: boolean;
  close: () => void;
  files: EditFile[];
  verify?: (file: DraftChange) => Promise<void>;
  apply: (changes: DraftChange[]) => void;
}) {
  const { t: tr, chinese } = useLocale();
  const { source, start, end, language } = target;
  const [phase, setPhase] = useState("");
  const selection = source.slice(start, end);
  const [backend, setBackend] = useState(
    agent.session?.backendId === "codex" ? "codex" : "dsh",
  );
  const [prompt, setPrompt] = useState(target.instruction ?? ""),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const [main] = useState(files[0]);
  const [extra, setExtra] = useState<EditFile[]>([]);
  const [result, setResult] = useState<string[]>();
  const [live, setLive] = useState<{ code: string; index: number }>();
  const [choices, setChoices] = useState<
    Record<number, Record<number, boolean>>
  >({});
  const [picking, setPicking] = useState(false);
  const selected = [main, ...extra];
  stale = stale || !matchesFiles(files, selected);
  const total = extra.reduce((n, f) => n + f.source.length, selection.length);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [live]);
  useEffect(() => {
    input.current?.focus();
  }, []);
  const task = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => task.current?.abort(), []);
  const diff = useMemo(
    () =>
      result?.map((code, i) =>
        reviewBlocks(i ? extra[i - 1].source : selection, code),
      ),
    [result, extra, selection],
  );
  const installed = agent.backends.some(
    (item) => item.id === backend && item.detection.installed,
  );
  const [detecting, setDetecting] = useState(false);
  const valid = selection.trim() && total <= 16000;
  const session =
    agent.session?.backendId === backend ? agent.session : undefined;
  useEffect(() => {
    if (stale && target.autoRepair) task.current?.abort();
  }, [stale, target.autoRepair]);
  const submit = async () => {
    if (!installed || !valid || !agent.cwd || stale || !prompt.trim() || task.current) return;
    const request = new AbortController();
    task.current = request;
    setPending(true);
    setPicking(false);
    setLive(undefined);
    setError("");
    try {
      if (target.autoRepair) {
        const fixed = await repairLoop(
          selection,
          prompt.trim(),
          async (code, goal) => {
            const [result] = await proposeEdits(
              harnessClient,
              {
                backendId: backend,
                sessionId: session?.id,
                cwd: agent.cwd!,
                selection: code,
                language,
                instruction: goal,
                name: main.name,
                others: [],
              },
              request.signal,
            );
            return result;
          },
          request.signal,
          setPhase,
        );
        if (!request.signal.aborted) {
          setPhase("Full fix passed · " + fixed.run.id.slice(0, 8));
          setResult([fixed.code]);
        }
        return;
      }
      const next = await proposeEdits(
        harnessClient,
        {
          backendId: backend,
          sessionId: session?.id,
          cwd: agent.cwd,
          selection,
          language,
          instruction: prompt.trim(),
          name: main.name,
          others: extra.map((f) => ({
            name: f.name,
            language: f.language,
            selection: f.source,
          })),
          onPreview: (code, index) => {
            if (!request.signal.aborted) setLive({ code, index });
          },
        },
        request.signal,
      );
      if (!request.signal.aborted) {
        if (next.every((v, i) => v === (i ? extra[i - 1].source : selection)))
          setError(
            "The selection is already unchanged. Try another instruction.",
          );
        else setResult(next);
      }
    } catch (e) {
      if (!request.signal.aborted)
        setError(
          e instanceof Error ? e.message : "Could not generate a preview.",
        );
    } finally {
      if (request.signal.aborted) setPhase("");
      task.current = null;
      setPending(false);
      setLive(undefined);
    }
  };
  // Only an explicit diagnostic repair with an active supported Agent starts a request.
  useEffect(() => {
    if (
      target.autoRepair ||
      !target.instruction ||
      !session ||
      !agent.backends.some((b) => b.id === backend && b.detection.installed)
    )
      return;
    const timer = setTimeout(() => void submit(), 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (diff && scroll.current) scroll.current.scrollTop = 0;
  }, [diff]);
  const count = diff?.reduce((n, d) => n + d.blocks.length, 0) ?? 0;
  const decided = Object.values(choices).reduce(
    (n, c) => n + Object.keys(c).length,
    0,
  );
  const offset = source.slice(0, start).split("\n").length - 1;
  const [checking, setChecking] = useState(false);
  const [index, setIndex] = useState(0);
  function reveal(next: number) {
    const blocks = scroll.current?.querySelectorAll<HTMLElement>(".dr-block");
    if (!blocks?.length) return;
    const i = (next + blocks.length) % blocks.length;
    setIndex(i);
    blocks[i].scrollIntoView({ block: "center", inline: "nearest" });
  }
  useEffect(() => {
    if (diff) reveal(0);
  }, [diff]);
  const accepted = Object.values(choices)
    .flatMap((c) => Object.values(c))
    .filter(Boolean).length;
  const applyAll = decided < count && accepted === decided;
  const finish = async (run = false, all = false) => {
    if (checking || stale || !diff || (!all && count !== decided)) return;
    const changes = selected.map((file, i) => {
      const next = all ? result![i] : selectedSource(diff[i], choices[i] ?? {});
      return {
        ...file,
        after: i ? next : source.slice(0, start) + next + source.slice(end),
      };
    });
    if (changes.every((f) => f.source === f.after)) return close();
    if (target.autoRepair && changes[0].after !== result?.[0]) {
      const request = new AbortController();
      task.current = request;
      setChecking(true);
      setError("");
      try {
        const checked = await checkRepair(changes[0].after, request.signal);
        if (request.signal.aborted) return;
        if (checked.status !== "completed")
          throw Error(
            "Selected fix failed verification. Your draft is unchanged.",
          );
      } catch (e) {
        if (!request.signal.aborted)
          setError(e instanceof Error ? e.message : "Verification failed.");
        return;
      } finally {
        task.current = null;
        setChecking(false);
      }
    }
    if (!run) return apply(changes);
    if (!verify || changes.length !== 1 || !accepted) return;
    setChecking(true);
    setError("");
    try {
      await verify(changes[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed.");
    } finally {
      setChecking(false);
    }
  };
  return (
    <section
      inert={checking}
      data-mode={
        diff
          ? "review"
          : pending
            ? "pending"
            : picking || extra.length
              ? "files"
              : "prompt"
      }
      className="fq-inline-edit"
      aria-label={tr("Edit with Agent")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.stopPropagation();
          if (picking) setPicking(false);
          else if (!pending && !diff) close();
        }
      }}
    >
      <header>
        <strong>
          {diff
            ? "Review edits"
            : target.instruction
              ? tr("Fix with Agent")
              : tr("Edit with Agent")}
        </strong>
        {diff && count > 1 && (
          <div className="fq-review-nav">
            <button
              aria-label="Previous change"
              onClick={() => reveal(index - 1)}
            >
              ↑
            </button>
            <small>
              {index + 1} / {count}
            </small>
            <button aria-label="Next change" onClick={() => reveal(index + 1)}>
              ↓
            </button>
          </div>
        )}
        <span title={main.name}>
          {main.name} · L{offset + 1} · {total.toLocaleString()} chars
        </span>
        {!target.autoRepair && !pending && !diff && files.length > 1 && (
          <button aria-expanded={picking} onClick={() => setPicking(!picking)}>
            Files ({selected.length})
          </button>
        )}
        <CloseButton label="Close edit" onClick={close} />
      </header>
      {picking && (
        <div className="fq-edit-files">
          {files.slice(1).map((f) => (
            <label key={f.id}>
              <input
                type="checkbox"
                checked={extra.some((e) => e.id === f.id)}
                disabled={
                  !extra.some((e) => e.id === f.id) &&
                  (extra.length >= 3 ||
                    total + f.source.length > 16000 ||
                    f.conflict)
                }
                onChange={(e) =>
                  setExtra(
                    e.target.checked
                      ? [...extra, f]
                      : extra.filter((t) => t.id !== f.id),
                  )
                }
              />
              {f.name}{" "}
              <small>
                {f.conflict
                  ? "Resolve conflict"
                  : f.source.length.toLocaleString() + " chars"}
              </small>
            </label>
          ))}
          <small>
            Up to 4 files · 16,000 characters total. Additional files are
            included in full.
          </small>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!diff && !pending) void submit();
        }}
      >
        <select
          aria-label="Edit backend"
          disabled={pending || !!diff}
          value={backend}
          onChange={(e) => setBackend(e.target.value)}
        >
          {["dsh", "codex"].map((id) => (
            <option
              key={id}
              value={id}
              disabled={
                !agent.backends.some(
                  (b) => b.id === id && b.detection.installed,
                )
              }
            >
              {id === "dsh" ? "DSH" : "Codex"}
            </option>
          ))}
        </select>
        <input
          ref={input}
          aria-label="Edit instructions"
          placeholder="Describe the change…"
          value={prompt}
          maxLength={4000}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={pending || !!diff}
        />
        {!diff &&
          (pending ? (
            <button type="button" onClick={() => task.current?.abort()}>
              {tr("Stop")}
            </button>
          ) : (
            <button
              className="primary"
              disabled={
                !valid ||
                !prompt.trim() ||
                stale ||
                !agent.cwd ||
                !installed
              }
            >
              {target.autoRepair ? "Repair and run" : "Preview"}
            </button>
          ))}
      </form>
      {stale ? (
        <p role="alert">
          The document changed. Reopen the original tabs or start a new edit.
        </p>
      ) : !valid ? (
        <p role="alert">Select 1–16,000 characters of code.</p>
      ) : !agent.cwd ? (
        <p role="alert">Connect the Agent service before editing.</p>
      ) : !installed ? (
        <p role="status" className="fq-edit-availability">
          {chinese
            ? "当前后端不可用，请选择已安装的后端或重新检测。"
            : "This backend is unavailable. Choose an installed backend or check again."}
          <button
            disabled={detecting}
            onClick={async () => {
              setDetecting(true);
              try {
                await agent.refreshBackends();
              } finally {
                setDetecting(false);
              }
            }}
          >
            {detecting ? tr("Checking…") : chinese ? "重新检测" : "Check again"}
          </button>
        </p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : null}
      {target.autoRepair && (
        <small role="status">
          {pending
            ? phase
            : diff
              ? accepted < decided
                ? "Partial fix not verified"
                : phase
              : "Send this file and error to the selected Agent. Up to 3 isolated local runs. Review before applying."}
        </small>
      )}
      <div className="fq-edit-scroll" ref={scroll}>
        {diff ? (
          diff.map((d, i) => (
            <section key={selected[i].id} className="fq-edit-file">
              <h4>
                {selected[i].name} ·{" "}
                {d.blocks.length
                  ? d.blocks.length +
                    (d.blocks.length === 1 ? " change" : " changes")
                  : "Unchanged"}
              </h4>
              <ChangeBlocks
                diff={d}
                choices={choices[i] ?? {}}
                setChoices={(next) => setChoices({ ...choices, [i]: next })}
                offset={i ? 0 : offset}
                inline
              />
            </section>
          ))
        ) : live ? (
          <>
            <h4>{selected[live.index]?.name} · Generating</h4>
            <pre className="fq-generating">{live.code}</pre>
          </>
        ) : (
          <>
            {selected.map((file, i) => (
              <section key={file.id}>
                <h4>{file.name}</h4>
                <pre>{i ? file.source : selection}</pre>
              </section>
            ))}
          </>
        )}
      </div>
      <footer>
        {diff ? (
          <>
            <span>
              {decided}/{count} reviewed
            </span>
            <button
              onClick={() => {
                setChoices({});
                setResult(undefined);
              }}
            >
              Revise
            </button>
            <button
              onClick={() =>
                setChoices(
                  Object.fromEntries(
                    diff.map((d, i) => [
                      i,
                      Object.fromEntries(d.blocks.map((_, j) => [j, true])),
                    ]),
                  ),
                )
              }
            >
              Accept all
            </button>
            <button
              className="primary"
              disabled={stale || (!applyAll && decided !== count)}
              onClick={() => void finish(false, applyAll)}
            >
              {checking && target.autoRepair
                ? "Checking…"
                : applyAll
                  ? "Apply all"
                  : !accepted && decided === count
                    ? "Discard edits"
                    : extra.length
                      ? "Apply to drafts"
                      : "Apply to draft"}
            </button>
            {verify && !target.autoRepair && !extra.length && (
              <button
                disabled={stale || decided !== count || !accepted}
                title="Apply reviewed changes and run this Python draft without saving to disk"
                onClick={() => void finish(true)}
              >
                {checking ? "Checking…" : "Apply and run"}
              </button>
            )}
          </>
        ) : (
          <span>
            {pending
              ? target.autoRepair
                ? "Draft unchanged until applied."
                : "Generating preview…"
              : ((session && agent.view.model) || "Backend default") +
                " · Separate session · Sends listed code and instructions only."}
          </span>
        )}
      </footer>
    </section>
  );
}
