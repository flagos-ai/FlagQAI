import { useEffect, useRef, useState } from "react";
import {
  remoteProposal,
  type RemoteProposal,
} from "../../../../packages/workspace-service/remote-agent.mts";
import { harnessClient, workspaceAgentConfig } from "../api/harness";
import {
  remoteFiles,
  RemoteConflict,
  type RemoteProject,
  type RemoteResult,
  type RemoteText,
} from "../api/remote-files";

import { CloseButton } from "./CloseButton";
import { CodeDiff } from "./CodeDiff";
import { useLocale } from "./Locale";

type File = RemoteText & { path: string; original: string; conflict?: boolean };
const saved = (f: File) => !f.conflict && f.source === f.original;
export function RemoteAgent({
  project,
  file,
  files,
  close,
  reportBusy,
  update,
}: {
  project: RemoteProject;
  file: File;
  files: File[];
  reportBusy: (busy: boolean) => void;
  close: () => void;
  update: (patch: Partial<File>) => void;
}) {
  const { chinese: cn } = useLocale();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const [backend, setBackend] = useState<"dsh" | "codex">("dsh");
  const [goal, setGoal] = useState("");
  const [related, setRelated] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [proposal, setProposal] = useState<RemoteProposal>();
  const [undo, setUndo] = useState<string>();
  const [result, setResult] = useState<RemoteResult & { argv: string[] }>();
  const request = useRef<AbortController | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    reportBusy(!!busy);
    return () => reportBusy(false);
  }, [busy, reportBusy]);
  // A save or reload outside the review invalidates proposals and undo.
  const revision = useRef(file.version);
  useEffect(() => {
    if (revision.current === file.version) return;
    revision.current = file.version;
    setProposal(undefined);
    setUndo(undefined);
    setResult(undefined);
  }, [file.version]);
  const title = t("Remote Agent", "远程 Agent");
  const context = [file, ...files.filter((f) => related.includes(f.path))];
  const size = context.reduce((n, f) => n + f.source.length, 0);
  const valid = context.every(saved) && size <= 32000;
  const replacement = proposal?.replacement;
  const hasEdit = replacement !== undefined && replacement !== file.source;
  const argv = proposal?.argv;
  function exit() {
    if (!busy) close();
  }
  function fail(e: unknown) {
    if (e instanceof RemoteConflict) update({ conflict: true });
    setError(e instanceof Error ? e.message : String(e));
  }
  async function ask(analyze = false) {
    if (!valid || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("agent");
    setError("");
    setProposal(undefined);
    try {
      const { cwd } = await workspaceAgentConfig(controller.signal);
      const snapshot = await Promise.all(
        context.map(async (f) => {
          const live = await remoteFiles.read(
            project.session,
            f.path,
            controller.signal,
          );
          if (live.version !== f.version || live.source !== f.source) {
            if (f.path === file.path) update({ conflict: true });
            throw Error(
              t("Reload changed file: ", "请重新加载已变化的文件：") + f.path,
            );
          }
          return { path: f.path, source: live.source };
        }),
      );
      controller.signal.throwIfAborted();
      const response = await remoteProposal(
        harnessClient,
        {
          backendId: backend,
          cwd,
          files: snapshot,
          goal: analyze
            ? t(
                "Analyze this command result and suggest a fix if needed. ",
                "分析此命令的结果，必要时给出修复建议。",
              ) + goal.slice(0, 3800)
            : goal,
          diagnostic: analyze ? result : undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setProposal(response);
      setResult(undefined);
      requestAnimationFrame(() => panel.current?.scrollTo(0, 0));
    } catch (e) {
      if (!controller.signal.aborted) fail(e);
    } finally {
      setBusy("");
      request.current = null;
    }
  }
  async function write(source: string, revert = false) {
    if (busy || !saved(file)) return;
    setBusy("write");
    setError("");
    try {
      const next = await remoteFiles.save(
        project.session,
        file.path,
        source,
        file.version,
      );
      revision.current = next.version;
      setUndo(revert ? undefined : file.source);
      update({ source, original: source, version: next.version });
      setProposal(
        revert ? undefined : { ...proposal!, replacement: undefined },
      );
      setResult(undefined);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }
  async function run() {
    if (!argv || busy || hasEdit || !saved(file)) return;
    setBusy("run");
    setError("");
    try {
      const data = await remoteFiles.run(
        project.session,
        file.path,
        file.version,
        argv,
      );
      setResult({ ...data, argv });
      setProposal({ ...proposal!, argv: undefined });
      requestAnimationFrame(() =>
        panel.current?.scrollTo(0, panel.current.scrollHeight),
      );
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="fq-remote-agent" role="region" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <span>SSH · {project.name}</span>
        <CloseButton
          label={t("Close Agent review", "关闭远程 Agent")}
          onClick={exit}
        />
      </header>
      <div className="ra-body" ref={panel}>
        <div className="ra-path">
          <b>{file.path}</b>
          <small>{project.root}</small>
        </div>
        {!saved(file) && (
          <p role="alert">
            {t(
              "Save or reload this file before asking the Agent.",
              "请先保存或重新加载此文件。",
            )}
          </p>
        )}
        {!proposal && (
          <>
            <div className="ra-backend">
              {(["dsh", "codex"] as const).map((id) => (
                <button
                  key={id}
                  disabled={!!busy}
                  aria-pressed={backend === id}
                  onClick={() => setBackend(id)}
                >
                  {id === "dsh" ? "DeepSeek Harness" : "Codex"}
                </button>
              ))}
            </div>
            {files.length > 1 && (
              <details>
                <summary>
                  {t("Other open files", "附加已打开的文件")} · {related.length}
                  /3
                </summary>
                {files
                  .filter((f) => f.path !== file.path)
                  .map((f) => (
                    <label key={f.path}>
                      <input
                        type="checkbox"
                        checked={related.includes(f.path)}
                        disabled={
                          !!busy ||
                          !saved(f) ||
                          (related.length >= 3 && !related.includes(f.path))
                        }
                        onChange={(e) =>
                          setRelated(
                            e.target.checked
                              ? [...related, f.path]
                              : related.filter((p) => p !== f.path),
                          )
                        }
                      />
                      {f.path}
                    </label>
                  ))}
              </details>
            )}
            <textarea
              aria-label={t("Remote task", "远程任务")}
              placeholder={t(
                "Explain this code, suggest a fix or propose a test…",
                "解释这段代码、修复问题或给出测试命令…",
              )}
              maxLength={4000}
              disabled={!!busy}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
            />
            <p>
              {t(
                "Sends the selected saved files and task to the configured model. Check for secrets first.",
                "将把所选已保存文件和任务发送给配置的模型。请先检查敏感内容。",
              )}{" "}
              {context.length} · {size}/32000
            </p>
          </>
        )}
        {proposal && (
          <>
            <div className="ra-summary">
              <small>{backend === "dsh" ? "DeepSeek Harness" : "Codex"}</small>
              <p>{goal}</p>
              <div>{proposal.summary}</div>
            </div>
            {hasEdit && (
              <>
                <CodeDiff
                  before={file.source}
                  after={replacement}
                  language={file.path.endsWith(".qasm") ? "qasm" : "python"}
                  beforeLabel={t("Remote", "远程版本")}
                  afterLabel={t("Proposal", "建议修改")}
                />
                <button
                  className="primary"
                  disabled={!!busy || !saved(file)}
                  onClick={() => write(replacement)}
                >
                  {t("Apply & save remotely", "应用并保存到远端")}
                </button>
              </>
            )}
            {argv && (
              <div className="ra-command">
                <b>
                  {t("Run in", "运行目录")} · {project.root}
                </b>
                <pre>{JSON.stringify(argv)}</pre>
                <p>
                  {t(
                    "Runs with your SSH account’s permissions, outside the interactive terminal. 15 s / 32 KiB maximum.",
                    "使用 SSH 账户权限独立运行，不继承交互终端环境。上限 15 秒、32 KiB。",
                  )}
                </p>
                <button
                  disabled={!!busy || hasEdit || !saved(file)}
                  onClick={run}
                >
                  {t("Approve & run on ", "批准运行 · ")}
                  {project.name}
                </button>
              </div>
            )}
          </>
        )}
        {result && (
          <div className="ra-command">
            <b>
              {t("Exit", "退出码")} {result.exit} {result.stopped}
            </b>
            <pre>
              {JSON.stringify(result.argv)}
              {"\n"}
              {result.output}
            </pre>
            <button disabled={!!busy || !valid} onClick={() => ask(true)}>
              {t("Send output & files for analysis", "发送输出和文件并分析")}
            </button>
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <footer>
        {undo !== undefined && (
          <button
            disabled={!!busy || !saved(file)}
            onClick={() => write(undo, true)}
          >
            {t("Undo last write", "撤销上次写入")}
          </button>
        )}
        {busy ? (
          <>
            <span>
              {busy === "agent"
                ? t("Reviewing…", "分析中…")
                : busy === "run"
                  ? t("Running…", "运行中…")
                  : t("Saving…", "保存中…")}
            </span>
            {busy === "agent" && (
              <button onClick={() => request.current?.abort()}>
                {t("Stop", "停止")}
              </button>
            )}
          </>
        ) : proposal ? (
          <button
            onClick={() => {
              setProposal(undefined);
              setResult(undefined);
              setError("");
            }}
          >
            {t("New request", "新任务")}
          </button>
        ) : (
          <button
            className="primary"
            disabled={!valid || !goal.trim()}
            onClick={() => ask()}
          >
            {t("Send for review", "发送给 Agent")}
          </button>
        )}
      </footer>
    </div>
  );
}
