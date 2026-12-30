import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  realpath,
} from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { taskCLI } from "../../../packages/workspace-service/task-cli.mjs";
test("Agent task repairs an invalid proposal, reviews and undoes across clients", async ({
  page,
}) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fq-task-")));
  const repo = join(root, "code");
  await mkdir(repo);
  await writeFile(join(repo, "a.py"), "x = 0\n# keep\ny = 1\n");
  let session,
    turn = 0,
    message;
  const run = process.env.FQ_TEST_ISOLATED === "1";
  if (run)
    await writeFile(
      join(repo, "check_x.py"),
      "from a import x\nassert x == 42, 'wrong x'\n",
    );
  if (run)
    await writeFile(
      join(repo, "test_value.py"),
      "from a import x\ndef test_value():\n    assert x == 42, 'value mismatch'\n",
    );
  let interrupt = !run;
  const submitted = [];
  const native = createServer(async (req, res) => {
    let raw = "";
    for await (const b of req) raw += b;
    const data = raw ? JSON.parse(raw) : {};
    const reply = (body, code = 200) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "DELETE") return reply({}, 204);
    if (req.url === "/v1/sessions" && req.method === "POST") {
      session = {
        ...data,
        id: data.backendId === "codex" ? "ext-1" : "dsh-1",
        sessionId: "test",
        status: "idle",
      };
      return reply({ session }, 201);
    }
    if (req.url.endsWith("/messages")) {
      submitted.push(data.text);
      if (!interrupt) turn++;
      message = data.clientMessageId;
      return reply({ receipt: { accepted: true } }, 202);
    }
    if (req.url.endsWith("/events")) {
      const files = {
        "a.py":
          turn === 1
            ? "x ="
            : run && (turn === 2 || turn === 4)
              ? "x = 1\n"
              : "x = 42\n# keep\ny = 9\n",
        "verify.py": "from a import x\nassert x == 42\nprint('checked')\n",
      };
      const events = [
        { type: "turn.start" },
        { type: "user.message", id: message, source: "user" },
        {
          type: "assistant.delta",
          attemptId: "one",
          delta: { kind: "text", text: '{"files":{"a.py":"x =' },
        },
        {
          type: "assistant.message",
          canonical: true,
          blocks: [{ type: "text", text: JSON.stringify({ files }) }],
        },
        { type: "turn.end", reason: { kind: "completed" } },
      ];
      res.writeHead(200, { "content-type": "text/event-stream" });
      const frames = events.map(
        (e, i) =>
          "event: agent-event\ndata: " +
          JSON.stringify({
            id: i + 1,
            session: session.id,
            meta: {},
            event: { turn: 1, ...e },
          }) +
          "\n\n",
      );
      res.write(frames.slice(0, 3).join(""));
      if (interrupt) {
        interrupt = false;
        // Leave the first response incomplete until the client stops it.
        return;
      }
      if (turn === 1) await new Promise((resolve) => setTimeout(resolve, 1800));
      return res.end(frames.slice(3).join(""));
    }
    reply({ session, sessions: [], backends: [] });
  });
  native.listen(0, "127.0.0.1");
  await once(native, "listening");
  const port = String(native.address().port);
  const child = spawn(
    "python3",
    [
      "-B",
      fileURLToPath(
        new URL(
          "../../../packages/quantum-workspace/serve.py",
          import.meta.url,
        ),
      ),
    ],
    {
      env: {
        ...process.env,
        FQ_PORT: "0",
        FQ_AGENT_CWD: root,
        FQ_STUDY_NODE: process.execPath,
        FQ_DATABASE_PATH: join(root, "state", "jobs.db"),
        FQ_COMPUTE_TRANSPORT: "local",
        FQ_HARNESS_PORT: port,
        FQ_EXTERNAL_AGENT_PORT: port,
        FQ_MACOS_PYTHON_ISOLATION: "1",
      },
    },
  );
  child.stderr.resume();
  try {
    const base = (await once(child.stdout, "data"))[0]
      .toString()
      .trim()
      .split(" ")
      .at(-1);
    const project = await (
      await page.request.post(base + "/api/projects", {
        data: { path: "code" },
      })
    ).json();
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          "fq-react-workspace-v1",
          JSON.stringify({
            project,
            source: "x = 1",
            language: "python",
            name: "Scratch",
          }),
        ),
      project,
    );
    await page.goto(base + "/#model");
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const panel = page.getByRole("dialog", { name: "Project task" });
    const agent = btn("FlagQAI Agent");
    if ((await agent.getAttribute("aria-expanded")) === "false")
      await agent.click();
    if (run) {
      await btn("Open check_x.py").click();
      await expect(
        page.getByLabel("Quantum model code editor", { exact: true }),
      ).toHaveValue(/wrong x/);
      await page
        .getByRole("button", { name: /^(Save & run|Run Python)$/ })
        .click();
      await btn("Auto repair").click({ timeout: 6000 });
      await expect(panel.getByRole("checkbox")).toBeChecked();
      await expect(panel.getByPlaceholder("tests/check.py")).toHaveValue(
        "check_x.py",
      );
      await expect(
        panel.getByRole("textbox", { name: "Task", exact: true }),
      ).toHaveValue(/AssertionError: wrong x/);
    } else await btn("Project task").click();
    if (!run) {
      const checks = panel.getByRole("checkbox");
      await checks.check();
      await expect(
        panel.getByRole("combobox", { name: "Verification" }),
      ).toBeVisible();
      await expect(panel.locator(".fq-task-form small")).toHaveCount(0);
      await expect(panel).not.toContainText("Up to three repairs");
      await panel.screenshot({ path: test.info().outputPath("checks.png") });
      await checks.uncheck();
      await panel.screenshot({ path: test.info().outputPath("empty.png") });
    }
    await panel
      .getByRole("textbox", { name: "Task", exact: true })
      .fill("Set x to 42 and verify");
    await panel
      .getByRole("combobox", { name: "Task Agent" })
      .selectOption("codex");

    if (run) {
      await panel.getByRole("checkbox").check();
      await panel.getByPlaceholder("tests/check.py").fill("verify.py");
    }
    await expect(panel.locator(".fq-task-form small")).toHaveCount(0);
    await expect(panel).not.toContainText("The selected Agent receives");
    await expect(
      panel.getByRole("textbox", { name: "Task", exact: true }),
    ).not.toHaveAttribute("placeholder");
    await panel.screenshot({ path: test.info().outputPath("form.png") });
    const attempts = panel.getByRole("combobox", {name:"Automatic repairs"});
    await expect(attempts).toHaveValue("3");
    if (!run) await attempts.selectOption("1");
    await btn(run ? "Start and run" : "Start task").click();
    await expect(panel.locator(".te-live")).toContainText("x =");
    await expect(page.locator(".fq-task-pulse")).toContainText(
      "Writing proposed changes",
    );
    if (!run) {
      await btn("Stop task").click();
      await expect(btn("Resume task")).toBeEnabled({ timeout: 12000 });
      await expect(panel.locator(".te-live")).toHaveCount(0);
      await page.reload();
      await btn("Project task").click();
      await btn("Resume task").click();
    }
    await expect(btn("Apply selected (2)")).toBeEnabled({ timeout: 12000 });
    await panel.getByRole("button", { name: "a.py", exact: true }).click();
    await panel
      .getByRole("button", { name: "Accept", exact: true })
      .first()
      .click();
    await expect(btn("Apply selected (2)")).toBeDisabled();
    await expect(btn("Preview selected")).toBeDisabled();
    await panel
      .getByRole("button", { name: "Reject", exact: true })
      .last()
      .click();
    await expect(btn("Apply selected (2)")).toBeEnabled();
    await btn("Preview selected").click();
    await expect(panel.locator(".te-live")).toContainText("x = 42");
    await expect(panel.locator(".te-live")).toContainText("y = 1");
    await expect(panel.locator(".te-live")).not.toContainText("y = 9");
    await btn("Show diff").click();
    if (!run) {
      // Hold a selection check open so Stop checks can race the apply request.
      const endpoint = "**/api/projects/*/task";
      let release;
      const stopped = new Promise((resolve) => {
        release = resolve;
      });
      await page.route(endpoint, async (route) => {
        const { action } = route.request().postDataJSON();
        if (action === "apply") {
          await stopped;
          await route.fulfill({
            status: 400,
            json: { error: "Verification cancelled. No files saved." },
          });
        } else if (action === "cancel") {
          await route.fulfill({ json: {} });
          release();
        } else await route.continue();
      });
      await btn("Apply selected (2)").click();
      await btn("Stop checks").click();
      await expect(panel.getByRole("alert")).toContainText(
        "Verification cancelled",
      );
      await expect(btn("Apply selected (2)")).toBeEnabled();
      await page.unroute(endpoint);
    }
    await btn("Minimize task").click();
    await expect(
      page.getByLabel("Quantum model code editor", { exact: true }),
    ).toBeVisible();
    await expect(btn("Review Agent changes in verify.py")).toBeVisible();
    await btn("Review Agent changes in a.py").click();
    const inline = page.locator(".fq-model-center .fq-inline-task");
    await expect(inline.locator(".dr-block")).toHaveCount(2);
    await inline
      .getByRole("button", { name: "Accept", exact: true })
      .last()
      .click();
    await inline
      .getByRole("button", { name: "Reject", exact: true })
      .last()
      .click();
    await expect(
      inline.getByRole("button", { name: "Reject", exact: true }).last(),
    ).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: test.info().outputPath("inline.png") });
    await btn("Close inline review").click();
    await expect(
      page.getByLabel("Quantum model code editor", { exact: true }),
    ).toHaveValue("x = 0\n# keep\ny = 1\n");
    await page.locator(".te-resume").click();
    await expect(
      panel.getByRole("button", { name: "Reject", exact: true }).last(),
    ).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await btn("Review Agent changes in a.py").click();
    await expect(
      inline.getByRole("button", { name: "Reject", exact: true }).last(),
    ).toHaveAttribute("aria-pressed", "true");
    await btn("Review all (2)").click();
    await expect(
      panel.getByRole("button", { name: "Reject", exact: true }).last(),
    ).toHaveAttribute("aria-pressed", "true");
    await panel.screenshot({ path: test.info().outputPath("review.png") });
    expect(turn).toBe(run ? 3 : 2);
    await expect(panel.getByRole("log")).toHaveCount(0);
    if (run) {
      await panel.getByRole("button", { name: /^Timeline/ }).click();
      await expect(panel.getByRole("log")).toContainText("checked");
    }
    expect(session.backendId).toBe("codex");
    expect(await readFile(join(repo, "a.py"), "utf8")).toBe(
      "x = 0\n# keep\ny = 1\n",
    );
    if (run) {
      const choices = (name) =>
        panel.getByRole("button", { name, exact: true });
      await choices("Reject").first().click();
      await choices("Accept").last().click();
      await btn("Apply selected (2)").click();
      await expect(panel.getByRole("alert")).toContainText(
        "Selection not saved",
      );
      expect(await readFile(join(repo, "a.py"), "utf8")).toBe(
        "x = 0\n# keep\ny = 1\n",
      );
      await expect(choices("Reject").first()).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await choices("Accept").first().click();
      await choices("Reject").last().click();
    }
    await btn("Apply selected (2)").click();
    await expect(btn("Undo task")).toBeEnabled();
    if (run)
      await expect(panel.getByRole("log")).toContainText("verify.py passed");
    expect(await readFile(join(repo, "a.py"), "utf8")).toBe(
      "x = 42\n# keep\ny = 1\n",
    );
    const status = async () =>
      (
        await (
          await page.request.post(
            base + "/api/projects/" + project.id + "/task",
            { data: { action: "status" } },
          )
        ).json()
      ).task;
    await taskCLI(base, ["undo", "code", (await status()).id]);
    expect(await readFile(join(repo, "a.py"), "utf8")).toBe(
      "x = 0\n# keep\ny = 1\n",
    );
    await expect(readFile(join(repo, "verify.py"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await taskCLI(base, [
      "start",
      "code",
      "dsh",
      "Set x to 42",
      ...(run ? ["--tests"] : []),
    ]);
    expect(session.backendId).toBe("dsh");
    const t = await status();
    if (run) {
      expect(t.checks.map((c) => c.passed)).toEqual([false, true]);
      expect(submitted[3]).toContain("value mismatch");
      expect(submitted[4]).toContain("value mismatch");
      expect(t.events.join("\n")).toContain("FlagQAI tests passed: 1");
      await btn("Refresh task").click();
      await expect(panel.locator(".te-checks")).toContainText("Repair 1 ✓");
    }
    await taskCLI(base, ["apply", "code", t.id, "a.py"]);
    if (run) expect((await status()).verified_selection).toBe("tests");
    await expect(readFile(join(repo, "verify.py"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  } finally {
    native.close();
    child.kill("SIGTERM");
    await rm(root, { recursive: true, force: true });
  }
});
