import { useId, useEffect, useState, useRef } from "react";
import {
  quantumAPI,
  type ComputeConfig,
  type ComputeDiscovery,
  type NodeRegistry,
} from "../api/quantum-workspace";
import type { useComputeBackend } from "../hooks/useComputeBackend";
import { parseSSHCommand } from "../state/ssh-command";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { UIIcon } from "./UIIcon";
import { useLocale } from "./Locale";

function environmentName(path: string) {
  const parts = path.split("/");
  const base = parts.at(-2) === "bin" ? parts.at(-3) : parts.at(-2);
  if (!base || base === "usr") return path;
  return base.startsWith("sdk-") ? "FlagQAI · " + base : base;
}

function NodeField({
  label,
  value,
  onChange,
  onBlur,
  placeholder,
  command = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  command?: boolean;
}) {
  const id = useId();
  return (
    <div className="fq-node-field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        rows={1}
        spellCheck={false}
        title={value}
        value={value}
        placeholder={placeholder}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onChange={(e) =>
          onChange(e.target.value.replace(/[\r\n]+/g, command ? " " : ""))
        }
      />
    </div>
  );
}

function NodeError({ message, remote }: { message: string; remote: boolean }) {
  const { chinese: cn } = useLocale();
  const missing = message.match(
    /ModuleNotFoundError: No module named ['"]([\w.]+)['"]/,
  )?.[1];
  const incompatible = message.includes(
    "module 'flagquantum' has no attribute",
  );
  const python = remote
    ? cn
      ? "远程 Python"
      : "Remote Python"
    : cn
      ? "本地 Python"
      : "Local Python";
  let summary = message;
  if (missing)
    summary = cn
      ? python +
        " 缺少 " +
        missing +
        "。请选择已安装该模块的解释器，然后重新检测。"
      : python +
        " cannot import " +
        missing +
        ". Choose an interpreter with this module installed and check again.";
  else if (incompatible)
    summary = cn
      ? python + " 中的 FlagQuantum 版本不兼容。请选择支持所需接口的 SDK。"
      : python +
        " has an incompatible FlagQuantum SDK. Select an interpreter with the required API.";
  else if (
    message.includes("Traceback") ||
    message.startsWith("Environment check failed.")
  )
    summary =
      message
        .split("\n")
        .filter(Boolean)
        .at(-1)
        ?.replace(
          /^Environment check failed\. Check SSH access, the Python path and installed FlagQuantum dependencies\. /,
          "",
        ) || message;
  return (
    <div role="alert" className="fq-node-error">
      <UIIcon name="warning" size={16} />
      <div>
        {summary}
        {summary !== message && (
          <details>
            <summary>{cn ? "查看诊断信息" : "Show diagnostics"}</summary>
            <pre>{message}</pre>
          </details>
        )}
      </div>
    </div>
  );
}

function resolve(config: ComputeConfig) {
  if (config.transport === "local") return config;
  const ssh = parseSSHCommand(config.ssh_target, config.ssh_port);
  return {
    ...config,
    ssh_target: ssh.target,
    ssh_port: ssh.port,
    ssh_identity: ssh.command ? ssh.identity : config.ssh_identity || "",
  };
}
export function ComputeEnvironment({
  onRemote,
  backend,
  open,
  setOpen,
}: {
  onRemote: (node: string) => void;
  backend: ReturnType<typeof useComputeBackend>;
  open: boolean;
  setOpen: (value: boolean) => void;
}) {
  const { chinese: cn, t: tr } = useLocale();
  const [registry, setRegistry] = useState<NodeRegistry>();
  const [id, setId] = useState<string>();
  const [name, setName] = useState("");
  const [config, setConfig] = useState<ComputeConfig>();
  const checking = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [check, setCheck] =
    useState<Awaited<ReturnType<typeof quantumAPI.checkComputeEnvironment>>>();
  const [reload, setReload] = useState(0);
  const remote = config?.transport === "ssh";
  const [hosts, setHosts] = useState<{ alias: string; port: number }[]>([]);
  const [options, setOptions] = useState<ComputeDiscovery>();
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!open || id || !remote) return;
    const lookup = new AbortController();
    quantumAPI
      .sshHosts(lookup.signal)
      .then((data) => {
        if (!lookup.signal.aborted) setHosts(data.hosts);
      })
      .catch(() => setHosts([]));
    return () => lookup.abort();
  }, [open, id, remote]);
  function clear() {
    setCheck(undefined);
    setError("");
    setNotice("");
  }
  function select(list: NodeRegistry, key?: string | null) {
    const node = list.nodes.find((n) => n.id === key);
    setOptions(undefined);
    setId(node?.id);
    setName(node?.name || "");
    setConfig(
      node?.config || {
        ...list.nodes.find((n) => n.id === "local")!.config,
        transport: "ssh",
        ssh_target: "",
        ssh_identity: "",
        ssh_port: 22,
        remote_python: "python3",
      },
    );
    clear();
  }
  useEffect(() => {
    let live = true;
    const lookup = new AbortController();
    if (open) {
      setBusy("load");
      setConfig(undefined);
      clear();
    }
    quantumAPI
      .computeNodes(
        AbortSignal.any([lookup.signal, AbortSignal.timeout(10000)]),
      )
      .then((list) => {
        if (!live) return;
        setRegistry(list);
        if (open) select(list, list.active_node || "local");
      })
      .catch((e) => {
        if (live && open) {
          setRegistry(undefined);
          setError(e.message);
        }
      })
      .finally(() => {
        if (live) setBusy("");
      });
    return () => {
      live = false;
      lookup.abort();
      checking.current?.abort();
    };
  }, [open, reload]);
  // Reconcile the header after another window switches nodes, without replacing a draft.
  useEffect(() => {
    if (open) return;
    const refresh = () => {
      setReload((value) => value + 1);
      backend.refresh();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [open, backend.refresh]);
  const active = registry?.nodes.find((n) => n.id === registry.active_node);
  const savedNode = registry?.nodes.find((n) => n.id === id);
  const current = !!id && id === registry?.active_node;
  const changed =
    !!savedNode &&
    (name !== savedNode.name ||
      JSON.stringify(config) !== JSON.stringify(savedNode.config));
  function edit(change: Partial<ComputeConfig>) {
    if (
      change.ssh_target !== undefined ||
      change.ssh_port !== undefined ||
      change.ssh_identity !== undefined
    )
      setOptions(undefined);
    setConfig((c) => c && { ...c, ...change });
    clear();
  }
  const selected = options?.interpreters.find(
    (x) => x.path === config?.remote_python,
  );
  const canRepair = selected?.state === "base" && options?.repair_available;
  const cancellable = ["discover", "connect", "check"].includes(busy);
  async function perform(
    action:
      | "save"
      | "delete"
      | "check"
      | "activate"
      | "discover"
      | "connect"
      | "repair",
  ) {
    if (!config || !registry) return;
    if (
      action === "delete" &&
      !window.confirm(
        cn
          ? "从列表移除此节点？远程文件不受影响。"
          : "Remove this node from the list? Remote files are unaffected.",
      )
    )
      return;
    if (
      action === "repair" &&
      (!canRepair ||
        !window.confirm(
          cn
            ? "在 " +
                config.ssh_target +
                " 的 ~/.local/share/flagqai/compute 下安装独立 SDK？使用 " +
                config.remote_python +
                "，不修改原环境。安装后仅检测，不自动切换。"
            : "Install a separate SDK under ~/.local/share/flagqai/compute on " +
                config.ssh_target +
                " using " +
                config.remote_python +
                "? The original environment stays unchanged. This checks the result without switching.",
        ))
    )
      return;
    const probe = ["check", "connect", "discover", "repair"].includes(action)
      ? new AbortController()
      : null;
    checking.current = probe;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      let resolved = action === "delete" ? config : resolve(config);
      let receipt = check;
      if (probe) {
        setCheck(undefined);
        const signal = probe.signal;
        const bounded = (ms: number) =>
          AbortSignal.any([signal, AbortSignal.timeout(ms)]);
        const start = performance.now();
        if (
          action === "discover" ||
          action === "repair" ||
          (action === "connect" &&
            ["", "python", "python3"].includes(resolved.remote_python))
        ) {
          const repairing = action === "repair";
          if (!repairing) setBusy("discover");
          const report = repairing
            ? await quantumAPI.repairCompute(resolved, bounded(85000))
            : await quantumAPI.discoverCompute(resolved, bounded(40000));
          signal.throwIfAborted();
          setOptions(report);
          const candidate = report.interpreters[0];
          if (!candidate)
            throw Error(
              cn
                ? "未发现 Python，请手动填写路径。"
                : "No Python found. Enter its path manually.",
            );
          resolved = { ...resolved, remote_python: candidate.path };
          setConfig(resolved);
          if (candidate.state === "missing")
            throw Error(
              cn
                ? "需要包含 PyTorch 和 NumPy 的 Python。"
                : "Choose a Python with PyTorch and NumPy.",
            );
          if (candidate.state === "base") {
            if (!report.repair_available)
              throw Error(
                cn
                  ? "未找到兼容 SDK，服务端未配置安装包。"
                  : "No compatible SDK found. The service has no SDK bundle configured.",
              );
            return;
          }
          if (action === "discover") {
            setNotice(
              cn
                ? "已选择候选解释器，连接时将验证。"
                : "Python selected. Connect to verify it.",
            );
            return;
          }
          if (!repairing) setBusy("connect");
        }
        receipt = await quantumAPI.checkComputeEnvironment(
          resolved,
          bounded(35000),
        );
        signal.throwIfAborted();
        setElapsed(Math.round(performance.now() - start));
        setConfig(resolved);
        setCheck(receipt);
        if (action !== "connect") return;

        setBusy("activate");
      }
      const data = {
        node_revision: registry.node_revision,
        node_id: id,
        name: name.trim() || resolved.ssh_target,
        config: resolved,
      };
      if ((action === "activate" || action === "connect") && receipt) {
        await quantumAPI.activateComputeEnvironment({
          ...data,
          expected_revision: registry.revision,
          check_id: receipt.check_id,
        });
        backend.refresh();
        window.dispatchEvent(new Event("fq-compute-environment-changed"));
        setOpen(false);
      } else if (action === "save" || action === "delete") {
        const list = await quantumAPI.editNodes({ ...data, action });
        setRegistry(list);
        select(list, list.selected_node || "local");
        setNotice(
          action === "save"
            ? cn
              ? "节点已保存，当前计算环境未改变。"
              : "Node saved. The active environment is unchanged."
            : cn
              ? "已移除节点。"
              : "Node removed.",
        );
      }
    } catch (e) {
      if (probe?.signal.aborted) return;
      setCheck(undefined);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (checking.current === probe) {
        checking.current = null;
        setBusy("");
      }
    }
  }
  function close() {
    if (!busy || busy === "load" || cancellable) {
      checking.current?.abort();
      setOpen(false);
    }
  }
  const localPath = config && (
    <NodeField
      label={
        remote
          ? cn
            ? "本地归档读取器 Python"
            : "Local archive reader Python"
          : cn
            ? "Python 解释器"
            : "Python executable"
      }
      value={config.local_python}
      onChange={(value) => edit({ local_python: value })}
    />
  );
  const label =
    !registry && !backend.info
      ? cn
        ? "计算环境"
        : "Compute"
      : registry?.active_node === null ||
          (!registry && backend.info?.configured === false)
        ? cn
          ? "配置计算环境"
          : "Set up compute"
        : (active?.config.transport ??
              backend.info?.transport.toLowerCase()) === "ssh"
          ? "SSH · " +
            (active?.config.transport === "ssh"
              ? active.name
              : cn
                ? "远程"
                : "Remote")
          : tr("Local");
  return (
    <>
      <button
        className="fq-compute-trigger"
        onClick={() => setOpen(true)}
        title={label}
        aria-label={tr("Choose compute environment")}
      >
        <span aria-hidden="true">◉</span>{" "}
        <span className="fq-node-label">{label}</span>{" "}
        <span aria-hidden="true">⌄</span>
      </button>
      {open && (
        <Modal
          className="fq-compute-dialog fq-nodes"
          layout="flush"
          label={tr("Compute environment")}
          onClose={close}
        >
          <header>
            <h2>
              <UIIcon name="server" size={19} />
              {tr("Compute environment")}
            </h2>
            <CloseButton
              label={tr("Close compute environment")}
              onClick={close}
            />
          </header>
          <div className="fq-node-content">
            <aside>
              <h3>{cn ? "计算节点" : "Nodes"}</h3>
              {registry?.nodes.map((n) => (
                <button
                  key={n.id}
                  disabled={!!busy}
                  aria-pressed={id === n.id}
                  title={
                    n.id === "local"
                      ? tr("Local")
                      : n.name +
                        " · " +
                        n.config.ssh_target +
                        ":" +
                        n.config.ssh_port
                  }
                  onClick={() => id !== n.id && select(registry, n.id)}
                >
                  <UIIcon
                    name={n.id === "local" ? "terminal" : "server"}
                    size={17}
                  />{" "}
                  <span>
                    <b>{n.id === "local" ? tr("Local") : n.name}</b>
                    <small>
                      {n.id === "local"
                        ? cn
                          ? "本机服务"
                          : "Web service"
                        : n.config.ssh_target.split("@").pop() +
                          ":" +
                          n.config.ssh_port}
                    </small>
                  </span>
                  {n.id === registry.active_node && (
                    <em>{cn ? "使用中" : "Active"}</em>
                  )}
                </button>
              ))}
              <button
                className="fq-node-add"
                disabled={!!busy || !registry}
                aria-pressed={!!config && !id}
                onClick={() => registry && (id || !config) && select(registry)}
              >
                <UIIcon name="plus" size={15} />
                {cn ? "添加 SSH 节点" : "Add SSH node"}
              </button>
            </aside>
            <div className="fq-node-form" key={id}>
              {config && (
                <fieldset disabled={!!busy}>
                  <div className="fq-node-heading">
                    <h3>
                      {remote
                        ? id
                          ? cn
                            ? "SSH 连接"
                            : "SSH connection"
                          : cn
                            ? "新建 SSH 节点"
                            : "New SSH node"
                        : cn
                          ? "本地运行环境"
                          : "Local runtime"}
                    </h3>
                    {remote && id && !current && (
                      <button
                        className="fq-node-delete"
                        aria-label={tr("Delete")}
                        title={tr("Delete")}
                        disabled={!!busy}
                        onClick={() => perform("delete")}
                      >
                        <UIIcon name="trash" size={15} />
                      </button>
                    )}
                    {remote && id && (
                      <button
                        title={
                          changed
                            ? cn
                              ? "请先保存节点"
                              : "Save changes first"
                            : undefined
                        }
                        disabled={!!busy || changed}
                        onClick={() => {
                          setOpen(false);
                          onRemote(id);
                        }}
                      >
                        <UIIcon name="folder" size={15} />
                        {tr("Open remote folder")}
                      </button>
                    )}
                  </div>
                  {remote ? (
                    <>
                      <div className="fq-node-pair">
                        <label>
                          {cn ? "节点名称" : "Node name"}
                          <input
                            value={name}
                            onChange={(e) => {
                              setName(e.target.value);
                              setNotice("");
                            }}
                            placeholder={
                              cn ? "默认使用主机名" : "Defaults to host"
                            }
                          />
                        </label>
                        <label>
                          {cn ? "SSH 端口" : "SSH port"}
                          <input
                            type="number"
                            min={1}
                            max={65535}
                            value={config.ssh_port || ""}
                            onChange={(e) =>
                              edit({ ssh_port: Number(e.target.value) })
                            }
                          />
                        </label>
                      </div>
                      {!id && hosts.length > 0 && (
                        <label>
                          {cn ? "SSH 配置" : "SSH config"}
                          <select
                            value=""
                            onChange={(e) => {
                              const host = hosts.find(
                                (x) => x.alias === e.target.value,
                              );
                              if (host)
                                edit({
                                  ssh_target: host.alias,
                                  ssh_port: host.port,
                                  ssh_identity: "",
                                  remote_python: "python3",
                                });
                            }}
                          >
                            <option value="">
                              {cn
                                ? "从 ~/.ssh/config 选择"
                                : "Choose from ~/.ssh/config"}
                            </option>
                            {hosts.map((h) => (
                              <option key={h.alias} value={h.alias}>
                                {h.alias} · {h.port}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <NodeField
                        label={
                          cn ? "SSH 命令或主机别名" : "SSH command or host"
                        }
                        value={config.ssh_target}
                        onChange={(value) => edit({ ssh_target: value })}
                        command
                        onBlur={() => {
                          if (/^ssh\s/.test(config.ssh_target.trim())) {
                            try {
                              edit(resolve(config));
                            } catch {
                              /* Keep incomplete commands editable. */
                            }
                          }
                        }}
                        placeholder="ssh -p 22 user@host"
                      />
                      <div className="fq-python-picker">
                        <div>
                          {options && (
                            <label>
                              {cn
                                ? "已发现的解释器"
                                : "Discovered interpreters"}
                              <select
                                title={selected?.path}
                                value={selected?.path || ""}
                                onChange={(e) =>
                                  edit({ remote_python: e.target.value })
                                }
                              >
                                <option disabled value="">
                                  {cn ? "自定义路径" : "Custom path"}
                                </option>
                                {options.interpreters.map((x) => (
                                  <option
                                    key={x.path}
                                    value={x.path}
                                    title={x.path}
                                  >
                                    {environmentName(x.path)} · Python{" "}
                                    {x.version} ·{" "}
                                    {x.state === "candidate"
                                      ? "SDK"
                                      : x.state === "base"
                                        ? "PyTorch"
                                        : cn
                                          ? "缺少依赖"
                                          : "Missing dependencies"}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          <NodeField
                            label={
                              cn
                                ? "远程 Python 解释器"
                                : "Remote Python executable"
                            }
                            value={config.remote_python}
                            onChange={(value) => edit({ remote_python: value })}
                          />
                        </div>
                        <button
                          disabled={!config.ssh_target.trim()}
                          onClick={() => perform("discover")}
                        >
                          <UIIcon name="search" size={14} />
                          {cn ? "查找 Python" : "Find Python"}
                        </button>
                      </div>
                      {selected && selected.state !== "candidate" && (
                        <div className="fq-node-scope">
                          <p>
                            {selected.state === "missing"
                              ? cn
                                ? "需要 PyTorch 和 NumPy"
                                : "Requires PyTorch and NumPy"
                              : cn
                                ? "未检测到兼容的 FlagQuantum SDK"
                                : "No compatible FlagQuantum SDK found"}
                          </p>
                          {canRepair && (
                            <button onClick={() => perform("repair")}>
                              {cn ? "修复环境" : "Repair SDK"}
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <p>
                      {tr("Local means the machine hosting this Web service.")}
                    </p>
                  )}
                  {remote ? (
                    <details>
                      <summary>
                        <UIIcon name="chevron" size={15} />
                        {cn ? "高级设置" : "Advanced settings"}
                        <small>
                          {cn
                            ? "身份文件与本地 Python"
                            : "Identity file & local Python"}
                        </small>
                      </summary>
                      <NodeField
                        label={
                          cn
                            ? "服务端私钥路径（可选）"
                            : "Identity file on Web service machine"
                        }
                        value={config.ssh_identity || ""}
                        onChange={(value) => edit({ ssh_identity: value })}
                        placeholder="~/.ssh/id_ed25519"
                      />
                      <p>
                        {cn
                          ? "使用服务端的 SSH 配置和已知主机。支持 -p、-l、-i，别名请指定端口。"
                          : "Uses SSH config and known hosts on the service machine. Supports -p, -l and -i. Set the port for aliases."}
                      </p>
                      {localPath}
                    </details>
                  ) : (
                    localPath
                  )}
                  {remote && (
                    <p className="fq-node-security">
                      <UIIcon name="lock" size={14} />
                      {cn
                        ? "请勿粘贴密码或私钥。远程任务不使用本地沙箱。"
                        : "Never paste passwords or private keys. Remote runs bypass the local sandbox."}
                    </p>
                  )}
                  <div className="fq-node-scope">
                    <UIIcon name="info" size={16} />
                    <p>
                      {cn
                        ? "仅影响之后的 Python 和电路任务，文件与 Agent 保持不变。"
                        : "Switching affects future Python and circuit runs only. Files and Agent stay in place."}
                    </p>
                  </div>
                </fieldset>
              )}
              {!config && !busy && (
                <button onClick={() => setReload((x) => x + 1)}>
                  {tr("Retry")}
                </button>
              )}
            </div>
          </div>
          {error && <NodeError key={error} message={error} remote={remote} />}
          <footer>
            {error ? null : check && !busy ? (
              <div className="fq-compute-checked" role="status">
                <strong>{cn ? "环境就绪" : "Environment ready"}</strong> ·{" "}
                {(elapsed / 1000).toFixed(1)} s · Python {check.runtime.python}{" "}
                · FlagQuantum {check.runtime.sdk_version || "✓"}
                {check.runtime.pytorch && " · PyTorch " + check.runtime.pytorch}
                <p>
                  {cn
                    ? "电路执行和归档读写通过。"
                    : "Circuit and archive checks passed."}{" "}
                  {check.runtime.synth_supported !== undefined &&
                    (check.runtime.synth_supported
                      ? cn
                        ? "支持综合。"
                        : "Synthesis available."
                      : cn
                        ? "不支持综合。"
                        : "Synthesis unavailable.")}
                </p>
              </div>
            ) : (
              <p
                role="status"
                className={busy ? "pending" : notice ? "saved" : ""}
              >
                {busy
                  ? busy === "discover"
                    ? cn
                      ? "正在查找远程 Python…"
                      : "Finding remote interpreters…"
                    : busy === "repair"
                      ? cn
                        ? "正在安装并验证 SDK…"
                        : "Installing and verifying SDK…"
                      : busy === "activate"
                        ? cn
                          ? "正在启用…"
                          : "Activating…"
                        : busy === "check" || busy === "connect"
                          ? cn
                            ? "正在检测连接和量子运行环境…"
                            : "Checking connection and SDK…"
                          : cn
                            ? "处理中…"
                            : "Working…"
                  : notice ||
                    (remote && !current && !changed
                      ? cn
                        ? "连接前自动检测，成功后切换计算环境。"
                        : "Connect checks Python and switches compute on success."
                      : "") ||
                    (changed
                      ? cn
                        ? "有未保存的修改"
                        : "Unsaved changes"
                      : cn
                        ? "检测通过后即可启用"
                        : "Check before activating")}
              </p>
            )}
            <div className="fq-node-actions">
              {remote && !current && (!id || changed) && (
                <button
                  disabled={!!busy || (!!id && !changed)}
                  onClick={() => perform("save")}
                >
                  {cn ? "保存节点" : "Save node"}
                </button>
              )}
              {cancellable ? (
                <button
                  onClick={() => {
                    checking.current?.abort();
                    checking.current = null;
                    setBusy("");
                  }}
                >
                  {cn ? "取消检测" : "Cancel check"}
                </button>
              ) : (
                <button
                  className={!check && (!remote || current) ? "primary" : ""}
                  disabled={!!busy || !config}
                  onClick={() => perform("check")}
                >
                  {cn ? "检测环境" : "Check environment"}
                </button>
              )}
              {remote && !current && !check ? (
                !cancellable && (
                  <button
                    className="primary"
                    disabled={!!busy || !config?.ssh_target.trim()}
                    onClick={() => perform("connect")}
                  >
                    {cn ? "连接计算环境" : "Connect"}
                  </button>
                )
              ) : (
                <button
                  className={check ? "primary" : "fq-node-await-check"}
                  disabled={!!busy || !check}
                  onClick={() => perform("activate")}
                >
                  {cn ? "启用环境" : "Use environment"}
                </button>
              )}
            </div>
          </footer>
        </Modal>
      )}
    </>
  );
}
