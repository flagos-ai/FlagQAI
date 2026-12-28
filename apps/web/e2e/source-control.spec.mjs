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
    const panel = page.getByRole("region", { name: "Source control" });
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
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await writeFile(a, "value = 1\nfirst = 1\nsecond = 2\n");
    await action("Refresh").click();
    await action("Changes · 1").click();
    await panel.getByLabel("Added line 3").check();
    await action("Stage selected lines").click();
    await expect(action("Staged · 1")).toBeEnabled();
    expect(git("show", ":bell.py")).toBe("value = 1\nsecond = 2");
    await action("Staged · 1").click();
    await panel.getByLabel("Added line 2").check();
    await action("Unstage selected lines").click();
    await expect(action("Staged · 0")).toBeEnabled();
    expect(git("diff", "--cached")).toBe("");
    expect(await readFile(a, "utf8")).toBe(
      "value = 1\nfirst = 1\nsecond = 2\n",
    );
    await page.keyboard.press("Escape");
    await expect(panel).not.toBeVisible();
    await expect(btn("Source control")).toBeFocused();
    await page.setViewportSize({ width: 600, height: 720 });
    await page.keyboard.press("Control+Shift+g");
    await expect(action("Changes · 1")).toBeEnabled();
    await panel.getByLabel("Added line 3").check();
    await expect(action("Stage selected lines")).toBeInViewport();
    await writeFile(a, "external = 1\n");
    await action("Stage selected lines").click();
    await expect(panel.getByRole("alert").first()).toContainText("changed");
    expect(git("diff", "--cached")).toBe("");
    expect(await readFile(a, "utf8")).toBe("external = 1\n");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await writeFile(join(repo, "style.css"), "body { color: red; }");
    await action("Refresh").click();
    await action("Changes · 2").click();
    await panel.getByRole("button", { name: /style\.css/ }).click();
    await action("Open in editor").click();
    await expect(page.locator(".fq-document-editor .view-lines")).toContainText(
      "color",
    );
    await expect(panel).not.toBeVisible();
    const large = join(repo, "large.tsx");
    const prefix = "// unchanged header 量子\n".repeat(12000);
    await writeFile(large, prefix);
    git("add", "--", "large.tsx");
    const edits = Array.from(
      { length: 620 },
      (_, i) => "// edit " + i + "\n",
    ).join("");
    await writeFile(large, prefix + edits);
    await page.setViewportSize({ width: 1200, height: 820 });
    await page.keyboard.press("Control+Shift+g");
    await action("Changes · 3").click();
    await panel.getByRole("button", { name: /large\.tsx/ }).click();
    await expect(
      panel.getByLabel("Added line 12001", { exact: true }),
    ).toBeVisible();
    await expect(panel.locator(".fq-diff-row")).toHaveCount(500);
    await panel.getByLabel("Added line 12001", { exact: true }).check();
    await action("Next diff page").click();
    await panel.getByLabel("Added line 12620", { exact: true }).check();
    await action("Stage selected lines").click();
    await expect(
      panel.getByText("Staged 2 lines.", { exact: true }),
    ).toBeVisible();
    expect(git("show", ":large.tsx")).toBe(
      (prefix + "// edit 0\n// edit 619").trim(),
    );
    expect(await readFile(large, "utf8")).toBe(prefix + edits);
    await action("Staged · 1").click();
    await expect(panel.locator(".fq-diff-row")).toHaveCount(500);
    await action("Next diff page").click();
    await expect(action("Previous diff page")).toBeEnabled();
    await writeFile(join(repo, "large.py"), "# working copy\n".repeat(3000));
    await action("Refresh").click();
    await action("Changes · 4").click();
    await panel.getByRole("button", { name: /large\.py/ }).click();
    await action("Open in editor").click();
    await expect(page.locator(".fq-document-editor .view-lines")).toContainText(
      "working copy",
    );
    await expect(panel).not.toBeVisible();
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    await rm(root, { recursive: true, force: true });
  }
});
