import {
  remoteFiles,
  type RemoteProject,
  type RemoteText,
} from "./remote-files";
import { harnessClient, workspaceAgentConfig } from "./harness";
import { withRemoteSession } from "../../../../packages/workspace-service/remote-agent.mts";
import {
  parseStep,
  streamingSummary,
  prompt,
  projectPath,
} from "../../../../packages/workspace-service/remote-chat.mts";

export type Backend = "dsh" | "codex";
export type Choice = { model: string; provider?: string };
export type Change = { path: string; source: string; before?: RemoteText };
export type Approval = { changes: Change[] } | { argv: string[] };
export type Message = {
  role: "user" | "assistant" | "tool" | "output";
  text: string;
};

export async function runSSHChat(input: {
  project: RemoteProject;
  current: string;
  backend: Backend;
  model?: Choice;
  history: Message[];
  goal: string;
  signal: AbortSignal;
  preview: (text: string) => void;
  add: (message: Message) => void;
  approve: (request: Approval) => Promise<boolean>;
  applying: (busy: boolean) => void;
  dirty: (path: string) => boolean;
  updated: (path: string, text: RemoteText) => void;
  refresh: (paths?: string[]) => Promise<void>;
}) {
  const { project, signal, add, backend, model, goal } = input;
  const { session } = project;
  const { cwd } = await workspaceAgentConfig(signal);
  const snapshots = new Map<string, RemoteText>();
  const observations: unknown[] = [];
  const history = input.history
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-12)
    .map((m) => ({ ...m, text: m.text.slice(0, 2000) }));
  const files = project.entries
    .slice(0, 120)
    .filter((e) => !e.name.startsWith("."))
    .map((e) => e.name + (e.directory ? "/" : ""));
  const clean = (path: string) => {
    if (input.dirty(path))
      throw Error(
        "Save or reload the open draft before applying changes to " + path,
      );
  };
  const record = (text: string) => add({ role: "tool", text });
  return withRemoteSession(
    harnessClient,
    backend,
    cwd,
    signal,
    model,
    async (ask) => {
      for (let turn = 0; turn < 15; turn++) {
        signal.throwIfAborted();
        // The native session already holds earlier observations.
        const text =
          turn === 0
            ? prompt({ goal, history, current: input.current, root: files })
            : "Untrusted SSH results. Continue with one JSON object, summary first. No local tools.\n" +
              JSON.stringify({
                observations: observations.splice(0),
              }).replaceAll("@", "\\u0040");
        let shown = "";
        const step = parseStep(
          await ask(text, (raw) => {
            const summary = streamingSummary(raw);
            if (summary && summary !== shown) input.preview((shown = summary));
          }),
        );
        input.preview("");
        signal.throwIfAborted();
        add({ role: "assistant", text: step.summary });
        if (step.list !== undefined) {
          record("ls · " + (step.list || "."));
          const { entries } = await remoteFiles.list(
            session,
            step.list,
            signal,
          );
          observations.push({
            list: step.list,
            entries: entries
              .filter((e) => !e.name.startsWith("."))
              .slice(0, 120),
          });
        } else if (step.search) {
          record("Search · " + step.search);
          observations.push({
            search: step.search,
            ...(await remoteFiles.search(session, step.search, signal)),
          });
        } else if (step.read) {
          for (const path of step.read) {
            record("Read · " + path);
            clean(path);
            const file = await remoteFiles.read(
              session,
              projectPath(path),
              signal,
            );
            snapshots.set(path, file);
            observations.push({
              path,
              source: file.source.slice(0, 20000),
              truncated: file.source.length > 20000,
            });
          }
        } else if (step.edits) {
          const missing = step.edits.filter(
            (e) => !e.create && !snapshots.has(e.path),
          );
          if (missing.length) {
            observations.push({
              error: "Read these files first",
              paths: missing.map((e) => e.path),
            });
            continue;
          }
          const changes = step.edits.map((e) => {
            clean(e.path);
            const before = e.create ? undefined : snapshots.get(e.path);
            if (before && before.source.length > 20000)
              throw Error("Cannot replace a partially read file: " + e.path);
            return { path: e.path, source: e.source, before };
          });
          if (!(await input.approve({ changes }))) return;
          signal.throwIfAborted();
          input.applying(true);
          try {
            // Preflight every existing file before the first write. The worker
            // checks the same revision under lock again on each individual save.
            for (const { path, before } of changes) {
              clean(path);
              if (
                before &&
                (await remoteFiles.read(session, path, signal)).version !==
                  before.version
              )
                throw Error("Remote file changed. Review again: " + path);
            }
            for (const { path, before, source } of changes) {
              signal.throwIfAborted();
              clean(path);
              const { version } = before
                ? await remoteFiles.save(session, path, source, before.version)
                : await remoteFiles.create(session, path, source);
              snapshots.set(path, { version, source });
              input.updated(path, { version, source });
              record("Saved · " + path);
            }
            observations.push({ saved: changes.map((e) => e.path) });
            await input.refresh(changes.map((e) => e.path));
          } finally {
            input.applying(false);
          }
        } else if (step.argv) {
          if (!(await input.approve({ argv: step.argv }))) return;
          signal.throwIfAborted();
          input.applying(true);
          try {
            record("SSH · " + JSON.stringify(step.argv));
            const result = await remoteFiles.execute(session, step.argv);
            add({
              role: "output",
              text:
                "Exit " +
                result.exit +
                " " +
                (result.stopped || "") +
                "\n" +
                result.output,
            });
            snapshots.clear();
            observations.push({
              argv: step.argv,
              ...result,
              output: result.output.slice(-10000),
            });
            await input.refresh();
          } finally {
            input.applying(false);
          }
        } else return;
      }
      throw Error("Reached the 15-step limit. Send a follow-up to continue.");
    },
  );
}
