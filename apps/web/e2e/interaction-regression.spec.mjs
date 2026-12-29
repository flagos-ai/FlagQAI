// Uses fresh contexts and mock project APIs. Never writes to the user's project.
import { test, expect } from "@playwright/test";
test.use({ locale: "en-US" });
const button = (p, name) => p.getByRole("button", { name, exact: true });
const editor = (p) =>
  p.getByRole("textbox", { name: "Quantum model code editor", exact: true });
const project = {
  id: "a".repeat(32),
  name: "Experiments",
  path: "Experiments",
  root: "/workspace/Experiments",
  files: [{ path: "src/main.py", kind: "python" }],
};
async function mockProject(page, post) {
  await page.route("**/api/projects**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (req.method() === "POST") return post(route);
    return route.fulfill({
      json: path.endsWith("/folders")
        ? { folders: ["Experiments"], truncated: false }
        : path.endsWith("/projects")
          ? { workspace_root: "/workspace", projects: [] }
          : project,
    });
  });
}
test("an older tab visiting Jobs must not replace a newer scratch draft", async ({
  page,
  context,
}) => {
  await page.goto("/#model");
  await editor(page).fill("# shared base");
  const old = await context.newPage();
  await old.goto("/#model");
  await expect(editor(old)).toHaveValue("# shared base");
  await editor(page).fill("# keep the new draft");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("fq-react-workspace-v1") || "{}")
            .source,
      ),
    )
    .toBe("# keep the new draft");
  await button(old, "Jobs").click();
  await expect(old).toHaveURL(/#jobs$/);
  await expect(button(old, "Jobs")).toHaveAttribute("aria-current", "page");
  await page.reload();
  await button(page, "Editor").click();
  await expect(editor(page)).toHaveValue("# keep the new draft", {
    timeout: 1800,
  });
});
test("cancel during a pending open keeps the previous workspace", async ({
  page,
}) => {
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  await mockProject(page, async (route) => {
    await wait;
    await route.fulfill({ json: project }).catch(() => {});
  });
  await page.goto("/#model");
  await button(page, "Open project").click();
  await page
    .getByRole("textbox", { name: "Project directory" })
    .fill(project.path);
  const sent = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/api/projects"),
  );
  await button(page, "Open folder").click();
  const request = await sent;
  try {
    await button(page, "Cancel").click({ timeout: 2000 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    release();
  }
  const response = await request.response();
  if (response) await response.finished();
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(button(page, "Open project")).toBeVisible({ timeout: 1500 });
});
test("Enter in folder filter opens the only match, not the partial string", async ({
  page,
}) => {
  await mockProject(page, (route) => route.fulfill({ json: project }));
  await page.goto("/#model");
  await button(page, "Open project").click();
  const input = page.getByRole("textbox", { name: "Project directory" });
  await input.fill("Exp");
  await expect(page.getByRole("option", { name: project.name })).toBeVisible();
  const sent = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/api/projects"),
    { timeout: 2000 },
  );
  await input.press("Enter");
  expect((await sent).postDataJSON().path).toBe(project.path);
});
test("file context menu skips disabled items and returns focus to its tab", async ({
  page,
}) => {
  await mockProject(page, (route) => route.abort());
  await page.addInitScript((project) => {
    const projectTabs = ["main.py", "tools.py"].map((path) => ({
      path,
      project,
      id: path,
      language: "python",
      name: path,
      source: "pass",
      undo: [],
      editorLink: {
        id: path,
        path,
        base: "pass",
        project: { id: project.id, path },
      },
    }));
    localStorage.setItem(
      "fq-react-workspace-v1",
      JSON.stringify({ project, projectTabs }),
    );
  }, project);
  await page.goto("/#model");
  const tab = button(page, "Switch to main.py");
  await tab.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Open file" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect
    .soft(page.getByRole("menuitem", { name: "Move right" }))
    .toBeFocused({ timeout: 800 });
  await page.keyboard.press("Escape");
  await expect.soft(tab).toBeFocused({ timeout: 800 });
});
test("Chinese command palette has a translated empty result", async ({
  page,
}) => {
  await page.goto("/#model");
  await button(page, "Workspace settings").click();
  await button(page.getByRole("dialog"), "简体中文").click();
  await page.keyboard.press("Escape");
  await button(page, "命令面板").click();
  await page.getByRole("dialog").getByRole("combobox").fill("zznomatchxyz");
  await expect(page.getByRole("dialog")).toContainText(
    /未找到|没有匹配|无匹配/,
    { timeout: 1000 },
  );
});

test("a backup exported with 129 small models can be previewed without editing the JSON", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "fq-react-workspace-v1",
      JSON.stringify({
        models: Array.from({ length: 129 }, (_, i) => ({
          name: "Case " + i,
          language: "python",
          source: "print(" + i + ")",
        })),
      }),
    );
  });
  await page.goto("/#model");
  await button(page, "Workspace settings").click();
  await button(page, "Backups").click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "Download workspace backup").click(),
  ]);
  const { readFile } = await import("node:fs/promises");
  const buffer = await readFile(await file.path());
  expect(JSON.parse(buffer).models).toHaveLength(129);
  await page.locator("dialog input[type=file]").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer,
  });
  await expect(page.getByRole("dialog")).toContainText("Case 128", {
    timeout: 2500,
  });
});

test("composer distinguishes identical model IDs from different providers", async ({
  page,
}) => {
  await page.route("**/sessions/*/models", (r) =>
    r.fulfill({
      json: {
        available: true,
        current: { provider: "alpha", model: "shared-id" },
        models: [
          { provider: "alpha", id: "shared-id", label: "Alpha / Shared" },
          { provider: "beta", id: "shared-id", label: "Beta / Shared" },
        ],
      },
    }),
  );
  await page.goto("/#model");
  const agent = button(page, "FlagQAI Agent");
  if ((await agent.getAttribute("aria-expanded")) !== "true")
    await agent.click();
  await button(page, "Connect Agent").click();
  await expect(
    page.getByRole("status", { name: "Connected", exact: true }),
  ).toBeVisible();
  await button(page, "Choose Agent model").click({ timeout: 3000 });
  const list = page.getByRole("menuitemradio").filter({ hasText: "Shared" });
  await expect(list).toHaveCount(2, { timeout: 1300 });
  await expect(list.first()).toBeFocused();
  const selection = () => list.evaluateAll(items => items.map(item => item.getAttribute("aria-checked")));
  const before = await selection();
  await page.keyboard.press("b");
  await expect(list.last()).toBeFocused();
  expect(await selection()).toEqual(before);
  await page.keyboard.press("Escape");
  const trigger = button(page, "Choose Agent model");
  await expect(trigger).toBeFocused();
  await trigger.press("ArrowDown");
  await expect(list.first()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(list).toHaveCount(0);
});

test("project file actions protect drafts, move files and restore deleted sources after reload", async ({
  page,
}) => {
  page.setDefaultTimeout(8000);
  const b = (name) => button(page, name);
  await page.goto("/#model");
  await b("Open project").click();
  await b("Create new").click();
  await page.getByLabel("Project directory").fill("file-actions-" + Date.now());
  await b("Create folder").click();
  await b("New file").click();
  await page.getByLabel("New project file", { exact: true }).fill("start.py");
  await b("Create project file").click();
  await expect(b("Switch to start.py")).toBeVisible();
  await editor(page).fill("# unsaved");
  await b("Open start.py").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move…" }).click();
  await page.getByLabel("Project-relative path").fill("src/new.py");
  await b("Apply").click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "Save drafts",
  );
  await b("Cancel").click();
  await b("Save").click();
  await expect(page.getByLabel("Unsaved changes", { exact: true })).toHaveCount(
    0,
  );
  await b("File actions for start.py").click();
  await page.getByRole("menuitem", { name: "Move…" }).click();
  await page.getByLabel("Project-relative path").fill("src/new.py");
  await b("Apply").click();
  await expect(b("Switch to src/new.py")).toBeVisible({ timeout: 5000 });
  await b("Open src/new.py").press("F2");
  const name = page.getByRole("textbox", { name: "Rename file" });
  await expect(name).toHaveValue("new.py");
  await expect(name).toBeFocused();
  await name.fill("new.qasm");
  await expect(page.getByRole("alert")).toContainText("extension");
  await name.press("Escape");
  await expect(b("Open src/new.py")).toBeFocused();
  await b("Open src/new.py").press("Shift+F10");
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await name.fill("again.py");
  await name.press("Enter");
  await expect(b("Switch to src/again.py")).toBeVisible();
  await b("Open src/again.py").press("Delete");
  await b("Move to trash").click();
  await expect(b("Open src/again.py")).toHaveCount(0);
  await page.reload();
  await b("Deleted files").click();
  await b("Restore").click();
  await b("Open src/again.py").click();
  await expect(editor(page)).toHaveValue("# unsaved");
});

test("toolbar keyboard navigation and nested dialogs return focus", async ({
  page,
}) => {
  await page.goto("/#model");
  const tools = button(page, "Editor tools");
  await tools.focus();
  await tools.press("ArrowDown");
  await expect(button(page, "Use Monaco Editor")).toBeFocused({
    timeout: 2000,
  });
  await page
    .getByRole("button", { name: "Semantic search", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Workspace search" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tools).toBeFocused({ timeout: 2000 });
});

test("settings search supports both languages, keyboard navigation and small windows", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 560 });
  await page.goto("/#model");
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Workspace settings" });
  const search = settings.getByRole("searchbox");
  await expect(search).toBeFocused({ timeout: 4000 });
  await search.fill("深色");
  await expect(settings.getByRole("group", { name: "Theme" })).toBeVisible();
  await expect(settings.getByRole("group", { name: "Navigation" })).toHaveCount(
    0,
  );
  await search.press("ArrowDown");
  await expect(settings.locator("button[aria-pressed=true]")).toBeFocused();
  await search.fill("nosuchsetting");
  await expect(settings.getByText("No matching settings")).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(settings).toBeVisible();
  for (const area of [settings, settings.locator(".fq-pref-body")]) {
    expect(
      await area.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await search.fill("python ssh");
  await search.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Compute environment" }),
  ).toBeVisible({ timeout: 4000 });
});

test("synthesis draft rename validates names and delete defaults to cancellation", async ({
  page,
}) => {
  await page.goto("/#synthesis");
  await button(page, "Programs").click();
  await button(page, "New program").click();
  await button(page, "Rename program").click({ timeout: 4000 });
  const field = page.getByRole("textbox", { name: "Program name" });
  await expect(field).toBeFocused();
  await field.fill("  ");
  await expect(button(page, "Rename")).toBeDisabled();
  await field.fill("My new circuit");
  await field.press("Enter");
  await expect(
    page.getByRole("heading", { name: "My new circuit" }),
  ).toBeVisible();
  await button(page, "Delete program").click();
  const dialog = page.getByRole("dialog", { name: "Delete program?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page, "Delete program")).toBeFocused();
  await button(page, "Delete program").click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "My new circuit" }),
  ).toHaveCount(0);
});

test("compact editor keeps run visible, preserves a draft and leaves desktop preferences alone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const sidebar = page.getByRole("button", {
    name: "Project sidebar",
    exact: true,
  });
  await editor.fill("# narrow draft");
  for (const width of [390, 320, 520, 720]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await expect(button(page, "Run Python")).toBeInViewport({
      ratio: 0.99,
      timeout: 3000,
    });
    await expect(editor).toBeInViewport({ ratio: 0.95, timeout: 3000 });
  }
  await sidebar.click({ timeout: 3000 });
  await expect(page.locator(".fq-app > .fq-sidebar").first()).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(sidebar).toBeFocused();
  await expect(editor).toHaveValue("# narrow draft");
  await page.keyboard.press("Control+b");
  await expect(sidebar).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Control+b");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator(".fq-app > .fq-sidebar").first()).toBeVisible();
  await expect(editor).toHaveValue("# narrow draft");
});

test("resetting layout is cancellable and preserves theme and editor content", async ({
  page,
}) => {
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  await editor.fill("# layout draft");
  await button(page, "Workspace settings").click();
  for (const label of ["Dark", "Labels", "Left", "Collapsed"])
    await button(page, label).click();
  const search = page.getByRole("searchbox");
  await search.fill("reset layout");
  await search.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Reset layout?",
    exact: true,
  });
  await expect(dialog).toBeVisible({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("reset layout");
  await button(page, "Reset layout").click();
  await dialog.getByRole("button", { name: "Reset layout" }).click();
  for (const label of ["Dark", "Icons only", "Right", "Expanded"])
    await expect(button(page, label)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveValue("# layout draft");
});

for (const locale of ["en-US", "zh-CN"]) {
  test.describe(locale, () => {
    test.use({ locale });
    test("project tree omits descriptive footers while keeping file actions", async ({
      page,
    }) => {
      const cn = locale === "zh-CN";
      await mockProject(page, (route) =>
        route.fulfill({ json: { ...project, truncated: true } }),
      );
      await page.goto("/#model");
      await expect(
        page.locator(".fq-project-start > p, .fq-start-options small"),
      ).toHaveCount(0);
      await button(page, cn ? "打开项目" : "Open project").click({
        timeout: 4000,
      });
      const picker = page.getByRole("dialog");
      await expect(picker.locator(".pick-keys")).toHaveCount(0);
      await picker.getByRole("textbox").fill("Experiments");
      await picker.getByRole("textbox").press("Enter");
      await expect(page.locator(".fq-project-heading > span")).toHaveAttribute(
        "title",
        /Experiments/,
        { timeout: 4000 },
      );
      await expect(page.locator(".fq-project-location")).toHaveCount(0);
      await expect(
        page.getByText(
          /Project details|项目详情|File list limited|文件数量超出限制/,
        ),
      ).toHaveCount(0);
      await expect(page.locator(".fq-trash-link")).toBeVisible();
    });
  });
}

test("narrow workspace keeps navigation stable and sidebars reversible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/#model");
  await editor(page).fill("# keep this draft");
  const main = page.locator(".fq-main");
  const rail = page.locator(".fq-nav");
  const width = (await rail.boundingBox()).width;
  const tabs = page.locator(".fq-panel-tabs");
  await expect(button(tabs, "Collapse bottom panel")).toBeInViewport({ ratio: 0.99 });
  expect(await tabs.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const [label, sidebar] of [
    ["Synthesis"], ["Circuits", "Quantum programs"], ["Jobs", "Jobs sidebar"], ["Experiments"],
  ]) {
    await button(rail, label).click();
    await expect(main).toBeVisible();
    await expect(rail).toHaveCSS("width", width + "px");
    expect((await main.boundingBox()).width).toBe(390 - width);
    if (!sidebar) continue;
    const toggle = button(rail, sidebar);
    await toggle.click();
    await expect(main).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(main).toBeVisible();
  }
  await button(rail, "FlagQAI Agent").click();
  await button(rail, "Editor").click();
  await expect(editor(page)).toBeVisible();
  await expect(editor(page)).toHaveValue("# keep this draft");
});

test("drag to a folder previews the move and protects same-name files", async ({ page }) => {
  const b = (name) => button(page, name);
  await page.goto("/#model");
  await b("Open project").click();
  await b("Create new").click();
  await page.getByLabel("Project directory").fill("tree-drag-" + Date.now());
  await b("Create folder").click();
  for (const path of ["src/main.py", "main.py", "other.py"]) {
    await b("New file").click();
    await page.getByLabel("New project file", { exact: true }).fill(path);
    await b("Create project file").click();
    await expect(b("Switch to " + path)).toBeVisible();
  }
  await expect(b("Switch to src/main.py")).toContainText("src");
  const folder = page.locator('summary[data-folder="src"]');
  const path = page.getByLabel("Project-relative path");
  await folder.press("ArrowRight");
  await expect(b("Open src/main.py")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(folder).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(b("Open src/main.py")).toBeHidden();
  await page.keyboard.press("ArrowDown");
  await expect(b("Open main.py")).toBeFocused();
  await folder.press("ArrowRight");
  await b("Open main.py").dragTo(folder);
  await expect(path).toHaveValue("src/main.py");
  await expect(b("Apply")).toBeDisabled();
  await b("Cancel").click();
  await b("Open other.py").dragTo(folder);
  await expect(path).toHaveValue("src/other.py");
  await b("Apply").click();
  await expect(b("Open src/other.py")).toBeVisible();
  await expect(b("Open other.py")).toHaveCount(0);
});

test("multi-select opens, moves and retries only unfinished file operations", async ({ page }) => {
  const b = (name) => button(page, name);
  const item = (name) => page.getByRole("menuitem", { name, exact: true });
  await page.goto("/#model");
  await b("Open project").click();
  await b("Create new").click();
  await page.getByLabel("Project directory").fill("batch-" + Date.now());
  await b("Create folder").click();
  for (const path of ["a.py", "b.py", "c.py"]) {
    await b("New file").click();
    await page.getByLabel("New project file", { exact: true }).fill(path);
    await b("Create project file").click();
    await b("Close " + path + " (draft retained)").click();
  }
  const toggle = { modifiers: ["ControlOrMeta"] };
  await b("Open a.py").click(toggle);
  await b("Open c.py").click(toggle);
  await b("Open c.py").click({ button: "right" });
  await item("Open (2)").click();
  await expect(b("Switch to a.py")).toBeVisible();
  await expect(b("Switch to c.py")).toBeVisible();
  await expect(b("Switch to b.py")).toHaveCount(0);
  await editor(page).fill("# unsaved last file");
  await b("Open a.py").click(toggle);
  await b("Open c.py").click({ modifiers: ["Shift"] });
  await b("File actions for b.py").click();
  await expect(item("Open (3)")).toBeVisible();
  await item("Move…").click();
  await page.getByLabel("Destination folder").fill("src");
  const moves = [];
  await page.route("**/file-action", (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "move") {
      moves.push(body.path);
      if (moves.length === 2)
        return route.fulfill({ status: 409, json: { error: "File busy" } });
    }
    return route.continue();
  });
  await b("Apply").click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Save drafts");
  expect(moves).toEqual([]);
  await b("Cancel").click();
  await b("Save").click();
  await expect(page.getByLabel("Unsaved changes", { exact: true })).toHaveCount(0);
  await b("Open a.py").click(toggle);
  await b("Open c.py").click({ modifiers: ["Shift"] });
  await b("File actions for b.py").click();
  await item("Move…").click();
  await page.getByLabel("Destination folder").fill("src");
  await b("Apply").click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("File busy");
  await b("Apply").click();
  await expect(b("Open src/c.py")).toBeVisible();
  expect(moves).toEqual(["a.py", "b.py", "b.py", "c.py"]);
  await b("Open src/b.py").press("ControlOrMeta+a");
  await b("Open src/b.py").press("Delete");
  await expect(page.getByRole("dialog")).toContainText("src/c.py");
  await b("Cancel").click();
  await b("Open src/a.py").click(toggle);
  await b("Open src/b.py").click(toggle);
  await b("Open src/b.py").press("Delete");
  await b("Move to trash").click();
  await expect(b("Open src/b.py")).toHaveCount(0);
  await expect(b("Open src/a.py")).toHaveCount(0);
  await expect(b("Open src/c.py")).toBeVisible();
});

test("Python move previews imports and undoes paths and disk edits together", async ({page}) => {
  const b = name => button(page, name);
  await page.goto("/#model");
  await b("Open project").click();
  await b("Create new").click();
  await page.getByLabel("Project directory").fill("move-python-" + Date.now());
  await b("Create folder").click();
  const main = "from lib import solve\nsolve()\n";
  for (const [path, text] of [["pkg/demo.py", ""], ["lib.py", "def solve(): pass\n"], ["main.py", main]]) {
    await b("New file").click();
    await page.getByLabel("New project file", { exact: true }).fill(path);
    await b("Create project file").click();
    await expect(b("Switch to " + path)).toBeVisible();
    if (!text) continue;
    await editor(page).fill(text);
    await b("Save").click();
    await expect(page.getByLabel("Unsaved changes", {exact:true})).toHaveCount(0);
  }
  await b("Open lib.py").dragTo(page.locator('summary[data-folder="pkg"]'));
  await b("Apply").click();
  await expect(page.getByRole("navigation", {name:"Changed files"})).toContainText("main.py");
  let disk;
  await page.route("**/file-action", async route => {
    disk = new URL("file?path=main.py", route.request().url()).href;
    await route.fulfill({ status: 409, json: { error: "Move rejected" } });
  }, { times: 1 });
  await b("Move and update imports").click();
  await expect(page.getByRole("alert")).toContainText("Move rejected");
  expect((await (await page.request.get(disk)).json()).source).toBe(main);
  await b("Cancel").click();
  await b("Open lib.py").dragTo(page.locator('summary[data-folder="pkg"]'));
  await b("Apply").click();
  await b("Move and update imports").click();
  await expect(b("Open pkg/lib.py")).toBeVisible();
  await b("Switch to main.py").click();
  await expect(editor(page)).toHaveValue(main.replace("lib", "pkg.lib"));
  await b("Undo move and imports").click();
  await expect(b("Open lib.py")).toBeVisible();
  await b("Switch to main.py").click();
  await expect(editor(page)).toHaveValue(main);
  await page.reload();
  await b("Open main.py").click();
  await expect(editor(page)).toHaveValue(main);
});

test("empty folders, batch copies and grouped tabs survive project reload", async ({page}) => {
  const b = name => button(page,name);
  const item = name => page.getByRole("menuitem",{name,exact:true});
  await page.goto("/#model");
  await b("Open project").click();
  await b("Create new").click();
  await page.getByLabel("Project directory").fill("tree-folders-"+Date.now());
  await b("Create folder").click();
  await b("New folder").click();
  await page.getByLabel("New project folder",{exact:true}).fill("src/empty");
  await b("Create project folder").click();
  const empty = page.locator('summary[data-folder="src/empty"]');
  await expect(empty).toBeVisible();
  for (const path of ["a.py","b.py","c.py"]) {
    await b("New file").click();
    await page.getByLabel("New project file",{exact:true}).fill(path);
    await b("Create project file").click();
    await expect(b("Switch to "+path)).toBeVisible();
    await editor(page).fill("# "+path);
  }
  await b("Switch to a.py").click({button:"right"});
  await item("Split left").click();
  const left = page.locator('[aria-label="Left editor group"]');
  const right = page.locator('[aria-label="Right editor group"]');
  await expect(left).toContainText("a.py");
  await expect(right).toContainText("c.py");
  await b("Switch to b.py").dragTo(b("Switch to a.py"));
  await expect(left).toContainText("b.py");
  await b("Switch to b.py").click({button:"right"});
  await item("Pin tab").click();
  await b("Switch to b.py").click();
  await expect(editor(page)).toHaveValue("# b.py");
  await editor(page).fill("# changed");
  await b("Switch to c.py").click();
  await expect(editor(page)).toHaveValue("# c.py");
  await b("Switch to b.py").click();
  await b("Editor tools").click();
  await b("Undo").first().click();
  await expect(editor(page)).toHaveValue("# b.py");
  const toggle = {modifiers:["ControlOrMeta"]};
  await b("Open a.py").click(toggle);
  await b("Open b.py").click(toggle);
  await b("Open b.py").press("ControlOrMeta+c");
  const src = page.locator('summary[data-folder="src"]');
  await src.press("ControlOrMeta+v");
  await expect(b("Open src/a.py")).toBeVisible();
  await expect(b("Open src/b.py")).toBeVisible();
  await src.click({button:"right"});
  await item("Paste").click();
  await expect(b("Open src/a_copy.py")).toBeVisible();
  await src.press("ControlOrMeta+z");
  await expect(b("Open src/a_copy.py")).toHaveCount(0);
  await expect(b("Open src/b_copy.py")).toHaveCount(0);
  await expect(b("Open src/a.py")).toBeVisible();
  await src.press("ControlOrMeta+v");
  await expect(b("Open src/b_copy.py")).toBeVisible();
  await page.reload();
  await expect(empty).toBeVisible();
  await expect(left).toContainText("b.py");
  await expect(right).toContainText("c.py");
  await b("Open src/b_copy.py").click();
  await expect(editor(page)).toHaveValue("# b.py");
  await empty.click({button:"right"});
  await item("New file").click();
  await expect(page.getByLabel("New project file",{exact:true})).toHaveValue("src/empty/");
});

test("file tree undo restores a rename and a deletion and protects changed copies", async ({page}) => {
  const b = name => button(page,name);
  await page.goto("/#model");
  await b("Open project").click();
  await b("Create new").click();
  await page.getByLabel("Project directory").fill("undo-tree-"+Date.now());
  await b("Create folder").click();
  await b("New file").click();
  await page.getByLabel("New project file",{exact:true}).fill("a.py");
  await b("Create project file").click();
  await b("Open a.py").press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: "Undo create file a.py" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(b("Open a.py")).toBeFocused();
  await b("Open a.py").press("F2");
  await page.getByLabel("Rename file").fill("b.py");
  await page.getByLabel("Rename file").press("Enter");
  await b("Open b.py").press("ControlOrMeta+z");
  await expect(b("Open a.py")).toBeVisible();
  await b("Open a.py").press("ControlOrMeta+c");
  await b("Open a.py").press("ControlOrMeta+v");
  await expect(b("Open a_copy.py")).toBeVisible();
  await b("Open a.py").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Undo paste a_copy.py" })).toBeVisible();
  await page.keyboard.press("Escape");
  await b("Open a_copy.py").dblclick();
  await expect(b("Switch to a_copy.py")).toBeVisible();
  await editor(page).fill("# changed");
  await b("Open a_copy.py").press("ControlOrMeta+z");
  await expect(page.getByRole("alert")).toContainText("Save drafts");
  await expect(editor(page)).toHaveValue("# changed");
  await b("Open a.py").press("Delete");
  await b("Move to trash").click();
  await expect(b("Open a.py")).toHaveCount(0);
  await b("Open a_copy.py").press("ControlOrMeta+z");
  await expect(b("Open a.py")).toBeVisible();
  await expect(editor(page)).toHaveValue("# changed");
});

test("selection menu preserves the draft, follows viewport changes and restores focus", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 780 });
  await page.goto("/#model");
  const field = editor(page);
  const draft = "print('keep this selection')";
  await field.fill(draft);
  await field.selectText();
  await field.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Editor tools" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem").last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(draft);
  expect(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(draft);
  await field.dispatchEvent("contextmenu", { clientX: 1365, clientY: 779 });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1060, height: 620 });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("keyboard navigation out of the editor toolbar dismisses its menu", async ({ page }) => {
  await page.goto("/#model");
  await page.setViewportSize({ width: 750, height: 955 });
  const tools = button(page, "Editor tools");
  await tools.press("ArrowDown");
  const panel = page.locator(".fq-editor-tools .fq-toolbar-menu-items");
  await expect(panel).toBeVisible();
  await expect(panel).toBeInViewport({ ratio: 1 });
  expect(await panel.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(tools).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(panel).toBeHidden();
});

test("menu typeahead moves focus without invoking actions or replacing native select keys", async ({ page }) => {
  await page.setViewportSize({ width: 750, height: 410 });
  await page.goto("/#model");
  const tools = button(page, "Editor tools");
  await tools.press("Enter");
  await expect(button(page, "Use Monaco Editor")).toBeFocused();
  await page.keyboard.type("sem");
  await expect(button(page, "Semantic search")).toBeFocused();
  await page.keyboard.press("End");
  const style = page.locator(".fq-python-style");
  await expect(style).toBeFocused();
  await expect(style).toBeInViewport({ ratio: 1 });
  expect(await style.evaluate(el => el.dispatchEvent(new KeyboardEvent("keydown", {
    key: "ArrowDown", bubbles: true, cancelable: true,
  })))).toBe(true);
  await style.selectOption("gates");
  await expect(style).toHaveValue("gates");
  await page.keyboard.press("Escape");
  await expect(tools).toBeFocused();
  await expect(style).toBeHidden();
  await tools.press("Space");
  await expect(button(page, "Use Monaco Editor")).toBeFocused();
  await page.keyboard.press("Escape");
});

test("selection actions stay separate from sharing and keep the right-click selection", async ({ page }) => {
  await page.goto("/#model");
  const field = editor(page);
  await field.fill("print('retain my selection')");
  await field.press("ControlOrMeta+a");
  await expect(page.locator(".fq-editor-status .fq-selection-action").first()).toBeVisible();
  for (const width of [750, 390]) {
    await page.setViewportSize({ width, height: 480 });
    const controls = page.locator(".fq-editor-status button:visible");
    await expect.poll(() => controls.evaluateAll(items => {
      const boxes = items.map(item => item.getBoundingClientRect());
      return boxes.length >= 3 && boxes.every((box, i) =>
        box.left >= 0 && box.right <= window.innerWidth &&
        boxes.slice(i + 1).every(other =>
          box.right <= other.left || other.right <= box.left ||
          box.bottom <= other.top || other.bottom <= box.top
        )
      );
    }), { message: "Selection controls fit at " + width + "px" }).toBe(true);
  }
  await field.press("Shift+F10");
  await page.keyboard.press("s");
  await expect(page.getByRole("menuitem", { name: "Send selection to Agent" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  expect(await field.evaluate(el => el.selectionEnd - el.selectionStart)).toBe((await field.inputValue()).length);
});
