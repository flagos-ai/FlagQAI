import { test, expect } from "@playwright/test";
test("workspace docking, palette, editor handoff, markers and draft", async ({
  page,
}) => {
  await page.goto("/#model");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const agent = page.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  await click("Expand navigation");
  await click("Collapse navigation");
  await click("Dock Agent left");
  const pane = page.locator(".fq-agent-right");
  expect((await pane.boundingBox()).x).toBeLessThan(
    (await page.locator(".fq-main").boundingBox()).x,
  );
  await click("Expand Agent");
  await expect(page.locator(".fq-main")).toBeHidden();
  expect(
    (await page.locator(".fq-agent-panel").boundingBox()).width,
  ).toBeGreaterThan(600);
  await click("Restore Agent");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("if True print(42)");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("monaco");
  await page.keyboard.press("Enter");
  await expect(page.locator(".monaco-editor").first()).toBeVisible();
  await expect(
    page.locator(".monaco-editor .squiggly-error").first(),
  ).toBeVisible();
  await click("Editor tools");
  await click("Use basic editor");
  await expect(editor).toHaveValue("if True print(42)");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Expand navigation" }),
  ).toBeVisible();
});
test("tab drag and context menu reorder without writing to disk", async ({
  page,
}) => {
  const project = {
    id: "a".repeat(32),
    name: "demo",
    root: "demo",
    path: "demo",
    files: [],
  };
  await page.route("**/api/projects/**", (route) =>
    route.fulfill({ json: project }),
  );
  await page.addInitScript((project) => {
    const key = "fq-react-workspace-v1";
    const data = JSON.parse(localStorage.getItem(key) || "{}");
    data.project = project;
    data.projectTabs = ["main.py", "tools.py"].map((path) => ({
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
    localStorage.setItem(key, JSON.stringify(data));
  }, project);
  await page.goto("/#model");
  const tab = (name) =>
    page.getByRole("button", { name: "Switch to " + name, exact: true });
  const tabs = page.locator(".fq-project-tabs [draggable=true]");
  await tab("main.py").dragTo(tab("tools.py"));
  await expect(tabs.first()).toContainText("tools.py");
  await tab("main.py").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move left" }).click();
  await expect(tabs.first()).toContainText("main.py");
  await expect(tab("main.py")).toBeFocused();
  await tab("main.py").press("Shift+F10");
  await page.getByRole("menuitem", { name: "Pin tab", exact: true }).click();
  await expect(tab("main.py")).toBeFocused();
  await expect(tab("main.py").getByRole("img", { name: "Pinned" })).toBeVisible();
  await tab("main.py").click();
  await tab("tools.py").click({ button: "middle" });
  await expect(tab("tools.py")).toHaveCount(0);
  await expect(tab("main.py")).toHaveAttribute("aria-current", "true");
});

test("navigation width follows the user across Execution and other pages", async ({
  page,
}) => {
  await page.goto("/#execution");
  const nav = page.getByRole("navigation", { name: "Research workspace" });
  const button = (name) => nav.getByRole("button", { name, exact: true });
  const checkWidth = async (compact) => {
    await expect(
      button(compact ? "Expand navigation" : "Collapse navigation"),
    ).toBeVisible();
    await expect(nav).toHaveCSS("width", compact ? "48px" : "92px");
  };
  await checkWidth(true);
  await button("Expand navigation").click();
  await checkWidth(false);
  await button("Collapse navigation").click();
  for (const name of ["Editor", "Jobs", "Editor"]) {
    await button(name).click();
    await expect(button(name)).toHaveAttribute("aria-current", "page");
    await checkWidth(true);
  }
  await page.reload();
  await checkWidth(true);
  await button("Editor").click();
  await button("Expand navigation").click();
  await page
    .getByRole("button", { name: "Run configuration", exact: true })
    .click();
  await checkWidth(false);
  await page.reload();
  await checkWidth(false);
});
