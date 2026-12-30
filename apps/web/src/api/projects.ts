import type { ProjectFile, ProjectInfo } from "../state/project-workspace";
import type { ExperimentImport } from "../contracts/quantum-workspace";
import type { PythonRun } from "./python-runs";
async function request<T>(
  path: string,
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/projects" + path, {
    signal,
    ...(data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }),
  });
  const value = await response.json();
  if (!response.ok)
    throw Error(
      value.error || "Project request failed; your draft is retained.",
    );
  return value;
}
export type FileOperation = {
  action: "move" | "trash" | "restore";
  path: string;
  target?: string;
  expected_revision: string;
  token?: string;
};
export type DirectoryPage = {
  version: string;
  files: (NonNullable<ProjectInfo["files"]>[number] | NonNullable<ProjectInfo["documents"]>[number])[];
  folders: string[];
  total: number;
  offset?: number;
  errors: string[];
};
export const projectsAPI = {
  browse: (id: string, folder: string, q: string, limit: number, version: string, signal: AbortSignal, offset = 0, reveal = "") =>
    request<DirectoryPage | {version: string}>("/" + id + "/browse?" +
      new URLSearchParams({folder, q, limit:String(limit), version, offset:String(offset), reveal}), undefined, signal),
  names: (id: string, folder?: string, signal?: AbortSignal) =>
    request<{paths: string[]; errors?: string[]}>("/" + id + "/browse?" +
      new URLSearchParams({names: folder === undefined ? "1" : "local", folder:folder ?? ""}), undefined, signal),
  document: (id: string, path: string, signal?: AbortSignal) =>
    request<ProjectFile>("/" + encodeURIComponent(id) + "/document?path=" + encodeURIComponent(path), undefined, signal),
  pollDocument: (id: string, path: string, revision: string, signal: AbortSignal) =>
    request<ProjectFile | {revision: string}>("/" + encodeURIComponent(id) + "/document?" +
      new URLSearchParams({path,revision}), undefined, signal),
  createDocument: (id: string, path: string, source: string) =>
    request<ProjectFile>("/" + encodeURIComponent(id) + "/document", {path, source, create:true}),
  saveDocument: (id: string, path: string, source: string, revision: string) =>
    request<ProjectFile>("/" + encodeURIComponent(id) + "/document", {path, source, expected_revision:revision}),
  searchFiles: (id: string, paths: string[], signal?: AbortSignal, bounded = false) =>
    request<{ files: ProjectFile[]; skipped: string[] }>(
      "/" + encodeURIComponent(id) + "/search-files", { paths, documents:true, bounded }, signal,
    ),
  createFolder: (id: string, path: string) =>
    request<{path: string}>("/" + encodeURIComponent(id) + "/file-action", { action: "mkdir", path }),
  trash: (id: string, signal: AbortSignal) =>
    request<{ files: { path: string; revision: string; token: string }[] }>(
      "/" + encodeURIComponent(id) + "/file-action",
      { action: "list" },
      signal,
    ),
  changeFile: (id: string, data: FileOperation) =>
    request<{ file?: ProjectFile; token?: string }>(
      "/" + encodeURIComponent(id) + "/file-action",
      data,
    ),
  checkNotebook: (id: string, signal?: AbortSignal) =>
    request<NotebookEnvironment>("/notebook/check", { id }, signal),
  notebook: (id: string, requestId: string) =>
    request<{ project: ProjectInfo; file: ProjectFile }>("/notebook", {
      id,
      request_id: requestId,
    }),
  list: () => request<{ workspace_root: string; projects: ProjectInfo[] }>(""),
  pickFolder: (path: string, signal: AbortSignal) =>
    request<{ path?: string | null; outside?: boolean }>(
      "/pick-folder",
      { path },
      signal,
    ),
  folders: (path: string, signal: AbortSignal) =>
    request<{ folders: string[]; truncated: boolean; nativePicker?: boolean }>(
      "/folders?path=" + encodeURIComponent(path),
      undefined,
      signal,
    ),
  open: (path: string, create = false, signal?: AbortSignal) =>
    request<ProjectInfo>(
      "",
      {
        path,
        create,
        ...(create ? { exclusive: true } : {}),
      },
      signal,
    ),
  tree: (id: string, signal?: AbortSignal) =>
    request<ProjectInfo>("/" + id, undefined, signal),
  read: (id: string, path: string, signal?: AbortSignal, editor = false) =>
    request<ProjectFile>(
      "/" + id + "/file?path=" + encodeURIComponent(path) + (editor ? "&editor=1" : ""),
      undefined,
      signal,
    ),
  pollSource: (id: string, path: string, revision: string, signal: AbortSignal) =>
    request<ProjectFile | {revision: string}>("/" + id + "/file?" +
      new URLSearchParams({path, revision}), undefined, signal),
  save: (id: string, path: string, source: string, revision?: string) =>
    request<ProjectFile>("/" + id + "/file", {
      path,
      source,
      expected_revision: revision,
    }),
  run: (id: string, entry: string, source: string, revision: string) =>
    request<PythonRun>("/" + id + "/run", {
      entry,
      source,
      expected_revision: revision,
    }),
  artifact: (id: string, path: string) =>
    request<ExperimentImport>("/" + id + "/artifact", { path }),
};

export type NotebookEnvironment = {
  status: "ready" | "sdk_incompatible" | "missing_dependencies" | "unavailable";
  environment_revision: number;
  transport: string;
  timeout_seconds: number;
  source_hash: string;
  runtime?: { sdk_version?: string; python?: string };
  incompatible_sdk?: { name: string; detail: string }[];
  missing_dependencies?: { name: string; detail: string }[];
  notes: string[];
  error?: string;
  preparation: {
    commands: string;
    guidance: string;
    unmapped_imports: string[];
  };
};

export type ProjectTask = {
  repairs?: number;
  project: string;
  id: string;
  status:
    | "running"
    | "review"
    | "applied"
    | "undone"
    | "cancelled"
    | "failed"
    | "discarded";
  goal: string;
  backend: string;
  model?: { provider: string; model: string };
  entry: string;
  events: string[];
  tests?: boolean;
  checks?: {
    attempt: number;
    passed: boolean;
    diagnostic: string;
    files: string[];
  }[];
  stamps?: number[];
  stream?: string;
  partial?: boolean;
  checking?: boolean;
  resumable?: boolean;
  verified_selection?: string;
  error?: string;
  changes: {
    path: string;
    before: string | null;
    ranges?: [number, number, number, number][];
    after: string;
  }[];
  accepted?: string[];
};
export function taskRequest(
  project: string,
  action: string,
  body: object = {},
) {
  return request<{
    task: ProjectTask | null;
    files?: (ProjectFile & { expected: string })[];
  }>("/" + encodeURIComponent(project) + "/task", { ...body, action });
}
