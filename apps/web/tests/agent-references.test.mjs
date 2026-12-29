import test from "node:test";
import assert from "node:assert/strict";
import {
  contextOptions,
  folderSnapshot,
  runSnapshot,
} from "../src/state/agent-references.ts";
import {
  attachmentMessage,
  restoreAttachments,
} from "../src/state/agent-attachments.ts";
import { splitWorkspaceContext } from "../src/state/agent-view.ts";
import { liveTools } from "../src/state/agent-activity.ts";
const project = { id: "a", files: [{ path: "src/lib.py", kind: "source" }] };
const doc = {
  id: "project:a:src/lib.py",
  name: "lib.py",
  source: "# def fake():\n@cached\ndef square(x):\n    return x*x\n\nother=4",
  python: true,
  projectId: "a",
};
test("references use bounded local snapshots and real Python definitions", () => {
  const refs = contextOptions(
    [doc, { ...doc, id: "foreign", projectId: "b" }],
    doc.id,
    project,
    [],
  );
  assert.equal(refs.length, 2);
  assert.equal(refs[0].source, "@cached\ndef square(x):\n    return x*x");
  assert.equal(refs[0].selection.startLine, 2);
  const folder = folderSnapshot(refs[1]);
  assert.match(folder.source, /src\/lib.py/);
  assert.deepEqual(restoreAttachments(JSON.stringify([folder])), [folder]);
  assert.equal(
    splitWorkspaceContext(attachmentMessage("read", [folder])).text,
    "read",
  );
  assert.equal(
    folderSnapshot({
      ...refs[1],
      folder: [{ ...doc, source: "a".repeat(18000) }],
    }).source.length,
    16000,
  );
});
test("run references include only selected output, never the program or credentials from the environment", () => {
  const run = {
    id: "abc",
    status: "failed",
    name: "run",
    logs: [{ stream: "stderr", text: "missing variable" }],
    source: "not requested",
    environment: { key: "hidden" },
  };
  const [item] = contextOptions([], "", undefined, [run]);
  const attachment = runSnapshot(item, run);
  assert.throws(() => runSnapshot(item, { ...run, id: "wrong" }));
  assert.match(attachment.source, /missing variable/);
  assert.doesNotMatch(attachment.source, /hidden|not requested/);
  assert.equal(
    splitWorkspaceContext(attachmentMessage("check", [attachment])).text,
    "check",
  );
});
test("live tools surface concurrent reads, edits and commands without dumping full arguments", () => {
  const row = (name, status, args) => ({
    tool: { name, status, callId: name, argsFull: JSON.stringify(args) },
  });
  const tools = liveTools([
    row("Read", "running", { file_path: "lib.py" }),
    row("Edit", "error", { path: "script.py", text: "private" }),
    row("Command", "running", { command: "python tests/check.py --extra" }),
  ]);
  assert.deepEqual(
    tools.map((t) => [t.label, t.target, t.state]),
    [
      ["Edit", "script.py", "failed"],
      ["Read", "lib.py", "running"],
      ["Run", "tests/check.py", "running"],
    ],
  );
});

test("mixed folders keep drafts, bound snapshots and omit unread paths from the payload", () => {
  const paths = ["src/lib.py", "src/ui/view.ts", "src/ui/notes.md"];
  const view = {
    id: "project:a:src/ui/view.ts",
    projectId: "a",
    name: "view.ts",
    python: false,
    source: "const draft = 7;",
  };
  const options = contextOptions([doc, view], doc.id, project, [], paths);
  const child = options.find((r) => r.name.startsWith("src/ui/"));
  const parent = options.find((r) => r.name.startsWith("src/ ·"));
  assert.deepEqual(child.unread, ["src/ui/notes.md"]);
  assert.equal(parent.folder.length, 2);
  const snap = folderSnapshot(child);
  assert.equal(snap.truncated, true);
  const message = attachmentMessage("look", [snap]);
  assert.match(message, /const draft/);
  assert.doesNotMatch(message, /notes.md|def square/);
  const file = attachmentMessage("look", [
    {
      id: view.id,
      source: view.source,
      kind: "model",
      name: view.name,
      documentFormat: "TypeScript",
    },
  ]);
  assert.match(file, /"format":"TypeScript"/);
  assert.doesNotMatch(file, /OpenQASM/);
});
