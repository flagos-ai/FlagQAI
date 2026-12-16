import { useEffect, useState, useRef } from "react";
import { useLocale } from "./Locale";
import { UIIcon } from "./UIIcon";
import { CodeDiff } from "./CodeDiff";
import { AgentMarkdown } from "./AgentMarkdown";
import { harnessClient } from "../api/harness";
import {
  runSSHChat,
  type Backend,
  type Approval,
  type Choice,
  type Message,
} from "../api/ssh-chat";

type Thread = {
  id: string;
  messages: Message[];
  draft: string;
  backend: Backend;
  model?: Choice;
};
type Inputs = Parameters<typeof runSSHChat>[0];
type Props = Pick<
  Inputs,
  "project" | "current" | "dirty" | "updated" | "refresh"
> & {
  scope: string;
  backend: string;
  initialModel?: string;
  settings: () => void;
  settingsOpen: boolean;
  review?: () => void;
  reportBusy: (busy: boolean) => void;
  close: () => void;
};
export function SSHChat(props: Props) {
  const { chinese: cn } = useLocale();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const latest = useRef(props);
  latest.current = props;
  const storage = "fq-ssh-chat-v1:" + props.scope;
  const fresh = (backend: Backend, model?: Choice): Thread => ({
    id: crypto.randomUUID(),
    messages: [],
    draft: "",
    backend,
    model,
  });
  const [threads, setThreads] = useState<Thread[]>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storage) || "null");
      if (
        Array.isArray(saved) &&
        saved.length &&
        saved.every(
          (x) =>
            x &&
            Array.isArray(x.messages) &&
            typeof x.draft === "string" &&
            ["dsh", "codex"].includes(x.backend),
        )
      )
        return saved;
    } catch {}
    return [
      fresh(
        props.backend === "codex" ? "codex" : "dsh",
        props.initialModel ? { model: props.initialModel } : undefined,
      ),
    ];
  });
  const chat = threads[0];
  const change = (patch: Partial<Thread>) =>
    setThreads((list) => [{ ...list[0], ...patch }, ...list.slice(1)]);
  const add = (msg: Message) =>
    setThreads((list) => [
      { ...list[0], messages: [...list[0].messages, msg] },
      ...list.slice(1),
    ]);
  const [history, setHistory] = useState(false);
  const [preview, setPreview] = useState("");
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [models, setModels] = useState<Choice[]>([]);
  const [pending, setPending] = useState<Approval>();
  const decision = useRef<((ok: boolean) => void) | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Persist conversation text locally in this tab, never file snapshots, tool output or pending approvals.
    try {
      sessionStorage.setItem(
        storage,
        JSON.stringify(
          threads.map((c) => ({
            ...c,
            messages: c.messages
              .filter((m) => m.role === "user" || m.role === "assistant")
              .slice(-100),
          })),
        ),
      );
    } catch {}
  }, [threads, storage]);
  useEffect(() => {
    if (props.settingsOpen) return;
    const ctl = new AbortController();
    setModels([]);
    harnessClient
      .listProviders({ backendId: chat.backend, signal: ctl.signal })
      .then((res) => {
        if (!ctl.signal.aborted)
          setModels(
            res.configured.flatMap((p) =>
              p.models.map((model) => ({ provider: p.route, model })),
            ),
          );
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [chat.backend, props.settingsOpen]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat.messages, pending, error, history, preview]);
  function decide(ok: boolean) {
    const resolve = decision.current;
    decision.current = undefined;
    setPending(undefined);
    resolve?.(ok);
    if (!ok && resolve) add({ role: "tool", text: t("Declined", "已拒绝") });
  }
  useEffect(
    () => () => {
      request.current?.abort();
      decision.current?.(false);
    },
    [],
  );
  async function send() {
    const goal = chat.draft.trim();
    if (!goal || request.current) return;
    const ctl = new AbortController();
    request.current = ctl;
    setError("");
    setRunning(true);
    change({ draft: "" });
    add({ role: "user", text: goal });
    try {
      await runSSHChat({
        ...props,
        preview: setPreview,
        history: chat.messages,
        backend: chat.backend,
        model: chat.model,
        goal,
        signal: ctl.signal,
        add,
        dirty: (path) => latest.current.dirty(path),
        updated: (path, text) => latest.current.updated(path, text),
        refresh: (paths) => latest.current.refresh(paths),
        applying: (v) => {
          setApplying(v);
          props.reportBusy(v);
        },
        approve: (approval) =>
          new Promise((resolve) => {
            decision.current = resolve;
            setPending(approval);
          }),
      });
    } catch (e) {
      if (!ctl.signal.aborted)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      request.current = undefined;
      setPreview("");
      setRunning(false);
      setPending(undefined);
    }
  }
  const selected = models.findIndex(
    (m) =>
      chat.model?.model === m.model &&
      (!chat.model.provider || m.provider === chat.model.provider),
  );
  return (
    <section
      className="fq-agent-panel fq-ssh-chat"
      aria-label="FlagQAI SSH Agent"
    >
      <div className="fq-agent-session-controls fq-agent-header">
        <span className="fq-agent-identity">FlagQAI</span>
        <span className="fq-ssh-badge" title={props.project.root}>
          SSH
        </span>
        <button
          title={t("Models and providers", "模型与供应商")}
          aria-label={t("Models and providers", "模型与供应商")}
          onClick={props.settings}
        >
          <UIIcon name="settings" size={15} />
        </button>
        <button
          disabled={running}
          aria-label={t("New chat", "新对话")}
          onClick={() => {
            setThreads(
              [
                fresh(chat.backend, chat.model),
                ...threads.filter((c) => c.messages.length || c.draft),
              ].slice(0, 20),
            );
            setError("");
            setHistory(false);
          }}
        >
          <UIIcon name="plus" size={15} />
          <span className="fq-new-chat-label">{t("New chat", "新对话")}</span>
        </button>
        <button
          disabled={running}
          aria-label={t("Chat history", "历史对话")}
          aria-pressed={history}
          onClick={() => setHistory(!history)}
        >
          <UIIcon name="clock" size={15} />
        </button>
        <button
          disabled={applying}
          aria-label={t("Hide Agent", "收起 Agent")}
          onClick={props.close}
        >
          <UIIcon name="close" size={15} />
        </button>
      </div>
      <div className="fq-ssh-context">
        <UIIcon name="folder" size={14} />
        <span title={props.project.root}>
          {props.current || props.project.root}
        </span>
        {props.review && (
          <button disabled={running} onClick={props.review}>
            {t("File review", "文件审查")}
          </button>
        )}
      </div>
      <div
        ref={log}
        className="fq-agent-body"
        role="log"
        aria-label="SSH conversation"
      >
        {history ? (
          <>
            <h3>{t("Project chats", "项目对话")}</h3>
            {threads.map((c) => (
              <button
                key={c.id}
                className="fq-ssh-thread"
                onClick={() => {
                  setThreads([c, ...threads.filter((o) => o !== c)]);
                  setHistory(false);
                  setError("");
                }}
              >
                {c.messages.find((m) => m.role === "user")?.text.slice(0, 80) ||
                  c.draft ||
                  t("New chat", "新对话")}
              </button>
            ))}
          </>
        ) : (
          <>
            {!chat.messages.length && (
              <div className="fq-agent-welcome">
                <h2>{t("How can I help?", "想在远程项目中做什么？")}</h2>
                <p>
                  {t(
                    "I can find and read project files. Review edits and commands before they run on",
                    "我可以查找并读取项目文件。修改和命令经你确认后在此节点执行",
                  )}{" "}
                  <b>{props.project.name}</b>
                </p>
                <div className="fq-agent-suggestions">
                  {[
                    t("Explain this project", "介绍项目结构"),
                    t("Find the tests and run them", "查找并运行测试"),
                    t("Review the current file", "审查当前文件"),
                  ].map((q) => (
                    <button key={q} onClick={() => change({ draft: q })}>
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {chat.messages.map((m, i) => (
              <div key={i} className={"fq-ssh-line " + m.role}>
                {m.role === "assistant" ? (
                  <AgentMarkdown text={m.text} />
                ) : (
                  m.text
                )}
              </div>
            ))}
            {preview && <div className="fq-ssh-line assistant">{preview}</div>}
            {running && !pending && !preview && (
              <small role="status">
                {applying
                  ? t("Running on SSH…", "远程执行中…")
                  : t("Working…", "处理中…")}
              </small>
            )}
            {pending && (
              <div className="fq-ssh-review">
                <b>
                  {props.project.name} · {props.project.root}
                </b>
                {"changes" in pending ? (
                  pending.changes.map((e) => (
                    <details key={e.path} open>
                      <summary>
                        {e.before ? "" : "＋ "}
                        {e.path}
                      </summary>
                      <CodeDiff
                        before={e.before?.source || ""}
                        after={e.source}
                        language={e.path.endsWith(".qasm") ? "qasm" : "python"}
                      />
                    </details>
                  ))
                ) : (
                  <>
                    <pre>{JSON.stringify(pending.argv, null, 2)}</pre>
                    <p>
                      {props.project.privileged ? "root · " : ""}
                      {t(
                        "Runs outside a sandbox. Output goes to your model for the next step.",
                        "命令在沙箱外执行，输出将发给所选模型继续分析。",
                      )}
                    </p>
                  </>
                )}
                <footer>
                  <button onClick={() => decide(false)}>
                    {t("Reject", "拒绝")}
                  </button>
                  <button className="primary" onClick={() => decide(true)}>
                    {"changes" in pending
                      ? t("Apply changes", "应用修改")
                      : t("Run on node", "在节点运行")}
                  </button>
                </footer>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </div>
      {!history && (
        <div className="fq-agent-composer">
          <small>
            {t(
              "The selected model receives file contents read by Agent and command output.",
              "Agent 读取的文件内容和命令输出会发给所选模型。",
            )}
          </small>
          <div className="fq-agent-input">
            <textarea
              aria-label={t("SSH message", "远程消息")}
              placeholder={t(
                "Ask FlagQAI about your remote project…",
                "询问远程项目或描述要完成的任务…",
              )}
              rows={3}
              maxLength={4000}
              value={chat.draft}
              onChange={(e) => change({ draft: e.target.value })}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div className="fq-agent-composer-actions">
              <select
                aria-label="SSH Agent"
                disabled={running}
                value={chat.backend}
                onChange={(e) =>
                  change({
                    backend: e.target.value as Backend,
                    model: undefined,
                  })
                }
              >
                <option value="dsh">DSH</option>
                <option value="codex">Codex</option>
              </select>
              <select
                aria-label="SSH model"
                disabled={running}
                value={selected < 0 && chat.model ? -2 : selected}
                onChange={(e) =>
                  change({ model: models[Number(e.target.value)] })
                }
              >
                <option value={-1}>{t("Default model", "默认模型")}</option>
                {selected < 0 && chat.model && (
                  <option value={-2} disabled>
                    {chat.model.model}
                  </option>
                )}
                {models.map((m, i) => (
                  <option key={i} value={i}>
                    {m.model}
                    {models.some((o) => o !== m && o.model === m.model)
                      ? " · " + m.provider
                      : ""}
                  </option>
                ))}
              </select>
              {running ? (
                <button
                  className="fq-agent-send"
                  aria-label="Stop"
                  disabled={applying}
                  onClick={() => {
                    request.current?.abort();
                    decide(false);
                  }}
                >
                  <UIIcon name="stop" size={15} />
                </button>
              ) : (
                <button
                  className="fq-agent-send"
                  aria-label="Send message"
                  disabled={!chat.draft.trim()}
                  onClick={() => void send()}
                >
                  <UIIcon name="moveUp" size={16} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
