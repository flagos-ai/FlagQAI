import { test, expect } from "@playwright/test";
import { mkdir, mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
test("review Git, save multiple drafts, and restore a project with version protection", async ({
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), "flagqai-scm-")),
    repo = join(root, "code");
  const script = fileURLToPath(
    new URL("../../../packages/quantum-workspace/serve.py", import.meta.url),
  );
  await mkdir(repo);
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  const a = join(repo, "bell.py"),
    b = join(repo, "check.py");
  await writeFile(a, "value = 1\n");
  await writeFile(b, "value = 2\n");
  git("add", "bell.py", "check.py");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=user@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "initial",
  );
  const child = spawn("python3", ["-B", script], {
    env: {
      ...process.env,
      FQ_PORT: "0",
      FQ_DATABASE_PATH: join(root, "state", "jobs.db"),
      FQ_AGENT_CWD: root,
      FQ_COMPUTE_TRANSPORT: "local",
      FQ_HARNESS_PORT: "1",
      FQ_EXTERNAL_AGENT_PORT: "2",
    },
  });
  child.stderr.on("data", (buf) => {
    if (buf.toString().includes("Error"))
      console.log(buf.toString().slice(-300));
  });
  try {
    const [output] = await Promise.race([
      once(child.stdout, "data"),
      once(child, "exit").then(() => {
        throw Error("startup failed");
      }),
    ]);
    const base = output.toString().trim().split(" ").at(-1);
    const res = await page.request.post(base + "/api/projects", {
      data: { path: "code" },
    });
    expect(res.ok()).toBe(true);
    const project = await res.json();
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          "fq-react-workspace-v1",
          JSON.stringify({
            project,
            source: "x = 1",
            name: "Scratch",
            language: "python",
          }),
        ),
      project,
    );
    await page.goto(base + "/#model");
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const panel = page.getByRole("dialog", { name: "Source control" });
    const action = (name) => panel.getByRole("button", { name, exact: true });
    const open = async () => btn("Source control").click();
    await open();
    await action("Checkpoints · 0").click();
    await page.getByLabel("Checkpoint name").fill("Initial project");
    await action("Create checkpoint").click();
    await expect(action("Checkpoints · 1")).toBeEnabled();
    await action("Close source control").click();
    const editor = page.getByLabel("Quantum model code editor", {
      exact: true,
    });
    for (const [path, n] of [
      ["bell.py", 3],
      ["check.py", 4],
    ]) {
      await btn("Open " + path).click();
      await expect(editor).toHaveValue("value = " + (n - 2) + "\n");
      await editor.fill("value = " + n + "\n");
    }
    await open();
    await action("Drafts · 2").click();
    await action("Select all").click();
    await action("Save drafts").click();
    await expect(action("Changes · 2")).toBeEnabled();
    await action("Changes · 2").click();
    await panel.getByLabel("Select bell.py").check();
    await action("Stage").click();
    await expect(action("Staged · 1")).toBeEnabled();
    expect(git("diff", "--cached", "--name-only")).toBe("bell.py");
    await action("Staged · 1").click();
    await action("Select all").click();
    await action("Unstage").click();
    await expect(action("Changes · 2")).toBeEnabled();
    await action("Checkpoints · 2").click();
    await page.getByLabel("Project checkpoint").selectOption({ index: 1 });
    await action("Select all").click();
    await action("Restore").click();
    await writeFile(a, "value = 99\n");
    await action("Confirm restore").click();
    await expect(panel.getByRole("alert").first()).toContainText("changed");
    expect(await readFile(b, "utf8")).toBe("value = 4\n");
    await action("Refresh").click();
    await action("Select all").click();
    await action("Restore").click();
    await action("Confirm restore").click();
    await expect(action("Checkpoints · 3")).toBeEnabled();
    expect(git("status", "--porcelain")).toBe("");
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    await rm(root, { recursive: true, force: true });
  }
});
