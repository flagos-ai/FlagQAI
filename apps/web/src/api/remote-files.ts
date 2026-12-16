export type Entry = { name: string; directory: boolean };
export type RemoteProject = {
  sync?: boolean;
  developer_tools?:boolean;
  session: string;
  name: string;
  root: string;
  privileged?: boolean;
  entries: Entry[];
};
export type RemoteText = { source: string; version: string };
export class RemoteConflict extends Error {}
async function request<T>(
  data: { action: string; [key: string]: unknown },
  cancel?: AbortSignal,
): Promise<T> {
  // Leave room for the server's 25s SSH deadline, including the response body.
  const timeout = AbortSignal.timeout(data.action === "exec" ? 135000 : 30000);
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
  try {
    const res = await fetch("/api/remote-files", {
      signal,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const body = await res.json();
    signal.throwIfAborted();
    if (res.status === 409) throw new RemoteConflict(body.error);
    if (!res.ok) throw new Error(body.error || "Remote file request failed.");
    return body;
  } catch (error) {
    if (signal.reason?.name !== "TimeoutError") throw error;
    if (data.action === "save" || data.action === "create")
      throw Error(
        "Save timed out. Verify the remote file before retrying. Your draft is still open.",
      );
    if (data.action === "run" || data.action === "exec")
      throw Error("Command timed out. Check the node before running it again.");
    throw Error("SSH request timed out. Check your connection and retry.");
  }
}
export type RemoteResult = {
  exit: number;
  output: string;
  stopped: string | null;
};
export const remoteFiles = {
  search: (session: string, query: string, signal: AbortSignal) =>
    request<{ matches: string[]; partial: boolean }>(
      { action: "search", session, path: "", query },
      signal,
    ),
  create: (session: string, path: string, source: string) =>
    request<{ version: string }>({ action: "create", session, path, source }),
  execute: (session: string, argv: string[]) =>
    request<RemoteResult>({ action: "exec", session, path: "", argv }),
  disconnect: (node_id: string) =>
    request<{ disconnected: boolean }>({ action: "disconnect", node_id }),
  run: (session: string, path: string, version: string, argv: string[]) =>
    request<RemoteResult>({ action: "run", session, path, version, argv }),
  open: (node_id: string, root: string, signal?: AbortSignal) =>
    request<RemoteProject>({ action: "open", node_id, root }, signal),
  list: (session: string, path: string, signal?: AbortSignal) =>
    request<{ entries: Entry[] }>({ action: "list", session, path }, signal),
  read: (session: string, path: string, signal?: AbortSignal) =>
    request<RemoteText>({ action: "read", session, path }, signal),
  save: (session: string, path: string, source: string, version: string) =>
    request<{ version: string }>({
      action: "save",
      session,
      path,
      source,
      version,
    }),
};

export function syncRemote(
  session: string,
  files: Record<string, string>,
  folders: Record<string, string>,
  signal: AbortSignal,
) {
  return request<{
    files: ((RemoteText | { error: string }) & { path: string })[];
    folders: (({ entries: Entry[]; version: string } | { error: string }) & {
      path: string;
    })[];
    partial?: boolean;
  }>({ session, action: "sync", files, folders, path: "" }, signal);
}

export type RemoteGit = {
  branch: string;
  branches: string[];
  changes: { path: string; status: string }[];
  partial: boolean;
};
export type PortPair = { local: number; remote: number };
export type HostStats = {
  cpu?: number;
  memory?: [number, number];
  disk: [number, number];
  gpus: { name: string; used: number; total: number; load: number }[];
  services: { name: string; port: number }[];
};
export const remoteTools = {
  git: (
    session: string,
    method: string,
    data: {
      path?: string;
      branch?: string;
      message?: string;
      staged?: boolean;
    } = {},
  ) =>
    request<RemoteGit>({ action: "git", session, path: "", method, ...data }),
  diff: (session: string, path: string, staged: boolean) =>
    request<{ diff: string }>({
      action: "git",
      method: "diff",
      path,
      session,
      staged,
    }),
  metrics: (session: string, signal?: AbortSignal) =>
    request<HostStats>({ action: "metrics", session, path: "" }, signal),
  ports: (session: string, method: string, pair?: PortPair) =>
    request<{ ports: PortPair[] }>({
      action: "ports",
      session,
      path: "",
      method,
      ...pair,
    }),
  python: (
    session: string,
    path: string,
    method: string,
    source: string,
    line: number,
    column: number,
    signal?: AbortSignal,
  ) =>
    request<{
      line?: number;
      column?: number;
      message?: string;
      path?: string;
      items?: { name: string; detail: string }[];
      text?: string;
    }>(
      { action: "python", session, path, method, source, line, column },
      signal,
    ),
};
