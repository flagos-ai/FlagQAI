export type Report = {
  revision?: number;
  install?: "uv" | "disk" | "bundle" | "available" | "unavailable";
  agent: "ready" | "offline" | "incompatible" | "invalid" | "no-backend";
  mode: string;
  freeMiB: number | null;
  compute: "local" | "ssh";
  sshConfigured: boolean;
  localSdkAtStartup: boolean | null;
};

export async function installLocalRuntime(revision: number) {
  const response = await fetch("/api/runtime/local-setup", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-FlagQAI-Workspace": "local-setup",
    },
    body: JSON.stringify({ confirmed: true, revision }),
  });
  if (!response.ok || !(await response.json()).ok) throw Error();
}

export async function runtimeReport(signal: AbortSignal): Promise<Report> {
  const response = await fetch("/api/runtime", {
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw Error();
  const data: Report = await response.json();
  return data;
}
