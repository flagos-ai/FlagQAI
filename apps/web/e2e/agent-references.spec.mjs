import { test, expect } from "@playwright/test";
test("composer selects functions, folders, and on-demand Python output without sending", async ({
  page,
}) => {
  const id = "e".repeat(32),
    path = "utils/math.py";
  const project = {
    id,
    name: "demo",
    root: "/demo",
    path: "demo",
    files: [{ path, size: 33, kind: "source" }],
  };
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        "fq-react-workspace-v1",
        JSON.stringify({
          name: "scratch",
          source: "",
          language: "python",
          project,
        }),
      ),
    project,
  );
  const run = {
    id: "a".repeat(36),
    name: "parity test",
    status: "failed",
    created_at: 12345678,
  };
  let reads = 0;
  await page.route("**/api/python/runs", (r) => r.fulfill({ json: [run] }));
  await page.route("**/api/python/runs/" + run.id, (r) => {
    reads++;
    return r.fulfill({
      json: {
        ...run,
        logs: [{ stream: "stderr", text: "missing shot count" }],
      },
    });
  });
  await page.route("**/api/projects/" + id + "**", (r) =>
    r.fulfill({
      json: new URL(r.request().url()).searchParams.has("path")
        ? {
            id: "project:" + id + ":" + path,
            project: { id, path },
            path,
            workspace_path: "demo/" + path,
            source: "def square(x):\n    return x*x\n",
            revision: "b".repeat(64),
          }
        : project,
    }),
  );
  await page.goto("/#model");
  const toggle = page.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  const input = page.locator("#fq-agent-request");
  const chip = page.locator(".fq-attachment-chip");
  await input.fill("Review @square");
  await expect(
    page.getByRole("option", { name: /Function.*square/ }),
  ).toBeVisible();
  await input.press("Tab");
  await expect(chip).toContainText("square()");
  await input.fill("Review @");
  await page.getByRole("button", { name: "Folders", exact: true }).click();
  await expect(
    page.getByRole("option", { name: /Function.*square/ }),
  ).toHaveCount(0);
  await page.getByRole("option", { name: /Folder.*utils/ }).click();
  await expect(chip).toHaveCount(2);
  await input.fill("Review @parity");
  await expect(
    page.getByRole("option", { name: /Python run.*parity/ }),
  ).toBeVisible();
  expect(reads).toBe(0);
  await input.press("Enter");
  await expect(chip).toHaveCount(3);
  expect(reads).toBe(1);
  await page.getByTitle(/Preview attached source · parity/).click();
  await expect(page.getByRole("dialog")).toContainText("missing shot count");
});
test("collapsed live activity shows files and command, expands for output", async ({
  page,
}) => {
  await page.route("**/v1/sessions", (r) =>
    r.request().method() === "POST"
      ? r.fulfill({
          status: 201,
          json: {
            session: {
              ...r.request().postDataJSON(),
              id: "tool-fixture",
              status: "running",
              sessionId: "tools",
            },
          },
        })
      : r.continue(),
  );
  const tool = (id, name, args, status) => ({
    id,
    kind: "tool",
    seq: id,
    tool: {
      name,
      callId: "call-" + id,
      argsFull: JSON.stringify(args),
      status,
    },
  });
  const rows = [
    { id: 1, seq: 1, kind: "user", text: "Repair" },
    tool(2, "Read", { file: "lib.py" }, "completed"),
    tool(3, "File change", { paths: ["gates.py"] }, "running"),
    tool(4, "Command", { command: "python verify.py" }, "running"),
  ];
  await page.route("**/v1/sessions/tool-fixture/events**", (r) =>
    r.fulfill({
      contentType: "text/event-stream",
      body:
        "event: agent-event\ndata: " +
        JSON.stringify({
          id: 1,
          session: "tool-fixture",
          meta: {},
          event: {
            type: "session.view",
            reset: true,
            order: [1, 2, 3, 4],
            working: true,
            rows,
          },
        }) +
        "\n\n",
    }),
  );
  await page.goto("/#model");
  const toggle = page.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  await page
    .getByRole("button", { name: "Connect Agent", exact: true })
    .click();
  const strip = page.locator(".fq-tool-strip");
  await expect(strip).toBeVisible();
  await expect(strip.locator("code")).toHaveText([
    "lib.py",
    "gates.py",
    "verify.py",
  ]);
  await page.locator(".fq-agent-work-live > summary").click();
  await expect(strip).toBeHidden();
  await expect(page.locator(".fq-cli-tool").last()).toContainText(
    "python verify.py",
  );
});
