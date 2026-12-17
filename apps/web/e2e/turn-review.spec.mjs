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

for (const backendId of ["dsh", "codex"])
  test("Chat review " + backendId, async ({ page }) => {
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
      await page.goto("/#model");
      const button = (name) => page.getByRole("button", { name, exact: true });
      const toggle = button("FlagQAI Agent");
      if ((await toggle.getAttribute("aria-expanded")) !== "true")
        await toggle.click();
      await button("Connect Agent").click();
      const mode = (name) =>
        page
          .getByRole("group", { name: "Chat mode" })
          .getByRole("button", { name, exact: true });
      const input = page.locator("#fq-agent-request");
      await expect(mode("Agent")).toHaveAttribute("aria-pressed", "true");
      await input.fill("Optimize solve_qaoa");
      await button("Fix & test").click();
      const task = page.getByRole("dialog", { name: "Project task" });
      await expect(task.getByLabel("Verification")).toHaveValue("tests");
      await expect(task.getByLabel("Task Agent")).toHaveValue(backendId);
      await expect(
        task.getByRole("button", { name: "Start and test" }),
      ).toBeVisible();
      await button("Close project task").click();
      await button("Project context · Off").click();
      await expect(page.locator(".fq-project-links")).toContainText(
        "test_cost.py:2",
      );
      await expect(page.locator(".fq-project-links")).toContainText("run.py:2");
      await button("Send message").click();
      await page.getByRole("button", { name: /Changes · 1 turn/ }).click();
      const panel = page.locator(".turn-review");
      expect(sent[0].text).toContain("test_cost.py");
      expect(sent[0].text).toContain("print(build(1))");
      expect(sent[0].text).toContain("code/solver.py");
      await expect(panel.locator(".turn-impact")).toContainText(
        "Signature changed",
      );
      await expect(panel.locator(".turn-impact")).toContainText(
        "test_cost.py:2",
      );
      await expect(panel.getByText("New · more.qasm")).toBeVisible();
      await panel
        .getByRole("button", { name: "Reject", exact: true })
        .first()
        .click();
      await button("Apply decisions").click();
      await expect(panel.getByText(/Reviewed ·/)).toBeVisible();
      expect(await readFile(join(repo, "a.py"), "utf8")).toEqual(
        "x = 0\n# keep\ny = 2\n",
      );
      page.once("dialog", (d) => d.accept());
      await button("Restore turn").click();
      await expect(panel.getByText(/Restored ·/)).toBeVisible();
      expect(await readFile(join(repo, "a.py"), "utf8")).toEqual(
        "x = 0\n# keep\ny = 1\n",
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
