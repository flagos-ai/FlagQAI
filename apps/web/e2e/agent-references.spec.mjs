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

test("explicit text references use unsaved selections and load folder files on demand", async ({
  page,
}) => {
  const id = "b".repeat(32),
    path = "src/view.ts";
  const project = {
    id,
    name: "demo",
    root: "/demo",
    path: "demo",
    files: [],
    documents: [path, "src/about.md"].map((path) => ({
      path,
      kind: "document",
      size: 15,
    })),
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
  let reads = 0;
  await page.route("**/api/projects/" + id + "**", (route) => {
    const name = new URL(route.request().url()).searchParams.get("path");
    if (name === "src/about.md") reads++;
    return route.fulfill({
      json: !name
        ? project
        : {
            id: "project:" + id + ":" + name,
            project: { id, path: name },
            path: name,
            workspace_path: "demo/" + name,
            source:
              name === path ? "const disk = 0;" : "Read only after selection",
            revision: "c".repeat(64),
          },
    });
  });
  await page.goto("/#model");
  const b = (name) => page.getByRole("button", { name, exact: true });
  if ((await b("FlagQAI Agent").getAttribute("aria-expanded")) !== "true")
    await b("FlagQAI Agent").click();
  await b("Open src/view.ts").click();
  await page.locator(".fq-document-editor .view-line").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("const outside = 1;\nconst unsaved = 2;");
  await page.keyboard.press("Shift+Home");
  const input = page.locator("#fq-agent-request");
  await input.fill("Review @selection");
  await page.getByRole("option", { name: /Selected code.*view.ts/ }).click();
  await expect(page.locator(".fq-attachment-chip")).toHaveCount(1);
  await page
    .getByTitle(/Preview attached source · demo\/src\/view.ts · L2/)
    .click();
  await expect(page.getByRole("dialog")).toContainText("unsaved");
  await expect(page.getByRole("dialog")).not.toContainText("outside");
  await b("Close attachment preview").click();
  await input.fill("Review @view.ts");
  await page.getByRole("option", { name: /Project file.*view.ts/ }).click();
  await expect(page.locator(".fq-attachment-chip")).toHaveCount(2);
  await input.fill("Review @src");
  await b("Folders").click();
  expect(reads).toBe(0);
  await page.getByRole("option", { name: /Folder.*src/ }).click();
  await expect(page.locator(".fq-attachment-chip")).toHaveCount(3);
  expect(reads).toBe(1);
  await page.getByTitle(/Preview attached source · src\//).click();
  const preview = page.getByRole("dialog");
  await expect(preview).toContainText("unsaved");
  await expect(preview).toContainText("Read only after selection");
  await expect(preview).not.toContainText("const disk");
});
