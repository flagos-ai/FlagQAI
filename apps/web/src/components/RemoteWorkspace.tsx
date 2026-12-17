import { createPortal } from "react-dom";
import { CodeDiff } from "./CodeDiff";
import { SSHChat } from "./SSHChat";
import { RemoteAgent } from "./RemoteAgent";
import { RemoteTools } from "./RemoteTools";
import { RemoteTerminal, type DebugTarget } from "./RemoteTerminal";
import { QuickOpen } from "./QuickOpen";
import { useEffect, useRef, useState, useImperativeHandle } from "react";
import { quantumAPI, type ComputeNode } from "../api/quantum-workspace";
import {
  remoteFiles,
  RemoteConflict,
  type RemoteProject,
  type Entry,
  syncRemote,
} from "../api/remote-files";
import { readOptions } from "../state/editor-assist";
import { useLocale } from "./Locale";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { UIIcon } from "./UIIcon";
import { MonacoSource, type EditorHandle } from "./MonacoSource";

import {
  useRemoteSync,
  recall,
  remember,
  layoutFor,
  type Draft,
} from "./useRemoteSync";
function hostKey(n?: ComputeNode) {
  return (
    "fq.ssh.v1." +
    JSON.stringify([n?.id, n?.config.ssh_target, n?.config.ssh_port])
  );
}
export function RemoteWorkspace({
  hosts,
  chatConfig,
  parkRef,
  review,
  setReview,
  explorerHidden,
  toggleExplorer,
  onConnect,
  initialNode,
  minimized,
  minimize,
  reportActivity,
  close,
  setup,
}: {
  chatConfig: {
    backend: string;
    initialModel?: string;
    settings: () => void;
    settingsOpen: boolean;
  };
  parkRef: React.RefObject<(() => boolean) | null>;
  hosts: Record<
    "tree" | "editor" | "agent" | "tools",
    React.RefObject<HTMLElement | null>
  >;
  review: boolean;
  setReview: (open: boolean) => void;
  explorerHidden: boolean;
  toggleExplorer: () => void;
  onConnect: (
    open: boolean,
    layout?: { explorerHidden: boolean; review: boolean },
  ) => void;
  initialNode: string;
  minimized: boolean;
  minimize: (info: {
    node: string;
    name: string;
    root: string;
    dirty: boolean;
  }) => void;
  reportActivity: (info: { terminals: number; grants: number }) => void;
  close: () => void;
  setup: () => void;
}) {
  const { chinese: cn, t: tr } = useLocale();
  const [nodes, setNodes] = useState<ComputeNode[]>([]);
  const [node, choose] = useState(initialNode);
  const [root, setRoot] = useState("~");
  const [project, setProject] = useState<RemoteProject>();
  const [folders, setFolders] = useState(new Map<string, Entry[]>());
  const [files, setFiles] = useState<Draft[]>([]);
  const [path, select] = useState("");
  const [operation, setOperation] = useState<
    "nodes" | "open" | "read" | "save" | "disconnect" | null
  >("nodes");
  const busy = operation !== null;
  const disconnecting = operation === "disconnect";
  const pending = useRef<AbortController | null>(null);
  const [reloadNodes, setReloadNodes] = useState(0);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!operation) return;
    const timer = window.setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(timer);
  }, [operation]);
  function cancel() {
    if (disconnecting || operation === "save") return;
    pending.current?.abort();
    pending.current = null;
    setOperation(null);
    setFinding(false);
  }
  const [error, setError] = useState("");
  const [fallback, setFallback] = useState(false);
  const [options] = useState(() => ({
    ...readOptions(),
    aiBackend: "",
    projectContext: false,
  }));
  const changes = useRef(0);
  const editor = useRef<EditorHandle | null>(null);
  const [compare, setCompare] = useState<Draft>();
  const current = files.find((f) => f.path === path);
  const [fileReview, setFileReview] = useState(false);
  useEffect(() => {
    if (!review || !current) setFileReview(false);
  }, [review, !!current]);
  const [working, setWorking] = useState(false);
  const debugRef = useRef<((d: DebugTarget) => void) | null>(null);
  const [breakpoints, setBreakpoints] = useState<Record<string, number[]>>({});
  const jump = useRef<{ path: string; line: number; column: number } | null>(
    null,
  );
  const [agentBusy, setAgentBusy] = useState(false);
  const terminalButton = useRef<HTMLButtonElement>(null);
  const [finding, setFinding] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  useEffect(() => {
    if (minimized || !project || disconnecting) return;
    function toggle(e: KeyboardEvent) {
      if (
        !(e.metaKey || e.ctrlKey) ||
        e.shiftKey ||
        e.altKey ||
        e.isComposing ||
        !["j", "p"].includes(e.key.toLowerCase()) ||
        document.querySelector("dialog[open]") ||
        (e.target instanceof Element &&
          e.target.closest(".fq-shell-panel, .fq-remote-agent"))
      )
        return;
      e.preventDefault();
      if (e.repeat) return;
      if (e.key.toLowerCase() === "p") {
        if (!agentBusy) setFinding(true);
      } else terminalButton.current?.click();
    }
    window.addEventListener("keydown", toggle, true);
    return () => window.removeEventListener("keydown", toggle, true);
  }, [minimized, project, agentBusy, disconnecting]);
  const [shells, setShells] = useState(false);
  const dirty = files.some((f) => f.source !== f.original);
  function park() {
    if (!project || disconnecting || operation === "save") return false;
    if (busy) cancel();
    minimize({ node, name: project.name, root: project.root, dirty });
    return true;
  }
  useImperativeHandle(parkRef, () => park);
  const title = tr("Open remote folder");
  const selectedNode = nodes.find((n) => n.id === node);
  const storage = hostKey(selectedNode);
  const layoutKey = storage + ":" + project?.root;
  const { cursor, health, refresh, waitForSync } = useRemoteSync({
    project,
    key: layoutKey,
    files,
    folders,
    path,
    setFiles,
    setFolders,
    minimized,
    paused: working || busy || agentBusy || !!compare,
    review,
    explorerHidden,
  });
  const [restore, setRestore] = useState(true);
  const cache = useRef(new Map<string, Entry[]>());
  const discard = () =>
    window.confirm(
      cn ? "放弃未保存的远程修改？" : "Discard unsaved remote changes?",
    );
  function confirmLeave() {
    if (
      shells &&
      !window.confirm(
        cn
          ? "关闭所有 SSH 终端？前台任务可能中断。"
          : "Close all SSH terminals? Foreground tasks may stop.",
      )
    )
      return false;
    return !dirty || discard();
  }
  function leave() {
    if (
      working ||
      disconnecting ||
      operation === "save" ||
      agentBusy ||
      !confirmLeave()
    )
      return;
    cancel();
    close();
  }
  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setOperation("nodes");
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(10000),
    ]);
    quantumAPI
      .computeNodes(signal)
      .then((list) => {
        signal.throwIfAborted();
        const ssh = list.nodes.filter((n) => n.config.transport === "ssh");
        setNodes(ssh);
        const chosen =
          ssh.find((n) => n.id === initialNode) ||
          ssh.find((n) => n.id === recall("fq.ssh.last")) ||
          ssh.find((n) => n.id === list.active_node) ||
          ssh[0];
        choose(chosen?.id || "");
        setRoot(recall(hostKey(chosen)) || "~");
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(
            signal.aborted
              ? cn
                ? "读取节点列表超时，请检查本地服务。"
                : "Loading nodes timed out. Check the local service."
              : e.message,
          );
      })
      .finally(() => {
        if (pending.current !== controller) return;
        pending.current = null;
        setOperation(null);
      });
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [initialNode, reloadNodes]);
  useEffect(() => {
    if (!dirty && !shells) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, shells]);
  async function perform(
    kind: "open" | "read" | "save" | "disconnect",
    fn: (signal: AbortSignal) => Promise<void>,
  ) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setOperation(kind);
    setError("");
    try {
      await fn(controller.signal);
      return !controller.signal.aborted;
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setOperation(null);
      }
    }
  }
  function disconnect() {
    if (working || busy || agentBusy || !selectedNode) return;
    const warning = cn
      ? "断开 " +
        selectedNode.name +
        " 的 SSH 连接？此服务中该节点的所有工作区、终端和节点 Agent 都将断开，前台任务可能中断。"
      : "Disconnect SSH from " +
        selectedNode.name +
        "? All workspaces, terminals and on-node agents for this node in this service will disconnect. Foreground tasks may stop.";
    if (!window.confirm(warning) || (dirty && !discard())) return;
    void perform("disconnect", async () => {
      await waitForSync();
      const result = await remoteFiles.disconnect(node);
      if (!result.disconnected)
        throw Error(
          cn ? "未确认断开，请重试。" : "Disconnect was not confirmed. Retry.",
        );
      if (project) close();
      else
        setNodes((list) =>
          list.map((n) => (n.id === node ? { ...n, ssh_connected: false } : n)),
        );
    });
  }
  const disconnectButton = (
    <button
      type="button"
      className="fq-disconnect-ssh"
      disabled={busy || agentBusy}
      onClick={disconnect}
    >
      {disconnecting
        ? cn
          ? "正在断开…"
          : "Disconnecting…"
        : cn
          ? "断开 SSH"
          : "Disconnect SSH"}
    </button>
  );
  function open() {
    void perform("open", async (signal) => {
      const next = await remoteFiles.open(node, root.trim(), signal);
      signal.throwIfAborted();
      const tree = new Map([["", next.entries]]);
      const layout =
        restore && next.sync ? layoutFor(storage + ":" + next.root) : undefined;
      cache.current.clear();
      setBreakpoints({});
      jump.current = null;
      cursor.current = {};
      if (layout) {
        if (layout.tabs.length || layout.folders.length) {
          try {
            const snapshot = await syncRemote(
              next.session,
              Object.fromEntries(layout.tabs.map((t) => [t, ""])),
              Object.fromEntries(layout.folders.map((d) => [d, ""])),
              signal,
            );
            signal.throwIfAborted();
            for (const item of snapshot.folders)
              if ("entries" in item) tree.set(item.path, item.entries);
            const tabs = snapshot.files.flatMap((f) =>
              "source" in f ? [{ ...f, original: f.source }] : [],
            );
            cursor.current = layout.cursor;
            setFiles(tabs);
            select(
              tabs.find((t) => t.path === layout.path)?.path ||
                tabs[0]?.path ||
                "",
            );
            if (tabs.length < layout.tabs.length)
              setError(
                cn
                  ? "部分文件无法恢复，请从目录重新打开。"
                  : "Some tabs could not be restored. Reopen them from the explorer.",
              );
          } catch {
            signal.throwIfAborted();
            setError(
              cn
                ? "无法恢复之前的标签页。"
                : "Previous tabs could not be restored.",
            );
          }
        }
      }
      remember("fq.ssh.last", node);
      remember(storage, next.root);
      setRoot(next.root);
      setFolders(tree);
      setProject(next);
      onConnect(true, layout);
    });
  }
  function toggle(folder: string, refresh = false) {
    if (!project) return;
    if (folders.has(folder) && !refresh) {
      const copy = new Map(folders);
      cache.current.set(folder, folders.get(folder)!);
      if (cache.current.size > 24)
        cache.current.delete(cache.current.keys().next().value!);
      copy.delete(folder);
      setFolders(copy);
      return;
    }
    const cached = cache.current.get(folder);
    if (cached && project.sync && !refresh) {
      setFolders(new Map(folders).set(folder, cached));
      cache.current.delete(folder);
      return;
    }
    if (refresh) cache.current.clear();
    void perform("read", async (signal) => {
      const result = await remoteFiles.list(project.session, folder, signal);
      signal.throwIfAborted();
      setFolders(
        refresh
          ? new Map([["", result.entries]])
          : new Map(folders).set(folder, result.entries),
      );
    });
  }
  async function read(file: string, reload = false) {
    if (!project || busy) return;
    const existing = files.find((f) => f.path === file);
    if (existing && !reload) {
      select(file);
      setError("");
      return true;
    }
    if (existing && existing.original !== existing.source && !discard()) return;
    return perform("read", async (signal) => {
      const before = changes.current;
      const text = await remoteFiles.read(project.session, file, signal);
      signal.throwIfAborted();
      if (reload && changes.current !== before) {
        throw Error(
          cn
            ? "重新加载期间草稿发生变化，已保留草稿。"
            : "Draft changed while reloading. Your edits were kept.",
        );
      }
      const next = { ...text, path: file, original: text.source };
      setFiles((all) =>
        existing
          ? all.map((f) => (f.path === file ? next : f))
          : [...all, next],
      );
      select(file);
    });
  }
  // A native agent can write outside of the editor. Check the visible file
  // on return without discarding edits made during the SSH round trip.
  function syncCurrent() {
    if (!project || !current || busy || agentBusy) return;
    void perform("read", async (signal) => {
      const text = await remoteFiles.read(
        project.session,
        current.path,
        signal,
      );
      signal.throwIfAborted();
      setFiles((all) =>
        all.map((f) => {
          if (
            f.path !== current.path ||
            f.version !== current.version ||
            text.version === f.version
          )
            return f;
          if (f.original !== f.source && f.source !== text.source)
            return { ...f, conflict: true };
          return { ...text, original: text.source, path: f.path };
        }),
      );
    });
  }
  function compareRemote() {
    if (!project || !current || busy) return;
    void perform("read", async (signal) => {
      const text = await remoteFiles.read(project.session, path, signal);
      signal.throwIfAborted();
      setCompare({ ...text, path, original: text.source });
    });
  }
  function downloadDraft(file: Draft) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([file.source], { type: "text/plain;charset=utf-8" }),
    );
    link.download = file.path.split("/").pop() + ".draft.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  function update(file: string, patch: Partial<Draft>) {
    if (patch.source !== undefined) changes.current++;
    setFiles((all) =>
      all.map((f) => (f.path === file ? { ...f, ...patch } : f)),
    );
  }
  function save() {
    if (
      !project ||
      !current ||
      current.original === current.source ||
      current.conflict
    )
      return;
    void perform("save", async () => {
      try {
        const result = await remoteFiles.save(
          project.session,
          path,
          current.source,
          current.version,
        );
        update(path, { version: result.version, original: current.source });
      } catch (e) {
        if (e instanceof RemoteConflict) {
          update(path, { conflict: true });
          return;
        }
        throw e;
      }
    });
  }
  function closeFile() {
    if (!current || busy || (current.source !== current.original && !discard()))
      return;
    const rest = files.filter((f) => f.path !== path);
    setFiles(rest);
    select(rest.at(-1)?.path || "");
    setError("");
  }
  function tree(parent: string, depth = 0): React.ReactNode {
    return folders.get(parent)?.map((entry) => {
      const key = parent ? parent + "/" + entry.name : entry.name;
      const expanded = folders.has(key);
      return (
        <div key={key}>
          <button
            type="button"
            title={key}
            disabled={busy}
            style={{ paddingLeft: 10 + depth * 14 }}
            aria-expanded={entry.directory ? expanded : undefined}
            aria-current={key === path ? "page" : undefined}
            onClick={() => (entry.directory ? toggle(key) : read(key))}
          >
            <UIIcon
              name={
                entry.directory
                  ? "folder"
                  : entry.name.endsWith(".py")
                    ? "code"
                    : "file"
              }
              size={16}
            />
            <span>{entry.name}</span>
            {entry.directory && <UIIcon name="chevron" size={13} />}
          </button>
          {expanded && tree(key, depth + 1)}
        </div>
      );
    });
  }
  if (!project)
    return (
      <Modal layout="flush" className="fq-remote" label={title} onClose={leave}>
        <header>
          <div className="fq-host-icon">
            <UIIcon name="server" size={19} />
          </div>
          <div className="fq-host-heading">
            <h2>{title}</h2>
            <small>
              {cn
                ? "通过 SSH 浏览并编辑节点上的文件"
                : "Browse and edit files on an SSH node"}
            </small>
          </div>
          <CloseButton
            label={cn ? "关闭远程项目" : "Close remote workspace"}
            onClick={leave}
          />
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            open();
          }}
        >
          <label>
            {cn ? "已保存的节点" : "Saved SSH node"}
            <select
              disabled={busy || !nodes.length}
              value={node}
              onChange={(e) => {
                choose(e.target.value);
                setRoot(
                  recall(hostKey(nodes.find((n) => n.id === e.target.value))) ||
                    "~",
                );
              }}
            >
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </label>
          {selectedNode && (
            <code
              className="fq-host-address"
              title={selectedNode.config.ssh_target}
            >
              {selectedNode.config.ssh_target}:{selectedNode.config.ssh_port}
            </code>
          )}
          {selectedNode?.ssh_connected && (
            <div className="fq-ssh-existing">
              <span>
                {cn
                  ? "SSH 已连接 · 空闲时保持"
                  : "SSH connected · stays open when idle"}
              </span>
              {disconnectButton}
            </div>
          )}
          {!busy && !error && !nodes.length && (
            <p>
              {cn
                ? "请先在管理节点中添加 SSH 配置。"
                : "Add an SSH connection in Manage nodes to get started."}
            </p>
          )}
          <label>
            {cn ? "远程目录" : "Remote directory"}
            <input
              disabled={busy}
              spellCheck={false}
              value={root}
              onChange={(e) => setRoot(e.target.value)}
              placeholder="~/projects"
            />
          </label>
          {recall(storage) === root && (
            <label className="fq-restore-choice">
              <input
                type="checkbox"
                checked={restore}
                onChange={(e) => setRestore(e.target.checked)}
              />
              {cn
                ? "恢复标签页、光标与布局"
                : "Restore tabs, cursor and layout"}
            </label>
          )}
          <p className="fq-remote-note">
            <UIIcon name="info" size={15} />
            {cn
              ? "节点需安装 Python 3.7+。打开文件夹不会切换默认计算环境。"
              : "Requires Python 3.7+ on the node. Your default compute environment stays unchanged."}
          </p>
          {error && <p role="alert">{error}</p>}
          {busy && !disconnecting && (
            <p role="status" className="fq-ssh-progress">
              {operation === "nodes"
                ? cn
                  ? "正在读取节点列表…"
                  : "Loading saved nodes…"
                : cn
                  ? "正在连接 SSH 并读取目录…"
                  : "Connecting via SSH and reading the folder…"}
              {slow &&
                (cn
                  ? " 等待时间较长，可取消后重试。"
                  : " Taking longer than usual. You can cancel and retry.")}
            </p>
          )}
          <footer>
            {busy && !disconnecting ? (
              <button
                type="button"
                onClick={operation === "nodes" ? leave : cancel}
              >
                {cn ? "取消连接" : "Cancel connection"}
              </button>
            ) : error && !nodes.length ? (
              <button
                type="button"
                onClick={() => setReloadNodes((n) => n + 1)}
              >
                {cn ? "重试" : "Retry"}
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={setup}>
                {cn ? "管理节点" : "Manage nodes"}
              </button>
            )}
            <button
              className="primary"
              disabled={busy || !node || !root.trim()}
            >
              {busy
                ? cn
                  ? "加载中…"
                  : "Loading…"
                : cn
                  ? "打开文件夹"
                  : "Open folder"}
            </button>
          </footer>
        </form>
      </Modal>
    );

  function knownFiles() {
    const paths = new Set(files.map((f) => f.path));
    for (const [folder, entries] of folders) {
      for (const entry of entries) {
        if (!entry.directory)
          paths.add(folder ? folder + "/" + entry.name : entry.name);
      }
    }
    return Array.from(paths, (path) => ({ path }));
  }

  // Keep the SSH session mounted in the same pane hosts as local projects.
  const { tree: sidebar, editor: center, agent, tools } = hosts;
  if (!sidebar.current || !center.current || !agent.current || !tools.current)
    return null;
  return (
    <>
      {compare && current && compare.path === path && (
        <Modal
          className="fq-remote-compare"
          label={cn ? "比较远端修改" : "Compare remote changes"}
          onClose={() => setCompare(undefined)}
        >
          <header>
            <strong>{path}</strong>
            <CloseButton
              label={tr("Close")}
              onClick={() => setCompare(undefined)}
            />
          </header>
          <CodeDiff
            before={compare.source}
            after={current.source}
            language={path.endsWith(".qasm") ? "qasm" : "python"}
            beforeLabel={cn ? "远端" : "Remote"}
            afterLabel={cn ? "当前草稿" : "Your draft"}
          />
          <p>
            {cn
              ? "保留草稿后仍需手动保存。若远端再次变化，保存将被阻止。"
              : "Keeping your draft does not save it. Saving is blocked if the remote file changes again."}
          </p>
          <footer>
            <button
              onClick={() => {
                if (current.source !== current.original && !discard()) return;
                update(path, {
                  ...compare,
                  conflict: false,
                  unavailable: false,
                });
                setCompare(undefined);
              }}
            >
              {cn ? "使用远端版本" : "Use remote version"}
            </button>
            <button
              className="primary"
              onClick={() => {
                update(path, {
                  version: compare.version,
                  original: compare.source,
                  conflict: false,
                  unavailable: false,
                });
                setCompare(undefined);
              }}
            >
              {cn ? "保留草稿" : "Keep draft"}
            </button>
          </footer>
        </Modal>
      )}
      {finding && !minimized && (
        <QuickOpen
          project={{
            name: cn ? "SSH · 已加载的文件" : "SSH · Loaded files",
            files: knownFiles(),
          }}
          onClose={() => setFinding(false)}
          activePath={path}
          onOpen={read}
          workspaceBusy={busy}
          error={error}
        />
      )}
      {createPortal(
        <div className="fq-ssh-tools" hidden={minimized}>
          <span
            className="fq-ssh-location"
            data-lost={!!health.failures}
            title={
              project.name +
              " · " +
              project.root +
              (cn ? " · 文件同步往返耗时" : " · File sync round trip")
            }
          >
            <UIIcon name="server" size={15} />
            SSH · {project.name}
            {health.failures
              ? health.stopped
                ? cn
                  ? " · 已暂停"
                  : " · Paused"
                : cn
                  ? " · 正在重连"
                  : " · Reconnecting"
              : health.ms !== undefined
                ? " · " + health.ms + " ms"
                : ""}
          </span>
          <div className="fq-panel-switches">
            <button
              aria-label={cn ? "项目侧栏" : "Project sidebar"}
              aria-pressed={!explorerHidden}
              onClick={toggleExplorer}
            >
              <UIIcon name="projectPanel" size={17} />
            </button>
            <button
              aria-label={cn ? "底部面板" : "Bottom panel"}
              aria-pressed={terminalOpen}
              onClick={() => terminalButton.current?.click()}
            >
              <UIIcon name="bottomPanel" size={17} />
            </button>
          </div>
          {project && (
            <button
              className="fq-minimize-ssh"
              aria-label={cn ? "收起远程工作区" : "Minimize remote workspace"}
              title={
                cn
                  ? "收起到顶栏，终端和本机模型授权保持有效"
                  : "Minimize to toolbar. Terminals and local model access stay active."
              }
              disabled={disconnecting || operation === "save"}
              onClick={park}
            >
              <UIIcon name="minus" size={15} />
              {cn ? "返回本地" : "Back to local"}
            </button>
          )}
          {selectedNode?.ssh_connected !== undefined && disconnectButton}
          <CloseButton
            label={cn ? "关闭远程项目" : "Close remote workspace"}
            title={
              cn
                ? "关闭工作区，保留 SSH 主连接"
                : "Close workspace and keep SSH connected"
            }
            onClick={leave}
          />
        </div>,
        tools.current,
      )}
      {createPortal(
        <div
          className="fq-ssh-slot fq-remote fq-remote-work"
          hidden={minimized}
          inert={agentBusy}
        >
          <aside>
            <RemoteTools
              key={project.session}
              session={project.session}
              visible={!minimized && !explorerHidden}
              dirty={dirty || busy || files.some((f) => f.conflict)}
              open={(f) => void read(f)}
              refresh={() => refresh.current()}
              report={setWorking}
            >
              <div>
                <b style={{ flex: 1 }} title={project.root}>
                  {cn ? "远程文件" : "Remote files"}
                </b>
                <button
                  disabled={busy}
                  onClick={() => setFinding(true)}
                  aria-label={tr("Find file")}
                  title={tr("Find file") + " (⌘P / Ctrl+P)"}
                >
                  <UIIcon name="search" size={15} />
                </button>
                <button
                  disabled={busy}
                  aria-label={tr("Refresh")}
                  onClick={() => toggle("", true)}
                >
                  <UIIcon name="refresh" />
                </button>
              </div>
              <code className="fq-ssh-root" title={project.root}>
                {project.root}
              </code>
              <nav>
                {tree("")}
                {!folders.get("")?.length && (
                  <p>{cn ? "空目录" : "Empty directory"}</p>
                )}
              </nav>
              <button
                disabled={busy}
                onClick={() => {
                  if (!confirmLeave()) return;
                  setShells(false);
                  setFileReview(false);
                  setProject(undefined);
                  setReloadNodes((n) => n + 1);
                  onConnect(false);
                  setFiles([]);
                  select("");
                  setError("");
                  setFolders(new Map());
                }}
              >
                {cn ? "切换目录" : "Change folder"}
              </button>
            </RemoteTools>
          </aside>
        </div>,
        sidebar.current,
      )}
      {createPortal(
        <div
          hidden={minimized}
          className="fq-ssh-slot fq-remote fq-remote-work"
          inert={disconnecting}
          onKeyDownCapture={(e) => {
            if (
              (e.target as Element).closest(".fq-shell-panel,.fq-remote-agent")
            )
              return;
            if (
              (e.ctrlKey || e.metaKey) &&
              e.key.toLowerCase() === "s" &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              e.stopPropagation();
              if (!agentBusy) save();
            }
          }}
        >
          <section>
            {current && (
              <>
                <div className="fq-remote-tabs" inert={agentBusy || working}>
                  {files.map((f) => (
                    <button
                      key={f.path}
                      title={f.path}
                      aria-pressed={path === f.path}
                      disabled={busy}
                      onClick={() => read(f.path)}
                    >
                      {f.path.split("/").pop()}
                      {f.original !== f.source ? " •" : ""}
                    </button>
                  ))}
                </div>
                <div className="fq-remote-tools" inert={agentBusy || working}>
                  <span title={path}>{path}</span>
                  {path.endsWith(".py") && (
                    <button
                      disabled={
                        busy ||
                        working ||
                        current.conflict ||
                        current.original !== current.source
                      }
                      title={
                        cn
                          ? "调试已保存的 Python 文件。点击行号左侧或按 F9 设置断点。"
                          : "Debug saved Python file. Click the gutter or press F9 for breakpoints."
                      }
                      onClick={() => {
                        if (
                          window.confirm(
                            cn
                              ? "在远端启动 pdb？将执行已保存的脚本，不使用本地沙箱。"
                              : "Start pdb on the node? This runs the saved script outside the local sandbox.",
                          )
                        )
                          debugRef.current?.({
                            path,
                            version: current.version,
                            lines: breakpoints[path] || [],
                          });
                      }}
                    >
                      <UIIcon name="play" size={14} />
                      {cn ? "调试" : "Debug"}
                    </button>
                  )}
                  <button
                    className="fq-remote-agent-open"
                    disabled={busy}
                    onClick={() => {
                      setFileReview(false);
                      setReview(true);
                    }}
                  >
                    <UIIcon name="code" size={15} />
                    {cn ? "询问 Agent" : "Ask Agent"}
                  </button>
                  <button disabled={busy} onClick={() => read(path, true)}>
                    {cn ? "重新加载" : "Reload"}
                  </button>
                  <button
                    className="primary"
                    disabled={
                      busy ||
                      current.conflict ||
                      current.original === current.source
                    }
                    onClick={save}
                  >
                    <UIIcon name="save" size={14} />
                    {tr("Save")}
                  </button>
                  <CloseButton
                    label={cn ? "关闭文件" : "Close file"}
                    onClick={closeFile}
                  />
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {health.failures > 0 && (
              <p role="status" className="fq-sync-warning">
                {health.stopped
                  ? cn
                    ? "连接已失效，请重新打开目录。"
                    : "Session unavailable. Reopen the folder."
                  : cn
                    ? "连接中断，自动重试中。草稿已保留。"
                    : "Connection interrupted. Retrying automatically. Drafts kept."}
                {!health.stopped && (
                  <button onClick={() => refresh.current()}>
                    {cn ? "立即重试" : "Retry now"}
                  </button>
                )}
                <small>{health.reason}</small>
              </p>
            )}
            {current?.conflict && (
              <p role="alert">
                {current.unavailable
                  ? cn
                    ? "远端文件无法读取，已保留当前内容。"
                    : "Remote file unavailable. Editor contents retained."
                  : cn
                    ? "远端文件已更改，已阻止覆盖。可先下载草稿，再重新加载文件。"
                    : "Remote file changed. Save blocked. Download your draft before reloading."}{" "}
                {!current.unavailable && (
                  <button disabled={busy} onClick={compareRemote}>
                    {cn ? "比较差异" : "Compare changes"}
                  </button>
                )}
                <button onClick={() => downloadDraft(current)}>
                  {cn ? "下载草稿" : "Download draft"}
                </button>
              </p>
            )}
            <div className="fq-remote-code" inert={agentBusy || working}>
              {!current ? (
                <div className="fq-remote-empty">
                  <UIIcon name="folder" size={28} />
                  <strong>
                    {project.root.split("/").filter(Boolean).pop() ||
                      project.root}
                  </strong>
                  <p>
                    {cn
                      ? "从左侧打开文件，或在下方启动节点 Agent。"
                      : "Open a file from the sidebar or start an agent below."}
                  </p>
                </div>
              ) : fallback ? (
                <textarea
                  aria-label="Remote code editor"
                  spellCheck={false}
                  value={current.source}
                  onChange={(e) => update(path, { source: e.target.value })}
                />
              ) : (
                <MonacoSource
                  key={path}
                  options={options}
                  askTab={async () => ""}
                  symbols={[]}
                  changed={[]}
                  reviewing={false}
                  source={current.source}
                  language={
                    path.endsWith(".py")
                      ? "python"
                      : path.endsWith(".qasm")
                        ? "qasm"
                        : "plaintext"
                  }
                  issues={[]}
                  change={(source) => update(path, { source })}
                  remotePython={
                    project.developer_tools && path.endsWith(".py")
                      ? {
                          session: project.session,
                          path,
                          lines: breakpoints[path] || [],
                          toggle: (line) =>
                            setBreakpoints((all) => {
                              const rows = all[path] || [];
                              return {
                                ...all,
                                [path]: rows.includes(line)
                                  ? rows.filter((l) => l !== line)
                                  : [...rows, line].slice(-64),
                              };
                            }),
                          go: async (target) => {
                            jump.current = target;
                            if (!(await read(target.path))) jump.current = null;
                          },
                          ready: (locate) => {
                            const target = jump.current;
                            if (target?.path === path) {
                              locate(target);
                              jump.current = null;
                            }
                          },
                          error: setError,
                        }
                      : undefined
                  }
                  initialOffset={cursor.current[path]}
                  select={(start) => {
                    cursor.current[path] = start;
                  }}
                  save={save}
                  handle={editor}
                  fallback={() => setFallback(true)}
                />
              )}
            </div>
            <RemoteTerminal
              debugRef={debugRef}
              storageKey={layoutKey}
              toggleRef={terminalButton}
              reportOpen={setTerminalOpen}
              empty={!current}
              privileged={project.privileged}
              syncCurrent={syncCurrent}
              folder={project.name + " · " + project.root}
              session={project.session}
              minimized={minimized}
              reportActivity={reportActivity}
              report={setShells}
            />
            <footer role="status">
              {busy
                ? cn
                  ? "正在访问远程节点…"
                  : "Contacting remote node…"
                : current
                  ? current.original !== current.source
                    ? cn
                      ? "未保存"
                      : "Unsaved"
                    : cn
                      ? "已保存"
                      : "Saved"
                  : "SSH"}{" "}
              · {cn ? "远程工作区" : "Remote workspace"}
              {operation === "read" && (
                <button onClick={cancel}>
                  {cn ? "取消读取" : "Cancel request"}
                </button>
              )}
              {operation === "save" &&
                slow &&
                (cn ? "正在确认保存结果…" : "Waiting for save confirmation…")}
              <span>
                {project.sync
                  ? cn
                    ? "自动同步 · UTF-8"
                    : "Auto-sync · UTF-8"
                  : shells
                    ? cn
                      ? "收起 Agent 终端以刷新当前文件"
                      : "Collapse agent terminal to refresh file"
                    : "UTF-8  ·  1 MiB max"}
              </span>
            </footer>
          </section>
        </div>,
        center.current,
      )}
      {createPortal(
        <div className="fq-ssh-slot" hidden={minimized || !review} inert={busy}>
          <div className="fq-chat-mount" hidden={fileReview && !!current}>
            <SSHChat
              {...chatConfig}
              key={project.session}
              scope={JSON.stringify([
                node,
                selectedNode?.config.ssh_target,
                selectedNode?.config.ssh_port,
                project.root,
              ])}
              project={{
                ...project,
                entries: folders.get("") ?? project.entries,
              }}
              current={path}
              close={() => setReview(false)}
              review={current ? () => setFileReview(true) : undefined}
              dirty={(name) =>
                files.some(
                  (f) =>
                    f.path === name && (f.conflict || f.original !== f.source),
                )
              }
              reportBusy={setAgentBusy}
              updated={(name, text) =>
                update(name, {
                  ...text,
                  original: text.source,
                  conflict: false,
                })
              }
              refresh={async (paths) => {
                const foldersToLoad = new Set([""]);
                for (const file of paths ?? []) {
                  const parent = file.split("/").slice(0, -1).join("/");
                  if (folders.has(parent)) foldersToLoad.add(parent);
                }
                for (const folder of foldersToLoad) {
                  const { entries } = await remoteFiles.list(
                    project.session,
                    folder,
                  );
                  setFolders((old) =>
                    old.has(folder) ? new Map(old).set(folder, entries) : old,
                  );
                }
                if (!current || paths) return;
                const live = await remoteFiles.read(
                  project.session,
                  current.path,
                );
                setFiles((list) =>
                  list.map((f) =>
                    f.path !== current.path || live.version === f.version
                      ? f
                      : f.source !== f.original
                        ? { ...f, conflict: true }
                        : { ...live, path: f.path, original: live.source },
                  ),
                );
              }}
            />
          </div>
          {fileReview && current && (
            <button
              className="fq-review-back"
              disabled={agentBusy}
              onClick={() => setFileReview(false)}
            >
              {cn ? "← 返回对话" : "← Back to chat"}
            </button>
          )}
          {fileReview && current && (
            <RemoteAgent
              key={current.path}
              project={project}
              file={current}
              files={files}
              reportBusy={setAgentBusy}
              close={() => setFileReview(false)}
              update={(patch) => update(current.path, patch)}
            />
          )}
        </div>,
        agent.current,
      )}
    </>
  );
}
