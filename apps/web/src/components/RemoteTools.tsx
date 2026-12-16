import { useEffect, useState, useRef } from "react";
import {
  remoteTools,
  type RemoteGit,
  type PortPair,
  type HostStats,
} from "../api/remote-files";
import { useLocale } from "./Locale";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { UIIcon } from "./UIIcon";

type Panel = "files" | "git" | "ports" | "resources";
export function RemoteTools({
  session,
  children,
  dirty,
  visible,
  open,
  refresh,
  report,
}: {
  session: string;
  children: React.ReactNode;
  dirty: boolean;
  visible: boolean;
  open: (path: string) => void;
  refresh: () => void;
  report: (b: boolean) => void;
}) {
  const { chinese: cn } = useLocale();
  const [panel, setPanel] = useState<Panel>("files");
  const [git, setGit] = useState<RemoteGit>();
  const [message, setMessage] = useState("");
  const [branch, setBranch] = useState("");
  const [diff, setDiff] = useState<{ path: string; text: string }>();
  const [ports, setPorts] = useState<PortPair[]>([]);
  const [local, setLocal] = useState("8888"),
    [remote, setRemote] = useState("8888");
  const [stats, setStats] = useState<HostStats>();
  const [time, setTime] = useState("");
  const [issue, setIssue] = useState("");
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const currentPanel = useRef(panel);
  currentPanel.current = panel;
  const [reload, setReload] = useState(0);
  const lock = useRef(false);
  const names = {
    files: cn ? "文件" : "Files",
    git: "Git",
    ports: cn ? "端口" : "Ports",
    resources: cn ? "资源" : "Resources",
  };
  async function task(work: () => Promise<void>, mutate = false) {
    if (lock.current) return;
    lock.current = true;
    setIssue("");
    setNotice("");
    setLoading(true);
    if (mutate) report(true);
    try {
      await work();
    } catch (e) {
      setIssue(e instanceof Error ? e.message : String(e));
    } finally {
      lock.current = false;
      if (currentPanel.current !== panel) {
        setIssue("");
        setNotice("");
        setReload((n) => n + 1);
      }
      setLoading(false);
      if (mutate) report(false);
    }
  }
  function gitAction(
    method: string,
    data: Parameters<typeof remoteTools.git>[2] = {},
  ) {
    const prompt: Record<string, string> = {
      commit: cn
        ? "提交此仓库中所有已暂存的更改？"
        : "Commit all staged changes in this repository?",
      pull: cn
        ? "从上游快进拉取并更新工作区？"
        : "Pull from upstream and update the working tree (fast-forward only)?",
      push: cn
        ? "将当前分支推送至配置的远端？"
        : "Push the current branch to its configured remote?",
      switch: cn
        ? "切换分支并更新工作区？"
        : "Switch branches and update the working tree?",
      branch: cn ? "新建并切换分支？" : "Create and switch to this branch?",
    };
    if (prompt[method] && !window.confirm(prompt[method])) return;
    void task(async () => {
      setGit(await remoteTools.git(session, method, data));
      if (method === "commit") setMessage("");
      if (method === "branch") setBranch("");
      if (method !== "status") {
        setNotice(cn ? "操作已完成" : "Git operation completed");
        refresh();
      }
    }, method !== "status");
  }
  function forward(method: string, pair?: PortPair) {
    void task(
      async () =>
        setPorts((await remoteTools.ports(session, method, pair)).ports),
      method !== "list",
    );
  }
  async function sample() {
    setStats(await remoteTools.metrics(session));
    setTime(new Date().toLocaleTimeString());
  }
  function load() {
    if (panel === "git") gitAction("status");
    if (panel === "ports") forward("list");
    if (panel === "resources") void task(sample);
  }
  useEffect(() => {
    if (!visible || panel === "files") return;
    load();
    if (panel !== "resources") return;
    const timer = setInterval(() => {
      if (!document.hidden && !lock.current) void task(sample);
    }, 10000);
    return () => clearInterval(timer);
  }, [panel, visible, reload]);
  const valid = [local, remote].every(
    (v) => Number.isInteger(+v) && +v >= 1024 && +v <= 65535,
  );
  const staged = git?.changes.some((c) => !" ?".includes(c.status[0]));
  const meter = (label: string, used: number, total: number, units = "") => (
    <div className="fq-meter">
      <b>{label}</b>
      <small>
        {units
          ? used.toFixed(1) + " / " + total.toFixed(1) + " " + units
          : used.toFixed(0) + "%"}
      </small>
      <progress max={total || 1} value={used} />
    </div>
  );
  return (
    <>
      <div className="fq-dev-tabs">
        {(Object.keys(names) as Panel[]).map((k) => (
          <button
            key={k}
            disabled={loading && panel !== "resources"}
            aria-pressed={k === panel}
            onClick={() => {
              setPanel(k);
              setIssue("");
              setNotice("");
            }}
          >
            {names[k]}
          </button>
        ))}
      </div>
      {panel === "files" ? (
        children
      ) : (
        <article className="fq-dev-tools">
          <header>
            <strong>{names[panel]}</strong>
            <button
              disabled={loading}
              onClick={load}
              aria-label={cn ? "刷新面板" : "Refresh panel"}
            >
              <UIIcon name="refresh" size={14} />
            </button>
          </header>
          {loading && (
            <small role="status">{cn ? "读取中…" : "Working…"}</small>
          )}
          {issue && <p role="alert">{issue}</p>}
          {notice && <p role="status">{notice}</p>}
          {panel === "git" && git && (
            <>
              <select
                aria-label={cn ? "当前分支" : "Current branch"}
                value={git.branch}
                disabled={loading || dirty}
                onChange={(e) =>
                  gitAction("switch", { branch: e.target.value })
                }
              >
                <option disabled value="">
                  {git.branch || "HEAD"}
                </option>
                {[
                  ...new Set([...git.branches, git.branch].filter(Boolean)),
                ].map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
              <div className="fq-dev-row">
                <input
                  aria-label={cn ? "分支名称" : "Branch name"}
                  placeholder={cn ? "新分支" : "New branch"}
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                />
                <button
                  disabled={loading || dirty || !branch.trim()}
                  onClick={() => gitAction("branch", { branch: branch.trim() })}
                >
                  {cn ? "新建" : "Create"}
                </button>
              </div>
              <div className="fq-dev-row">
                <button
                  disabled={loading || dirty}
                  onClick={() => gitAction("pull")}
                >
                  {cn ? "拉取" : "Pull"}
                </button>
                <button
                  disabled={loading || !git.branch}
                  onClick={() => gitAction("push")}
                >
                  {cn ? "推送" : "Push"}
                </button>
              </div>
              {dirty && (
                <p>
                  {cn
                    ? "请先保存草稿。Git 读取磁盘上的文件。"
                    : "Save drafts first. Git uses files on disk."}
                </p>
              )}
              <textarea
                rows={2}
                aria-label={cn ? "提交说明" : "Commit message"}
                placeholder={cn ? "提交说明" : "Commit message"}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              <button
                className="primary"
                disabled={!message.trim() || !staged || loading || dirty}
                onClick={() => gitAction("commit", { message })}
              >
                {cn ? "提交已暂存更改" : "Commit staged"}
              </button>
              {!git.changes.length && (
                <small>{cn ? "工作区干净" : "Working tree clean"}</small>
              )}
              {[true, false].map((index) => {
                const list = git.changes.filter((c) =>
                  index ? !" ?".includes(c.status[0]) : c.status[1] !== " ",
                );
                return list.length ? (
                  <div key={String(index)}>
                    <strong>
                      {index
                        ? cn
                          ? "已暂存"
                          : "Staged"
                        : cn
                          ? "更改"
                          : "Changes"}{" "}
                      · {list.length}
                    </strong>
                    {list.map((c) => (
                      <div className="fq-dev-row" key={c.path}>
                        <button
                          className="fq-dev-file"
                          title={c.path}
                          disabled={loading}
                          onClick={() =>
                            c.status === "??"
                              ? open(c.path)
                              : void task(async () =>
                                  setDiff({
                                    path: c.path,
                                    text: (
                                      await remoteTools.diff(
                                        session,
                                        c.path,
                                        index,
                                      )
                                    ).diff,
                                  }),
                                )
                          }
                        >
                          {c.status[index ? 0 : 1]}　{c.path}
                        </button>
                        <button
                          disabled={loading || dirty}
                          aria-label={
                            (index
                              ? cn
                                ? "取消暂存"
                                : "Unstage"
                              : cn
                                ? "暂存"
                                : "Stage") +
                            " " +
                            c.path
                          }
                          onClick={() =>
                            gitAction(index ? "unstage" : "stage", {
                              path: c.path,
                            })
                          }
                        >
                          <UIIcon name={index ? "minus" : "plus"} size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null;
              })}
              {git.partial && (
                <small>
                  {cn ? "只显示前 300 项" : "Showing first 300 entries"}
                </small>
              )}
            </>
          )}
          {panel === "ports" && (
            <>
              <p>
                {cn
                  ? "仅绑定本机 127.0.0.1，断开 SSH 时停止。"
                  : "Bound to 127.0.0.1 only. Disconnect SSH to stop all forwards."}
              </p>
              <div className="fq-dev-row">
                <label>
                  {cn ? "远端" : "Remote port"}
                  <input
                    type="number"
                    min="1024"
                    max="65535"
                    value={remote}
                    onChange={(e) => setRemote(e.target.value)}
                  />
                </label>
                →
                <label>
                  {cn ? "本地" : "Local port"}
                  <input
                    type="number"
                    min="1024"
                    max="65535"
                    value={local}
                    onChange={(e) => setLocal(e.target.value)}
                  />
                </label>
              </div>
              <button
                className="primary"
                disabled={loading || !valid}
                onClick={() =>
                  forward("start", { local: +local, remote: +remote })
                }
              >
                {cn ? "转发端口" : "Forward port"}
              </button>
              {ports.map((p) => (
                <div className="fq-dev-row" key={p.local}>
                  <a
                    href={"http://127.0.0.1:" + p.local + "/"}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {p.remote} → localhost:{p.local} ↗
                  </a>
                  <button disabled={loading} onClick={() => forward("stop", p)}>
                    {cn ? "停止" : "Stop"}
                  </button>
                </div>
              ))}
              <button disabled={loading} onClick={() => void task(sample)}>
                {cn ? "查找开发服务" : "Find dev services"}
              </button>
              {stats && !stats.services.length && (
                <small>
                  {cn
                    ? "未识别到服务，可手动输入端口。"
                    : "No services detected. Enter a port manually."}
                </small>
              )}
              {stats?.services.map((s, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setLocal(String(s.port));
                    setRemote(String(s.port));
                  }}
                >
                  {s.name} · {s.port}
                </button>
              ))}
            </>
          )}
          {panel === "resources" && stats && (
            <>
              <small>
                {time} · {cn ? "每 10 秒刷新" : "Refreshes every 10 s"}
              </small>
              {stats.cpu !== undefined ? (
                meter("CPU", stats.cpu, 100)
              ) : (
                <p>
                  {cn
                    ? "需要 psutil 获取 CPU 和内存信息"
                    : "Install psutil for CPU and memory metrics."}
                </p>
              )}
              {stats.memory &&
                meter(
                  cn ? "内存" : "Memory",
                  stats.memory[1] / 2 ** 30,
                  stats.memory[0] / 2 ** 30,
                  "GiB",
                )}
              {meter(
                cn ? "磁盘" : "Disk",
                stats.disk[1] / 2 ** 30,
                stats.disk[0] / 2 ** 30,
                "GiB",
              )}
              {stats.gpus.map((gpu, i) => (
                <div key={i}>
                  <strong>
                    {i} · {gpu.name}
                  </strong>
                  {meter("GPU", gpu.load, 100)}
                  {meter(
                    cn ? "显存" : "VRAM",
                    gpu.used / 1024,
                    gpu.total / 1024,
                    "GiB",
                  )}
                </div>
              ))}
              {!stats.gpus.length && (
                <small>
                  {cn
                    ? "未获取到 NVIDIA GPU 数据"
                    : "NVIDIA GPU metrics unavailable"}
                </small>
              )}
            </>
          )}
        </article>
      )}
      {diff && (
        <Modal
          className="fq-remote-compare"
          label="Git diff"
          onClose={() => setDiff(undefined)}
        >
          <header>
            <strong>{diff.path}</strong>
            <CloseButton
              label={cn ? "关闭" : "Close"}
              onClick={() => setDiff(undefined)}
            />
          </header>
          <pre className="fq-git-patch">
            {diff.text.split("\n").map((l, i) => (
              <span key={i} data-sign={l[0]}>
                {l + "\n"}
              </span>
            ))}
          </pre>
        </Modal>
      )}
    </>
  );
}
