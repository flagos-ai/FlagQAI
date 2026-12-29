import type {
  ExecutionProfile,
  ExecutionSelection,
} from "../state/execution-profile";
import type { ComputeHealth } from "../state/compute-backend";
import type {
  CompiledProgram,
  QuantumJob,
} from "../contracts/quantum-workspace";

async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(
    path,
    body === undefined
      ? { cache: "no-store", signal }
      : {
          signal,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (body === undefined && path.startsWith("/api/jobs/") && (response.status >= 500 || response.status === 429))
    throw new TypeError("Job service temporarily unavailable.");
  let result;
  try {
    result = await response.json();
  } catch {
    signal?.throwIfAborted();
    throw Error("The local computation service returned an invalid response.");
  }
  if (!response.ok) throw Error(result.error || "Computation request failed.");
  return result;
}
export type ComputeConfig = {
  transport: "local" | "ssh";
  local_python: string;
  remote_python: string;
  ssh_target: string;
  ssh_port: number;
  ssh_identity?: string;
};
export type ComputeSelection = { config: ComputeConfig; revision: number };
export type ComputeNode = { ssh_connected?: boolean; id: string; name: string; config: ComputeConfig };
export type NodeRegistry = ComputeSelection & {
  nodes: ComputeNode[];
  active_node: string | null;
  node_revision: number;
  selected_node?: string | null;
};
export type ComputeDiscovery = {
  interpreters: {path:string; version:string; state:"candidate"|"base"|"missing"}[];
  repair_available:boolean;
};
export const quantumAPI = {
  sshHosts: (signal: AbortSignal) => request<{hosts:{alias:string;port:number}[]}>("/api/compute-environment/hosts", {}, signal),
  discoverCompute: (config:ComputeConfig,signal:AbortSignal) => request<ComputeDiscovery>("/api/compute-environment/discover",config,signal),
  repairCompute: (config:ComputeConfig,signal:AbortSignal) => request<ComputeDiscovery>("/api/compute-environment/repair",{config,confirmed:true},signal),
  computeNodes: (signal?: AbortSignal) => request<NodeRegistry>("/api/compute-environment/nodes", undefined, signal),
  editNodes: (data: {
    action: "save" | "delete";
    node_revision: number;
    node_id?: string;
    config?: ComputeConfig;
    name?: string;
  }) => request<NodeRegistry>("/api/compute-environment/nodes", data),
  executionProfile: () => request<ExecutionSelection>("/api/execution-profile"),
  checkExecutionCapabilities: () =>
    request<ExecutionSelection>("/api/execution-profile/check", {}),
  activateExecutionProfile: (data: {
    profile: ExecutionProfile;
    expected_revision: number;
    environment_revision: number;
  }) => request<ExecutionSelection>("/api/execution-profile/activate", data),

  computeEnvironment: () =>
    request<ComputeSelection>("/api/compute-environment"),
  checkComputeEnvironment: (config: ComputeConfig, signal?: AbortSignal) =>
    request<{
      check_id: string;
      runtime: {
        python: string;
        sdk_version?: string;
        pytorch?: string;
        synth_supported?: boolean;
      };
    }>("/api/compute-environment/check", config, signal),
  activateComputeEnvironment: (data: {
    config: ComputeConfig;
    expected_revision: number;
    node_revision?: number;
    node_id?: string;
    name?: string;
    check_id: string;
  }) => request<ComputeSelection>("/api/compute-environment/activate", data),
  health: () => request<ComputeHealth>("/api/health"),
  compile: (source: string) =>
    request<CompiledProgram>("/api/compile", { source }),
  job: (id: string, signal?: AbortSignal) =>
    request<QuantumJob>("/api/jobs/" + encodeURIComponent(id), undefined, signal),
  jobs: () => request<QuantumJob[]>("/api/jobs"),
  submit: (source: string, shots: number, seed: number, name: string) =>
    request<QuantumJob>("/api/jobs", { source, shots, seed, name }),
};
