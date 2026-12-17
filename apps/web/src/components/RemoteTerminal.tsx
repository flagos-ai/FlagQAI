import { useContext, useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { recall, remember } from "./useRemoteSync";
import { WorkspaceTheme } from "./WorkspaceTheme";
import { useLocale } from "./Locale";
import { harnessClient } from "../api/harness";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { UIIcon } from "./UIIcon";

import { postTerminal as post } from "../api/remote-terminal";
const moduleURL = "/assets/terminal.mjs";
type Status = "starting" | "connected" | "ended";
type Agent = "dsh" | "codex";
const labels = { dsh: "DSH", codex: "Codex" };
type Choice = { route: string; model: string };
export type DebugTarget = { path: string; version: string; lines: number[] };
type Tab = {
  debug?: DebugTarget;
  name?: string;
  persistent?: boolean;
  localModel?: Choice;
  agent?: Agent;
  id: number;
  status: Status;
};

function loadCSS() {
  const existing = document.querySelector<HTMLLinkElement>("#fq-xterm-css");
  if (existing?.sheet) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const link = existing || document.createElement("link");
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener(
      "error",
      () => {
        link.remove();
        reject(Error("Terminal styles unavailable"));
      },
      { once: true },
    );
    if (!existing) {
      link.rel = "stylesheet";
      link.id = "fq-xterm-css";
      link.href = "/assets/terminal.css";
      document.head.append(link);
    }
  });
}
function colors(dark: boolean) {
  return dark
    ? { background: "#141722", foreground: "#ecedf4", cursor: "#a4afff" }
    : {
        background: "#ffffff",
        foreground: "#182037",
        cursor: "#4355cf",
        selectionBackground: "#cdd7ff",
        green: "#127257",
        yellow: "#865600",
        blue: "#284ade",
        cyan: "#007485",
        magenta: "#862d9f",
      };
}

function Shell({
  debug,
  shown,
  activate,
  persistent,
  localModel,
  agent,
  session,
  active,
  status,
  insert,
}: {
  session: string;
  localModel?: Choice;
  agent?: Agent;
  shown: boolean;
  debug?: DebugTarget;
  activate: () => void;
  persistent?: boolean;
  active: boolean;
  status: (value: Status) => void;
  insert: React.MutableRefObject<((text: string) => void) | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const { theme } = useContext(WorkspaceTheme);
  const { chinese: cn } = useLocale();
  const [error, setError] = useState("");
  const [atPrompt, setAtPrompt] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [progress, setProgress] = useState<{
    elapsed: number;
    stream: boolean;
  }>({ elapsed: 0, stream: false });
  const api = useRef<{ fit: () => void; term: Terminal } | undefined>(
    undefined,
  );
  const latest = useRef({ active, status, theme, cn });
  latest.current = { active, status, theme, cn };
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    let term: Terminal | undefined,
      observer: ResizeObserver | undefined,
      key = "",
      ended = false;
    let queue = Promise.resolve();
    let lastFrame = 0;
    const began = Date.now();
    const progressTimer = window.setInterval(() => {
      setProgress({
        elapsed: Math.floor((Date.now() - began) / 1000),
        stream: !!key,
      });
    }, 1000);
    // The server emits a heartbeat every two seconds even for idle shells.
    // Warn on missing frames without killing a running job on laptop wake.
    const heartbeat = window.setInterval(() => {
      if (lastFrame) setStalled(Date.now() - lastFrame > 15000);
    }, 3000);
    const startup = window.setTimeout(() => {
      fail(
        latest.current.cn
          ? "SSH 启动超时，未收到终端输出。请检查节点后重试。"
          : "SSH startup timed out before any terminal output. Check the node and retry.",
      );
    }, 60000);
    function finishStartup() {
      clearInterval(progressTimer);
      clearTimeout(startup);
      setProgress({ elapsed: -1, stream: false });
    }
    function stopWatching() {
      clearInterval(progressTimer);
      clearTimeout(startup);
      clearInterval(heartbeat);
    }
    function release() {
      if (!key) return;
      void post(
        { action: "close", session, terminal: key },
        AbortSignal.timeout(6000),
      ).catch(() => {});
      key = "";
    }
    function fail(message: string) {
      if (signal.aborted || ended) return;
      release();
      end(message);
      controller.abort();
    }
    function end(reason?: string) {
      if (debug) setAtPrompt(false);
      if (signal.aborted || ended) return;
      ended = true;
      finishStartup();
      stopWatching();
      setStalled(false);
      if (term) term.options.disableStdin = true;
      if (reason) setError(reason);
      latest.current.status("ended");
    }
    function send(change: object) {
      if (!key || ended || signal.aborted) return;
      queue = queue
        .then(async () => {
          if (ended || signal.aborted) return;
          await post(
            { session, terminal: key, ...change },
            AbortSignal.any([signal, AbortSignal.timeout(12000)]),
          );
        })
        .catch((e) => {
          fail(
            e.name === "TimeoutError"
              ? latest.current.cn
                ? "终端输入超时，请确认命令执行情况。"
                : "Terminal input timed out. Check command status before retrying."
              : e.message,
          );
        });
    }
    async function connect() {
      const [{ Terminal, FitAddon }] = await Promise.all([
        import(moduleURL) as Promise<typeof import("../terminal-entry")>,
        loadCSS(),
      ]);
      if (signal.aborted || !host.current) return;

      const terminal = (term = new Terminal({
        fontFamily: '"SF Mono", Menlo, Consolas, monospace',
        fontSize: 13,
        lineHeight: 1.18,
        scrollback: 6000,
        cursorBlink: true,
        disableStdin: true,
        allowProposedApi: false,
        theme: colors(latest.current.theme === "dark"),
      }));
      const fit = new FitAddon();
      terminal.loadAddon(fit);
      terminal.open(host.current);
      const resize = () => {
        if (host.current?.clientWidth && host.current.clientHeight) fit.fit();
      };
      api.current = { fit: resize, term: terminal };
      resize();
      if (latest.current.active) terminal.focus();
      observer = new ResizeObserver(resize);
      observer.observe(host.current);
      const size = () => ({ rows: terminal.rows, cols: terminal.cols });
      const initial = size();
      const response = await post(
        {
          session,
          action: "start",
          agent,
          localModel,
          persistent,
          debug,
          ...initial,
        },
        signal,
      );
      key = response.headers.get("X-Terminal-Id") || "";
      if (!key || !response.body) throw Error("Missing SSH stream");
      if (signal.aborted) {
        release();
        return;
      }
      terminal.onResize(({ rows, cols }) =>
        send({ action: "resize", rows, cols }),
      );
      if (terminal.cols !== initial.cols || terminal.rows !== initial.rows)
        send({ action: "resize", ...size() });
      terminal.onData((text) => {
        if (debug) setAtPrompt(false);
        // Bound paste requests without splitting a UTF-16 surrogate pair.
        for (let offset = 0; offset < text.length; ) {
          let next = Math.min(offset + 8192, text.length);
          if (next < text.length && /[\uD800-\uDBFF]/.test(text[next - 1]))
            next--;
          send({ action: "input", text: text.slice(offset, next) });
          offset = next;
        }
      });
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let pending = "",
        started = false;
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        lastFrame = Date.now();
        pending += value;
        const lines = pending.split("\n");
        pending = lines.pop()!;
        for (const line of lines) {
          if (signal.aborted) return;
          const data = JSON.parse(line);
          if (data.output) {
            if (!started) {
              started = true;
              finishStartup();
              terminal.options.disableStdin = false;
              latest.current.status("connected");
              if (latest.current.active) terminal.focus();
            }
            const bytes = Uint8Array.from(atob(data.output), (c) =>
              c.charCodeAt(0),
            );
            await new Promise<void>((resolve) =>
              terminal.write(bytes, resolve),
            );
            if (debug) {
              const b = terminal.buffer.active;
              const line = b.getLine(b.baseY + b.cursorY);
              setAtPrompt(line?.translateToString(true).trim() === "(Pdb)");
            }
          }
          if (typeof data.exit === "number") {
            terminal.writeln(
              "\r\n" +
                (latest.current.cn ? "会话已结束" : "Session ended") +
                " (" +
                data.exit +
                ")",
            );
            end();
            return;
          }
        }
      }
      fail(latest.current.cn ? "SSH 连接已断开" : "SSH connection lost");
    }
    void connect().catch((e) => fail(e.message));
    return () => {
      stopWatching();
      if (!ended) release();
      controller.abort();
      observer?.disconnect();
      term?.dispose();
      api.current = undefined;
    };
  }, [session, agent, localModel]);
  useEffect(() => {
    if (api.current) api.current.term.options.theme = colors(theme === "dark");
  }, [theme]);
  useEffect(() => {
    if (active) {
      api.current?.fit();
      api.current?.term.focus();
      insert.current = (text) => {
        api.current?.term.paste(text);
        api.current?.term.focus();
      };
      return () => {
        insert.current = null;
      };
    }
  }, [active, insert]);
  return (
    <div
      className="fq-shell"
      hidden={!shown}
      data-selected={active}
      onPointerDown={activate}
      onFocus={activate}
    >
      {debug && (
        <div className="fq-pdb-bar">
          {Object.entries({
            continue: cn ? "继续" : "Continue",
            next: cn ? "单步跳过" : "Step over",
            step: cn ? "单步进入" : "Step into",
            return: cn ? "跳出" : "Step out",
            where: cn ? "调用栈" : "Stack",
            "p locals()": cn ? "变量" : "Variables",
            quit: cn ? "停止" : "Stop debug",
          }).map(([cmd, label]) => (
            <button
              key={cmd}
              disabled={!atPrompt}
              onClick={() => {
                api.current?.term.input(cmd + "\r");
                api.current?.term.focus();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {progress.elapsed >= 0 && (
        <p className="fq-ssh-progress" role="status">
          {progress.stream
            ? cn
              ? "正在等待 SSH 终端输出"
              : "Waiting for SSH output"
            : cn
              ? "正在启动终端"
              : "Starting terminal"}
          {" · "}
          {progress.elapsed}s
          {progress.elapsed >= 10 &&
            (cn
              ? " · 可先收起终端继续编辑"
              : " · Collapse the terminal to keep editing")}
        </p>
      )}
      <div className="fq-shell-host" ref={host} />
      {stalled && (
        <p role="status">
          {cn
            ? "未收到终端心跳，正在等待连接恢复。请勿重复提交命令。"
            : "Waiting for terminal connection. Avoid repeating commands."}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

const agentLogo = (agent: Agent) =>
  agent === "dsh"
    ? "/assets/agent-deepseek-color.svg"
    : "/assets/agent-codex-color.svg";
function LaunchAgent({
  agent,
  disabled,
  add,
}: {
  agent: Agent;
  disabled: boolean;
  add: (agent: Agent, choice?: Choice) => void;
}) {
  const { chinese: cn } = useLocale();
  const [choices, setChoices] = useState<Choice[]>();
  const [index, choose] = useState(-1);
  useEffect(() => {
    const controller = new AbortController();
    harnessClient
      .listProviders({ backendId: agent, signal: controller.signal })
      .then((state) => {
        if (controller.signal.aborted) return;
        const options = state.configured
          .filter(
            (p) =>
              p.keyConfigured &&
              p.baseURL?.startsWith("https://") &&
              [
                "openai-responses",
                "openai-completions",
                "anthropic-messages",
              ].includes(p.api ?? ""),
          )
          .flatMap((p) => p.models.map((model) => ({ route: p.route, model })));
        setChoices(options);
      })
      .catch(() => {
        if (!controller.signal.aborted) setChoices([]);
      });
    return () => controller.abort();
  }, [agent]);
  return (
    <div className="fq-launch-model">
      <img width="30" height="30" src={agentLogo(agent)} alt="" />
      <strong>{agent === "dsh" ? "DeepSeek Harness" : "Codex"}</strong>
      <select
        aria-label={labels[agent] + (cn ? " 模型来源" : " model source")}
        value={index}
        onChange={(e) => choose(Number(e.target.value))}
      >
        <option value="-1">{cn ? "使用节点配置" : "Node configuration"}</option>
        {!!choices?.length && (
          <optgroup label={cn ? "复用本机模型" : "Use local models"}>
            {choices.map((c, i) => (
              <option key={i} value={i}>
                {cn ? "本机" : "Local"} · {c.route} / {c.model}
              </option>
            ))}
          </optgroup>
        )}
        {!choices?.length && (
          <option disabled>
            {!choices
              ? cn
                ? "读取本机模型…"
                : "Loading local models…"
              : cn
                ? "没有可用的本机模型"
                : "No eligible local models"}
          </option>
        )}
      </select>
      <button
        className="primary"
        aria-label={labels[agent]}
        disabled={disabled}
        onClick={() => add(agent, choices?.[index])}
      >
        {cn ? "启动" : "Start"}
        <UIIcon name="arrow" size={15} />
      </button>
    </div>
  );
}

export function RemoteTerminal({
  debugRef,
  storageKey,
  empty,
  privileged,
  syncCurrent,
  folder,
  session,
  report,
  minimized,
  reportActivity,
  toggleRef,
  reportOpen,
}: {
  session: string;
  storageKey: string;
  debugRef: React.MutableRefObject<((d: DebugTarget) => void) | null>;
  empty: boolean;
  privileged?: boolean;
  syncCurrent: () => void;
  folder: string;
  minimized: boolean;
  toggleRef: React.RefObject<HTMLButtonElement | null>;
  reportOpen: (open: boolean) => void;
  reportActivity: (info: { terminals: number; grants: number }) => void;
  report: (live: boolean) => void;
}) {
  const { chinese: cn } = useLocale();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, setCurrent] = useState(0);
  const [collapsed, collapse] = useState(false);
  const [large, enlarge] = useState(
    () => recall(storageKey + ".large") === "1",
  );
  useEffect(
    () => remember(storageKey + ".large", large ? "1" : "0"),
    [large, storageKey],
  );
  const [split, setSplit] = useState(false);
  const [renaming, rename] = useState(false);
  const paired = split && tabs.length > 1;
  const second = tabs.find((t) => t.id !== current)?.id;
  const [persistentHint, setPersistentHint] = useState(() =>
    recall(storageKey + ".tmux"),
  );
  useEffect(() => rename(false), [current, collapsed]);
  const seq = useRef(0);
  const insert = useRef<((text: string) => void) | null>(null);
  const [conda, setConda] = useState(false);
  useEffect(() => setConda(false), [current, collapsed]);
  const tab = tabs.find((t) => t.id === current);
  const visible = !!tab && !collapsed;
  useEffect(() => reportOpen(visible), [visible, reportOpen]);
  const running = tabs.filter((t) => t.status !== "ended");
  const terminals = running.length;
  const grants = running.filter((t) => t.localModel).length;
  const live = terminals > 0;
  useEffect(() => {
    reportActivity({ terminals, grants });
  }, [terminals, grants, reportActivity]);
  useEffect(
    () => () => reportActivity({ terminals: 0, grants: 0 }),
    [reportActivity],
  );
  useEffect(() => {
    report(live);
  }, [live, report]);
  const [launcher, setLauncher] = useState(false);
  function add(agent?: Agent, localModel?: Choice, persistent?: boolean) {
    setSplit(false);
    setLauncher(false);
    if (agent) enlarge(true);
    const id = ++seq.current;
    setTabs((list) => [
      ...list,
      {
        id,
        agent,
        localModel,
        persistent,
        name: persistent ? persistentHint || "tmux" : undefined,
        status: "starting",
      },
    ]);
    setCurrent(id);
    collapse(false);
  }
  useEffect(() => {
    debugRef.current = (debug) => {
      if (tabs.length >= 3) {
        window.alert(
          cn ? "请先关闭一个终端。" : "Close one of the three terminals first.",
        );
        return;
      }
      const id = ++seq.current;
      setTabs((list) => [
        ...list,
        {
          id,
          status: "starting",
          debug,
          name: "pdb · " + debug.path.split("/").pop(),
        },
      ]);
      setCurrent(id);
      setSplit(false);
      collapse(false);
      enlarge(true);
    };
    return () => {
      debugRef.current = null;
    };
  }, [tabs.length, cn, debugRef]);
  function remove() {
    if (
      tab?.status === "connected" &&
      !window.confirm(
        cn
          ? tab.persistent
            ? "分离终端？tmux 中的任务将继续运行。"
            : "关闭此 SSH 终端？前台进程可能中断。"
          : tab.persistent
            ? "Detach terminal? Tasks in tmux will keep running."
            : "Close this SSH terminal? Foreground processes may stop.",
      )
    )
      return;
    if (tab?.agent && tab.status !== "ended") syncCurrent();
    const rest = tabs.filter((t) => t.id !== current);
    setTabs(rest);
    setCurrent(rest.at(-1)?.id || 0);
    if (!rest.length) enlarge(false);
  }
  const title = cn ? "新建终端" : "New terminal";
  return (
    <div
      className="fq-shell-panel"
      data-open={visible}
      data-fill={empty && visible && large}
      data-large={large}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="fq-shell-bar">
        <button
          ref={toggleRef}
          aria-expanded={visible}
          onClick={() => {
            if (!tab) return add();
            if (tab.agent && !collapsed) syncCurrent();
            collapse(!collapsed);
          }}
        >
          <UIIcon name="terminal" size={16} />
          {cn ? "终端" : "Terminal"}
        </button>
        <div className="fq-shell-tabs">
          {tabs.map((t) => (
            <button
              key={t.id}
              aria-pressed={current === t.id}
              data-status={t.status}
              onDoubleClick={() => rename(true)}
              title={cn ? "双击重命名" : "Double-click to rename"}
              onClick={() => {
                setCurrent(t.id);
                collapse(false);
              }}
            >
              {t.agent && (
                <img src={agentLogo(t.agent)} width={16} height={16} alt="" />
              )}
              <i />
              {t.name || (t.agent ? labels[t.agent] : "SSH") + " " + t.id}
              {t.localModel && (
                <small title={t.localModel.route + " / " + t.localModel.model}>
                  {cn ? "本机" : "Local"} · {t.localModel.model}
                </small>
              )}
            </button>
          ))}
        </div>
        {tab && (
          <button
            aria-label={cn ? "重命名终端" : "Rename terminal"}
            title={cn ? "重命名终端" : "Rename terminal"}
            onClick={() => rename(!renaming)}
          >
            <UIIcon name="edit" size={14} />
          </button>
        )}
        {tab && (
          <button
            aria-label={cn ? "终端分屏" : "Split terminal"}
            title={cn ? "终端分屏" : "Split terminal"}
            aria-pressed={paired}
            onClick={() => {
              if (tabs.length === 1) add();
              setSplit(!paired);
              collapse(false);
            }}
          >
            <UIIcon name="projectPanel" size={14} />
          </button>
        )}
        {!tabs.some((t) => t.persistent) && (
          <button
            disabled={tabs.length >= 3}
            title={
              cn
                ? "在此目录启动或恢复 tmux 会话，断开后仍保留任务"
                : "Start or attach a tmux session for this folder. Tasks survive disconnect."
            }
            onClick={() => add(undefined, undefined, true)}
          >
            {persistentHint ? (cn ? "恢复 tmux" : "Resume tmux") : "tmux"}
          </button>
        )}
        <button
          className="fq-native-launch"
          aria-haspopup="dialog"
          disabled={tabs.length >= 3}
          aria-expanded={launcher}
          onClick={() => {
            setLauncher(!launcher);
            setConda(false);
          }}
        >
          <UIIcon name="code" size={15} />
          {cn ? "节点 Agent" : "On-node Agent"}
        </button>
        {visible &&
          !tab?.agent &&
          !tab?.debug &&
          tab?.status === "connected" && (
            <button aria-expanded={conda} onClick={() => setConda(!conda)}>
              Conda
            </button>
          )}
        {tab?.status === "starting" && (
          <button onClick={remove}>
            {cn ? "取消连接" : "Cancel connection"}
          </button>
        )}
        {tab?.status === "ended" && !tab.agent && !tab.debug && (
          <button
            onClick={() => {
              const id = ++seq.current;
              setTabs((list) =>
                list.map((t) =>
                  t.id === current ? { ...t, id, status: "starting" } : t,
                ),
              );
              setCurrent(id);
              collapse(false);
            }}
          >
            {cn ? "重新连接" : "Reconnect"}
          </button>
        )}
        <button
          title={
            tabs.length >= 3
              ? cn
                ? "最多三个终端"
                : "Up to three terminals"
              : title
          }
          aria-label={title}
          disabled={tabs.length >= 3}
          onClick={() => add()}
        >
          <UIIcon name="plus" size={15} />
        </button>
        {tab && (
          <>
            <button
              aria-label={cn ? "调整终端高度" : "Toggle terminal height"}
              onClick={() => {
                collapse(false);
                enlarge(!large);
              }}
            >
              <UIIcon name={large ? "restore" : "expand"} size={14} />
            </button>
            <button
              aria-label={cn ? "关闭当前终端" : "Close active terminal"}
              onClick={remove}
            >
              <UIIcon name="trash" size={14} />
            </button>
          </>
        )}
      </div>
      {renaming && tab && (
        <form
          className="fq-shell-rename"
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(
              new FormData(e.currentTarget).get("name") || "",
            ).trim();
            if (name) {
              setTabs((list) =>
                list.map((t) => (t.id === current ? { ...t, name } : t)),
              );
              if (tab.persistent) {
                remember(storageKey + ".tmux", name);
                setPersistentHint(name);
              }
            }
            rename(false);
          }}
        >
          <input
            name="name"
            autoFocus
            maxLength={32}
            aria-label={cn ? "终端名称" : "Terminal name"}
            defaultValue={
              tab.name || (tab.agent ? labels[tab.agent] : "SSH") + " " + tab.id
            }
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key === "Escape") rename(false);
            }}
          />
          <button>{cn ? "确定" : "Rename"}</button>
          <button type="button" onClick={() => rename(false)}>
            {cn ? "取消" : "Cancel"}
          </button>
        </form>
      )}
      {launcher && (
        <Modal
          className="fq-native-picker"
          layout="flush"
          label={cn ? "启动节点 Agent" : "Start an on-node agent"}
          onClose={() => setLauncher(false)}
        >
          <div className="fq-launch-heading">
            <div className="fq-host-icon">
              <UIIcon name="terminal" size={20} />
            </div>
            <div>
              <h2>{cn ? "启动节点 Agent" : "Start an on-node agent"}</h2>
              <code title={folder}>{folder}</code>
            </div>
            <CloseButton
              label={cn ? "关闭启动窗口" : "Close launcher"}
              onClick={() => setLauncher(false)}
            />
          </div>
          {privileged && (
            <div className="fq-launch-warning">
              <UIIcon name="warning" size={16} />
              <strong role="alert">
                {cn
                  ? "当前以 root 身份连接。Agent 可修改项目目录以外的文件。"
                  : "Connected as root. Agents can edit files outside this folder."}
              </strong>
            </div>
          )}
          <div className="fq-launch-caption">
            {cn ? "选择 Agent 和模型来源" : "Agent and model source"}
          </div>
          <div className="fq-launch-choices">
            {(["dsh", "codex"] as const).map((agent) => (
              <LaunchAgent
                key={agent}
                agent={agent}
                add={add}
                disabled={tabs.length >= 3}
              />
            ))}
          </div>
          <div className="fq-launch-hint">
            <UIIcon name="lock" size={16} />
            <span>
              {cn
                ? "选择本机模型后，API 密钥留在本机。使用量计入本机账户，关闭终端标签页即撤销授权。"
                : "Local models use your account. API keys stay on this computer. Close the terminal tab to end access."}
            </span>
          </div>
        </Modal>
      )}
      {conda &&
        !tab?.agent &&
        !tab?.debug &&
        visible &&
        tab?.status === "connected" && (
          <div className="fq-shell-conda">
            <span>
              {cn
                ? "在空白命令行插入，按回车执行"
                : "Insert at an empty prompt, then press Enter"}
            </span>
            {["conda env list", "conda activate ", "conda deactivate"].map(
              (cmd) => (
                <button
                  key={cmd}
                  onClick={() => {
                    setConda(false);
                    insert.current?.(cmd);
                  }}
                >
                  {cmd}
                  {cmd.endsWith(" ") ? "…" : ""}
                </button>
              ),
            )}
          </div>
        )}
      <div className="fq-shell-panes" data-split={paired} hidden={!visible}>
        {tabs.map((t) => (
          <Shell
            debug={t.debug}
            persistent={t.persistent}
            activate={() => setCurrent(t.id)}
            shown={
              !minimized &&
              visible &&
              (current === t.id || (paired && t.id === second))
            }
            agent={t.agent}
            localModel={t.localModel}
            insert={insert}
            key={t.id}
            session={session}
            active={!minimized && visible && current === t.id}
            status={(status) => {
              if (t.persistent && status === "connected") {
                const name = t.name || "tmux";
                remember(storageKey + ".tmux", name);
                setPersistentHint(name);
              }
              if (t.agent && status === "ended" && t.status === "connected")
                syncCurrent();
              setTabs((list) =>
                list.map((item) =>
                  item.id === t.id ? { ...item, status } : item,
                ),
              );
            }}
          />
        ))}
      </div>
    </div>
  );
}
