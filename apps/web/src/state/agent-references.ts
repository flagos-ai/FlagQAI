import { parser } from "@lezer/python";
import type { AgentAttachment } from "./agent-attachments";
import type { SourceDoc } from "./project-index";
import type { PythonRun } from "../api/python-runs";
import type { ProjectInfo } from "./project-workspace";

export type ContextOption = AgentAttachment & {
  label?: string;
  runId?: string;
  folder?: SourceDoc[];
  unread?: string[];
};
const functions = new WeakMap<SourceDoc, AgentAttachment[]>();
function symbols(doc: SourceDoc) {
  const cached = functions.get(doc);
  if (cached) return cached;
  const results: AgentAttachment[] = [];
  parser.parse(doc.source).iterate({
    enter(ref) {
      if (ref.name !== "FunctionDefinition") return;
      const n = ref.node;
      const id = n.getChild("VariableName");
      if (!id) return;
      const start =
        n.parent?.name === "DecoratedStatement" ? n.parent.from : n.from;
      const line = doc.source.slice(0, start).split("\n").length;
      const source = doc.source.slice(start, n.to).trimEnd();
      results.push({
        id: "function:" + doc.id + ":" + start,
        name:
          doc.source.slice(id.from, id.to) + "() · " + doc.name + ":" + line,
        kind: "model",
        language: "python",
        source,
        selection: {
          startLine: line,
          endLine: line + source.split("\n").length - 1,
        },
      });
    },
  });
  functions.set(doc, results);
  return results;
}
export function contextOptions(
  docs: SourceDoc[],
  activeId: string,
  project: ProjectInfo | undefined,
  runs: PythonRun[],
  files?: string[],
) {
  const folders = new Map<string, SourceDoc[]>();
  const result: ContextOption[] = [];
  const paths = new Map(
    (
      files ??
      project?.files?.filter((f) => f.kind === "source").map((f) => f.path) ??
      []
    ).map((path) => ["project:" + project?.id + ":" + path, path]),
  );
  const loaded = new Map<string, SourceDoc>();
  for (const d of docs) {
    const local = !!project && d.projectId === project.id;
    if (!local && d.id !== activeId) continue;
    const path = local ? paths.get(d.id) : undefined;
    if (path) loaded.set(path, { ...d, name: path });
    if (d.python)
      for (const symbol of symbols(d))
        result.push({
          ...symbol,
          label: "Function",
          name: path
            ? symbol.name.replace(" · " + d.name + ":", " · " + path + ":")
            : symbol.name,
        });
  }
  const missing = new Map<string, string[]>();
  for (const path of paths.values()) {
    for (
      let pos = path.indexOf("/");
      pos !== -1;
      pos = path.indexOf("/", pos + 1)
    ) {
      const name = path.slice(0, pos + 1);
      if (!folders.has(name)) folders.set(name, []);
      const doc = loaded.get(path);
      if (doc) folders.get(name)!.push(doc);
      else {
        if (!missing.has(name)) missing.set(name, []);
        missing.get(name)!.push(path);
      }
    }
  }
  for (const [path, folder] of folders) {
    const unread = missing.get(path);
    const count = folder.length + (unread?.length ?? 0);
    result.push({
      id: "folder:" + project!.id + ":" + path,
      kind: "folder",
      source: "",
      name: path + " · " + count + (count === 1 ? " file" : " files"),
      unread,
      truncated: project?.truncated || !!project?.errors?.length,
      label: "Folder",
      folder,
    });
  }
  for (const run of runs) {
    if (!["completed", "failed", "timed_out", "cancelled"].includes(run.status))
      continue;
    result.push({
      id: "run:" + run.id,
      kind: "result",
      label: "Python run",
      runId: run.id,
      name: run.name + " · " + run.status + " · " + run.id.slice(0, 8),
      source: "",
    });
  }
  return result;
}
export function folderSnapshot(item: ContextOption): AgentAttachment {
  const { folder, unread, label, ...snapshot } = item;
  let source = "";
  for (const doc of folder ?? []) {
    source += "--- " + doc.name + " ---\n" + doc.source + "\n";
    if (source.length > 16000) break;
  }
  return {
    ...snapshot,
    source: source.slice(0, 16000),
    truncated: !!item.truncated || !!unread?.length || source.length > 16000,
  };
}
export function runSnapshot(
  item: ContextOption,
  run: PythonRun,
): AgentAttachment {
  if (item.runId !== run.id) throw Error("Run changed. Choose it again.");
  const output = run.logs.map((l) => "[" + l.stream + "] " + l.text).join("");
  return {
    id: item.id,
    name: item.name,
    kind: "result",
    source: JSON.stringify(
      {
        id: run.id,
        status: run.status,
        entry: run.project?.entry,
        exitCode: run.exit_code,
        error: run.error?.slice(0, 800),
        output: output.slice(-6500),
      },
      null,
      2,
    ),
    truncated: run.truncated || output.length > 6500,
  };
}
