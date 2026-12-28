import type { BackendResource } from "../../../../packages/sdk/index.d.ts";

export const startupMessages = {
  workspace: ["Cannot load the Agent workspace.", "无法读取 Agent 工作区。"],
  offline: ["Agent service is offline.", "Agent 服务未连接。"],
  timeout: ["Agent check timed out.", "Agent 环境检查超时。"],
  incompatible: ["Update the Agent service and restart it.", "请更新并重启 Agent 服务。"],
  missing: ["No Agent backend is installed.", "没有已安装的 Agent 后端。"],
  unavailable: ["This Agent is unavailable.", "当前 Agent 不可用。"],
  provider: ["Set up a model provider to start.", "请先配置模型供应商。"],
  occupied: ["This chat is open in another client.", "此会话正由其他客户端使用。"],
  resume: ["Could not resume this chat.", "无法恢复此会话。"],
  start: ["Could not start this chat.", "无法启动会话。"],
} as const;

export type StartupIssue = keyof typeof startupMessages;

export function needsProvider(
  backend: BackendResource,
  provider?: { available: boolean; ready: boolean },
) {
  const { auth, loginInSession } = backend.detection;
  if (loginInSession || provider?.ready) return false;
  return auth === "missing" ||
    (backend.id === "dsh" && auth !== "ok" && provider?.available === true);
}
