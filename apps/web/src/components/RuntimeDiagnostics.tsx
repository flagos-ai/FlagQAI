import { useDecision } from "./DecisionDialog";
import { useEffect, useState } from "react";
import { harnessClient } from "../api/harness";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { useLocale } from "./Locale";

import {
  installLocalRuntime,
  runtimeReport,
  type Report,
} from "../api/runtime";

export function RuntimeDiagnostics({
  close,
  open,
  reconnect,
  backendId,
}: {
  backendId: string;
  close: () => void;
  open: (target: "agent" | "compute") => void;
  reconnect?: () => void;
}) {
  const { chinese: cn } = useLocale();
  const { ask, decision } = useDecision();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const [install, setInstall] = useState<"busy" | "failed" | "done">();
  async function setup(revision: number) {
    if (
      !(await ask({
        title: t("Install local runtime", "安装本地运行环境"),
        action: t("Install", "安装"),
        message: t(
          "Download Python 3.12 and CPU PyTorch 2.13.0 using uv, install the host SDK in a new workspace environment, and run an 8-shot test? This may use several GB. Success switches future runs to local compute. Existing environments are kept.",
          "使用 uv 下载 Python 3.12 和 CPU 版 PyTorch 2.13.0，在新的工作区环境中安装本机提供的 SDK，并运行 8 次采样测试？这可能占用数 GB 空间。成功后新任务将切换到本地运行，原环境会保留。",
        ),
      }))
    )
      return;
    setInstall("busy");
    try {
      await installLocalRuntime(revision);
      window.dispatchEvent(new Event("fq-compute-environment-changed"));
      setInstall("done");
    } catch {
      setInstall("failed");
    } finally {
      refresh((v) => v + 1);
    }
  }
  const [revision, refresh] = useState(0);
  const [report, setReport] = useState<Report | null>();
  const [installed, setInstalled] = useState<boolean>();
  const [provider, setProvider] = useState<boolean | null>();
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const timeout = setTimeout(() => controller.abort(), 8000);
    let live = true;
    setReport(undefined);
    setProvider(undefined);
    setInstalled(undefined);
    async function check() {
      try {
        const data = await runtimeReport(signal);
        if (!live) return;
        setReport(data);
        if (data.agent === "ready") {
          try {
            const backends = await harnessClient.listBackends({ signal });
            if (!live) return;
            const backend = backends.find(item => item.id === backendId);
            setInstalled(!!backend?.detection.installed);
            if (!backend?.detection.installed) return;
            if (backend.detection.auth === "ok") {
              setProvider(true);
              return;
            }
            const state = await harnessClient.listProviders({ backendId, signal });
            if (live) setProvider(state.available ? state.ready : null);
          } catch {
            if (live) setProvider(null);
          }
        }
      } catch {
        if (live) setReport(null);
      } finally {
        clearTimeout(timeout);
      }
    }
    void check();
    return () => {
      live = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [revision, backendId]);

  const title = t("Runtime diagnostics", "运行环境诊断");
  const row = (label: string, detail: string, ok?: boolean) => (
    <div className="fq-runtime-row">
      <strong>{label}</strong>
      <span className={ok === false ? "needs-action" : ""}>{detail}</span>
    </div>
  );
  const ready = report?.agent === "ready";
  function agentDetail(data: Report) {
    if (ready) {
      if (data.mode === "installed")
        return t("Ready · installed CLI", "就绪 · 已安装的 CLI");
      if (data.mode === "source")
        return t("Ready · source build", "就绪 · 源码构建");
      return t("Ready · existing service", "就绪 · 已有服务");
    }
    if (data.agent === "incompatible" || data.mode === "incompatible")
      return t(
        "Protocol mismatch. Update the CLI and restart.",
        "协议不匹配，请更新 CLI 并重启。",
      );
    if (data.agent === "invalid")
      return t(
        "Check the Agent port (FQ_HARNESS_PORT).",
        "请检查 Agent 端口 FQ_HARNESS_PORT。",
      );
    if (data.agent === "no-backend")
      return t(
        "No backend registered. Check the CLI setup.",
        "缺少后端，请检查 CLI 配置。",
      );
    if (data.mode === "disabled")
      return t(
        "Editor only. Restart without --no-agent.",
        "仅编辑模式。请去掉 --no-agent 后重启。",
      );
    if (data.mode === "node")
      return t(
        "Install Node.js 24+ and restart.",
        "请安装 Node.js 24 以上版本并重启。",
      );
    if (["missing", "invalid-install"].includes(data.mode))
      return (
        t("Build the CLI and restart", "请构建 CLI 后重启") +
        " · pnpm cli:install && pnpm cli:build"
      );
    return t(
      "Offline. Check again or restart the Agent service.",
      "尚未连接。请重新检查或重启 Agent 服务。",
    );
  }
  const checking = t("Checking…", "检查中…");
  const unknown = t("Check unavailable", "暂时无法检查");
  const low = report?.freeMiB != null && report.freeMiB < 1024;
  return (
    <Modal
      className="fq-pref-dialog"
      label={title}
      onClose={close}
      layout="flush"
    >
      {decision}
      <header>
        <h2>{title}</h2>
        <CloseButton label={t("Close", "关闭")} onClick={close} />
      </header>
      <div className="fq-pref-body fq-runtime">
        <div role="status">
          {report === undefined ? (
            checking
          ) : !report ? (
            t(
              "Cannot reach the workspace. Check the local server.",
              "无法连接工作台，请检查本地服务。",
            )
          ) : (
            <>
              {row(t("Agent service", "Agent 服务"), agentDetail(report), ready)}
              {row(
                backendId === "dsh" ? "DSH" : backendId,
                installed === false
                  ? t("Backend unavailable", "后端不可用")
                  : !ready
                  ? t("Waiting for Agent", "等待 Agent 连接")
                  : provider === undefined
                    ? checking
                    : provider === null
                      ? unknown
                      : provider
                        ? t("Configured", "已配置")
                        : t(
                            "Choose a provider and model",
                            "请选择供应商和模型",
                          ),
                installed === false ? false : provider ?? undefined,
              )}
              {row(
                t("Compute", "计算环境"),
                report.compute === "ssh"
                  ? report.sshConfigured
                    ? t(
                        "SSH · verify access in Compute",
                        "SSH · 请在计算环境中检查连接",
                      )
                    : t(
                        "Choose an SSH host or local Python",
                        "请选择 SSH 主机或本地 Python",
                      )
                  : install === "done"
                    ? t("Local environment verified", "本地环境已验证")
                    : report.localSdkAtStartup == null
                      ? t("Local · check Python", "本地 · 请检查 Python")
                      : report.localSdkAtStartup
                        ? t(
                            "Local SDK detected at startup",
                            "启动时已检测到本地 SDK",
                          )
                        : t(
                            "FlagQuantum or PyTorch missing at startup. Select another Python environment.",
                            "启动时缺少 FlagQuantum 或 PyTorch，请选择其他 Python 环境。",
                          ),
              )}
              {row(
                t("Free space", "可用空间"),
                report.freeMiB === null
                  ? unknown
                  : report.freeMiB +
                      " MiB" +
                      (low
                        ? t(
                            " · Free space before installing",
                            " · 安装前请清理空间",
                          )
                        : ""),
                !low,
              )}
            </>
          )}
        </div>
        <div role="status">
          {install === "busy" && (
            <p>
              {t(
                "Installing and checking local compute. Closing this dialog will not cancel setup.",
                "正在安装并检查本地环境，关闭窗口不会取消安装。",
              )}
            </p>
          )}
          {install === "failed" && (
            <p>
              {t(
                "Could not confirm installation. Check the active environment, SDK, network and free space.",
                "无法确认安装结果，请检查当前环境、SDK、网络和磁盘空间。",
              )}
            </p>
          )}
          {report?.install === "bundle" && (
            <p>
              {t(
                "For local installation, the host needs a trusted SDK folder (FQ_COMPUTE_SDK_ROOT).",
                "本地安装需要服务端指定可信 SDK 目录（FQ_COMPUTE_SDK_ROOT）。",
              )}
            </p>
          )}
          {report?.install === "uv" && (
            <p>{t("Local installation requires uv.", "本地安装需要 uv。")}</p>
          )}
          {report?.install === "disk" && (
            <p>
              {t(
                "Local installation needs at least 3 GiB free.",
                "本地安装至少需要 3 GiB 可用空间。",
              )}
            </p>
          )}
        </div>
        <div className="fq-runtime-actions">
          {report?.install === "available" &&
            report.revision !== undefined &&
            install !== "done" && (
              <button
                disabled={install === "busy"}
                onClick={() => void setup(report.revision!)}
              >
                {t("Install local environment", "安装本地环境")}
              </button>
            )}
          <button
            disabled={report === undefined}
            onClick={() => refresh((v) => v + 1)}
          >
            {t("Check again", "重新检查")}
          </button>
          {ready && installed && provider !== false && reconnect && (
            <button onClick={reconnect}>
              {t("Connect Agent", "连接 Agent")}
            </button>
          )}
          {ready && (
            <button onClick={() => open("agent")}>
              {t("Configure model", "配置模型")}
            </button>
          )}
          <button onClick={() => open("compute")}>
            {t("Compute environment", "计算环境")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
