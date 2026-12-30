import { test, expect } from "@playwright/test";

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

for (const scenario of ["dsh", "codex", "missing checkpoint", "restored checkpoint"])
  test("Chat review " + scenario, async ({ page }) => {
    const backendId = scenario === "restored checkpoint" ? "dsh" : scenario === "missing checkpoint" ? "codex" : scenario;
    const root = await realpath(await mkdtemp(join(tmpdir(), "fq-task-")));
    const repo = join(root, "code");
    await mkdir(repo);
    await writeFile(join(repo, "a.py"), "x = 0\n# keep\ny = 1\n");
    await writeFile(
      join(repo, "solver.py"),
      "def solve_qaoa(x):\n    return x\n",
    );
    await writeFile(
      join(repo, "run.py"),
      "from solver import solve_qaoa as build\nprint(build(1))\n",
    );
    await writeFile(
      join(repo, "test_cost.py"),
      "import solver as q\nassert q.solve_qaoa(1)\n",
    );
    await writeFile(join(repo, "context.py"), "print(outside_selection)\nprint(inside_selection)\n");
    const port = "4197";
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
      await page.route("**/api/projects/**", async (r) =>
        r.fulfill({
          response: await page.request.fetch(
            base +
              new URL(r.request().url()).pathname +
              new URL(r.request().url()).search,
            {
              method: r.request().method(),
              data: r.request().postDataJSON() ?? undefined,
            },
          ),
        }),
      );
      const controls = {
        mode: {
          available: true,
          current: "workspace-write",
          options: [{ id: "read-only" }, { id: "workspace-write" }],
        },
        plan: { available: true, active: false, pending: null },
      };
      const sent = [];
      const id = "mode-test";
      await page.route("**/v1/sessions", (r) =>
        r.request().method() === "POST"
          ? r.fulfill({
              status: 201,
              json: {
                session: {
                  ...r.request().postDataJSON(),
                  id,
                  backendId,
                  status: "idle",
                  sessionId: "test",
                },
              },
            })
          : r.continue(),
      );
      // Playwright route.fulfill closes SSE immediately, so keep the test
      // stream alive across mode changes and push projections into it.
      await page.addInitScript(
        ({ id, controls }) => {
          const original = window.fetch;
          window.fetch = (resource, init) => {
            const url =
              resource instanceof Request ? resource.url : String(resource);
            if (!url.includes("/sessions/" + id + "/events"))
              return original(resource, init);
            let seq = 0;
            const body = new ReadableStream({
              start(controller) {
                const emit = (event) =>
                  controller.enqueue(
                    new TextEncoder().encode(
                      "event: agent-event\ndata: " +
                        JSON.stringify({
                          session: id,
                          id: ++seq,
                          event,
                          meta: {},
                        }) +
                        "\n\n",
                    ),
                  );
                window.emitTurn = emit;
                window.projectMessages = (sent) => {
                  const rows = sent.flatMap((m, i) => [
                    {
                      kind: "user",
                      id: 2 * i + 1,
                      seq: 2 * i + 1,
                      text: m.text,
                    },
                    {
                      kind: "assistant",
                      id: 2 * i + 2,
                      seq: 2 * i + 2,
                      text: "1. Inspect files\n2. Add tests",
                    },
                  ]);
                  emit({
                    type: "session.view",
                    reset: true,
                    working: false,
                    rows,
                    order: rows.map((r) => r.id),
                  });
                };
                emit({ type: "session.controls", controls });
                window.projectMessages([]);
              },
            });
            return Promise.resolve(
              new Response(body, {
                headers: { "Content-Type": "text/event-stream" },
              }),
            );
          };
        },
        { id, controls },
      );
      await page.route("**/v1/sessions/mode-test/**", async (r) => {
        const suffix = new URL(r.request().url()).pathname.split("/").at(-1);
        const data = r.request().postDataJSON();
        if (suffix === "messages") {
          sent.push(data);
          await writeFile(
            join(repo, "solver.py"),
            "def solve_qaoa(x, depth):\n    return x\n",
          );
          await writeFile(join(repo, "a.py"), "x = 42\n# keep\ny = 2\n");
          await writeFile(join(repo, "more.qasm"), "// test\n");
          await page.evaluate(
            ({ data, backendId }) => {
              window.emitTurn({ type: "turn.start", turn: 1 });
              window.emitTurn({
                type: "user.message",
                id: data.clientMessageId,
                source: "user",
                ...(backendId === "codex" ? { turn: 1 } : {}),
              });
              window.emitTurn({
                type: "turn.end",
                turn: 1,
                reason: { kind: "completed" },
              });
            },
            { data, backendId },
          );
          await page.evaluate(
            (messages) => window.projectMessages(messages),
            sent,
          );
          return r.fulfill({
            status: 202,
            json: { receipt: { accepted: true } },
          });
        }
        if (suffix === "plan") {
          controls.plan.active = data.active;
          controls.mode.current = data.active ? "read-only" : "workspace-write";
        }
        if (suffix === "controls" && data) controls.mode.current = data.id;
        if (suffix === "controls" || suffix === "plan")
          return r.fulfill({ json: controls });
        return r.fulfill({
          status: 404,
          json: { error: { message: "not supported" } },
        });
      });
      if (scenario === "restored checkpoint") {
        const checkpoint = await page.request.post(base + "/api/projects/" + project.id + "/source-control", {
          data: {action: "turn-begin", session: JSON.stringify([backendId, "test"]), message: "old-turn"},
        });
        expect(checkpoint.ok()).toBe(true);
        await writeFile(join(repo, "solver.py"), "def solve_qaoa(x):\n    return x + 1\n");
      }
      await page.goto("/#model");
      const button = (name) => page.getByRole("button", { name, exact: true });
      const toggle = button("FlagQAI Agent");
      if ((await toggle.getAttribute("aria-expanded")) !== "true")
        await toggle.click();
      await button("Connect Agent").click();
      const input = page.locator("#fq-agent-request");
      await expect(input).toBeEnabled();
      if (scenario === "restored checkpoint") {
        await page.waitForFunction(() => typeof window.emitTurn === "function");
        await page.evaluate(() => window.emitTurn({
          type: "session.view", reset: true, working: false, order: [1],
          task: { userSeq: 1, turn: 1, messageId: "old-turn", startedAt: 100, outcome: "interrupted" },
          rows: [{kind: "user", id: 1, seq: 1, text: "Edit solver"}],
        }));
        await expect(page.getByRole("button", { name: /Changes · 1 turn/ })).toBeVisible();
        expect(sent).toHaveLength(0);
        expect(await readFile(join(repo, "solver.py"), "utf8")).toContain("return x + 1");
        return;
      }
      await input.fill("Optimize solve_qaoa");
      await button("Fix & test").click();
      const task = page.getByRole("dialog", { name: "Project task" });
      // Agent discovery is asynchronous; choose the backend under test instead
      // of depending on which Agent happened to become the active default.
      await task.getByLabel("Task Agent").selectOption(backendId);
      await expect(task.getByLabel("Verification")).toHaveValue("tests");
      await expect(task.getByLabel("Task Agent")).toHaveValue(backendId);
      await expect(
        task.getByRole("button", { name: "Start and test" }),
      ).toBeVisible();
      await button("Close project task").click();
      const editor = page.getByLabel("Quantum model code editor", { exact: true });
      await button("Open context.py").click();
      await expect(editor).toHaveValue(/inside_selection/);
      await editor.focus();
      await editor.evaluate((field) => field.setSelectionRange(
        field.value.indexOf("\n") + 1, field.value.length - 2,
      ));
      await editor.press("Shift+ArrowRight");
      const context = page.locator(".fq-context-source");
      await expect(context).toContainText("L2", { timeout: 2500 });
      await expect(context).toContainText("1 issue", { timeout: 5000 });
      await context.click();
      const preview = page.getByRole("dialog", { name: "Attachment preview" });
      await expect(preview).toContainText("F821");
      await expect(preview).toContainText("code/context.py");
      await expect(preview).not.toContainText("outside_selection");
      await button("Close attachment preview").click();
      if (backendId === "dsh") await button("Auto context").click();
      const related = button("Related files · Off");
      const fileBox = await context.boundingBox();
      const relatedBox = await related.boundingBox();
      expect(Math.abs(fileBox.y - relatedBox.y)).toBeLessThan(3);
      const shortHeight = (await input.boundingBox()).height;
      expect(shortHeight).toBeGreaterThanOrEqual(96);
      await input.fill("请帮我检查这段程序的运行结果。\n".repeat(16));
      expect((await input.boundingBox()).height).toBeGreaterThan(200);
      await expect(button("Send message")).toBeInViewport({ ratio: 1 });
      await input.fill("Optimize solve_qaoa");
      await expect.poll(async () => (await input.boundingBox()).height).toBe(shortHeight);
      await related.click();
      await expect(page.locator(".fq-project-links")).toContainText(
        "test_cost.py:2",
      );
      await expect(page.locator(".fq-project-links")).toContainText("run.py:2");
      if (scenario === "codex") {
        // Checkpoint scope must not depend on the explorer's first page.
        const extra = join(repo, "examples");
        await mkdir(extra);
        await writeFile(join(extra, "large.py"), "#".repeat(33000));
        await Promise.all(Array.from({ length: 130 }, (_, i) =>
          writeFile(join(extra, i + ".py"), "pass\n"),
        ));
      }
      if (scenario === "missing checkpoint") {
        const error = "Incomplete project scan. Check file sizes and permissions.";
        await page.route("**/api/projects/*/source-control", (route) =>
          route.request().postDataJSON().action === "turn-begin"
            ? route.fulfill({ status: 409, json: { error } })
            : route.fallback(),
        );
        await button("Send message").click();
        const warning = page.locator(".fq-turn-warning");
        const summary = warning.locator("summary");
        await expect(summary).toHaveText("No checkpoint for this turn");
        await expect(warning.getByText(error)).toBeHidden();
        const icon = await warning.locator("svg").boundingBox();
        const label = await summary.boundingBox();
        expect(Math.abs(icon.y + icon.height / 2 - label.y - label.height / 2)).toBeLessThan(2);
        await summary.focus();
        await page.keyboard.press("Enter");
        await expect(warning.getByText(error)).toBeVisible();
        await page.setViewportSize({ width: 390, height: 800 });
        await expect(warning).toBeInViewport({ ratio: 1 });
        await expect(input).toBeInViewport();
        await summary.click();
        await expect(warning.getByText(error)).toBeHidden();
        await input.focus();
        return;
      }
      await button("Send message").click();
      await button("Review Agent changes in solver.py").click();
      const inline = page.locator(".fq-model-center .turn-review");
      await expect(inline.getByRole("button", {name:"solver.py",exact:true})).toHaveAttribute("aria-pressed","true");
      await inline.getByRole("button",{name:"Close",exact:true}).click();
      await button("Review changes in solver.py").click();
      const block = inline.locator(".dr-block").first();
      await block.getByRole("button", {name:"Reject",exact:true}).click();
      await expect(block).toHaveAttribute("data-choice","false");
      await block.getByRole("button", {name:/Undo decision/}).click();
      await expect(block).not.toHaveAttribute("data-choice");
      await block.getByRole("button", {name:"Accept",exact:true}).click();
      await expect(block).toHaveAttribute("data-choice","true");
      await block.getByRole("button", {name:/Undo decision/}).click();
      await inline.getByRole("button",{name:"Close",exact:true}).click();
      await page.getByRole("button", { name: /Changes · 1 turn/ }).click();
      const panel = page.locator(".turn-review");
      expect(sent[0].text).not.toContain("outside_selection");
      if (backendId === "dsh") {
        expect(sent[0].text).toContain("inside_selection");
        expect(sent[0].text).toContain("code/context.py");
        expect(sent[0].text).toContain("F821");
      } else {
        expect(sent[0].text).not.toContain("inside_selection");
        expect(sent[0].text).not.toContain("F821");
      }
      expect(sent[0].text).toContain("test_cost.py");
      expect(sent[0].text).toContain("print(build(1))");
      expect(sent[0].text).toContain("code/solver.py");
      if (scenario !== "codex") {
        // The codex scenario deliberately exceeds the bounded tree. A
        // truncated project only indexes open files, so cross-file impact is
        // not expected there.
        await expect(panel.locator(".turn-impact")).toContainText(
          "Signature changed",
        );
        await expect(panel.locator(".turn-impact")).toContainText(
          "test_cost.py:2",
        );
      }
      await expect(panel.getByText("New · more.qasm")).toBeVisible();
      await expect(button("Changes")).toHaveAttribute("aria-current", "page");
      await expect(editor).toBeHidden();
      await expect(panel.getByRole("button", {name:"solver.py",exact:true})).toHaveAttribute("aria-pressed","true");
      await panel.getByRole("button", {name:"a.py",exact:true}).click();
      await button("Accept file").click();
      await expect(panel.locator(".turn-progress")).toHaveText("2/2");
      await panel
        .getByRole("button", { name: "Reject", exact: true })
        .first()
        .click();
      await button("solver.py").click();
      await button("Reject file").click();
      await button("Editor").click();
      await expect(editor).toBeVisible();
      await button("Changes").click();
      await button("Agent changes").click();
      await expect(button("Reject file")).toHaveAttribute("aria-pressed", "true");
      await button("Apply decisions").click();
      await expect(panel.getByText(/Reviewed ·/)).toBeVisible();
      expect(await readFile(join(repo, "a.py"), "utf8")).toEqual(
        "x = 0\n# keep\ny = 2\n",
      );
      expect(await readFile(join(repo, "solver.py"), "utf8")).toBe(
        "def solve_qaoa(x):\n    return x\n",
      );
      if (scenario === "dsh") {
        await button("Undo review").click();
        await expect(button("Keep all")).toBeVisible();
        expect(await readFile(join(repo, "a.py"), "utf8")).toContain("x = 42");
        expect(await readFile(join(repo, "solver.py"), "utf8")).toContain("x, depth");
        await button("a.py").click();
        await panel.getByRole("button", { name: "Reject", exact: true }).first().click();
        await button("solver.py").click();
        await button("Reject file").click();
        await button("Apply decisions").click();
        await expect(button("Undo review")).toBeVisible();
      }
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await button("Open a.py").click();
      const reviewed = "x = 0\n# keep\ny = 2\n";
      await expect(editor).toHaveValue(reviewed);
      await editor.fill(reviewed + "# unsaved draft");
      await page.getByRole("button", { name: /Changes · 1 turn/ }).click();
      await expect(button("Restore turn")).toBeDisabled();
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(editor).toHaveValue(reviewed + "# unsaved draft");
      await editor.fill(reviewed);
      await page.getByRole("button", { name: /Changes · 1 turn/ }).click();
      await button("Restore turn").click();
      await panel.getByRole("button", { name: "Cancel" }).click();
      await expect(button("Restore files")).toHaveCount(0);
      if (backendId === "codex") {
        const original = await readFile(join(repo, "solver.py"), "utf8");
        await writeFile(join(repo, "solver.py"), "# later edit\n");
        await button("Restore turn").click();
        await button("Restore files").click();
        await expect(panel.getByRole("alert")).toContainText("Later edits detected");
        expect(await readFile(join(repo, "solver.py"), "utf8")).toBe("# later edit\n");
        expect(await readFile(join(repo, "a.py"), "utf8")).toContain("y = 2");
        await panel.getByRole("button", { name: "Cancel" }).click();
        await writeFile(join(repo, "solver.py"), original);
      }
      if (scenario === "dsh")
        await writeFile(join(repo, "a.py"), "# local\n" + reviewed);
      await button("Restore turn").click();
      await page
        .getByRole("button", { name: "Restore files", exact: true })
        .click();
      if (scenario === "dsh") {
        await expect(panel.getByRole("alert")).toContainText("Later edits detected");
        await expect(panel).toContainText("# local");
        expect(await readFile(join(repo, "a.py"), "utf8")).toBe("# local\n" + reviewed);
        await button("Merge and apply").click();
      }
      await expect(panel.getByText(/Restored ·/)).toBeVisible();
      expect(await readFile(join(repo, "a.py"), "utf8")).toEqual(
        (scenario === "dsh" ? "# local\n" : "") + "x = 0\n# keep\ny = 1\n",
      );
      await expect(readFile(join(repo, "more.qasm"))).rejects.toMatchObject({
        code: "ENOENT",
      });
    } finally {
      // Restoring the turn triggers an asynchronous file refresh through the proxy.
      try {
        await page.unrouteAll({ behavior: "wait" });
      } finally {
        child.kill("SIGTERM");
        await rm(root, { recursive: true, force: true });
      }
    }
  });
