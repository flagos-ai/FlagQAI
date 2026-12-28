import { test, expect } from "@playwright/test";

test("local project switch keeps same-name drafts and scopes circuit jobs across reload", async ({
  page,
}, info) => {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const choose = button("Switch project");
  const select = async (name) => {
    await choose.click();
    await page
      .locator(".fq-project-switch")
      .getByRole("button", { name, exact: true })
      .click();
  };
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const panel = page.locator(".fq-project-explorer");
  const create = async (name) => {
    await button("Create new").click();
    await page.getByLabel("Project directory", { exact: true }).fill(name);
    await button("Create folder").click();
    await button("New file").click();
    await page
      .getByLabel("New project file", { exact: true })
      .fill("main.qasm");
    await button("Create project file").click();
    await expect(button("Switch to main.qasm")).toBeVisible();
  };
  await page.goto("/#model");
  await panel
    .getByRole("button", { name: "Open project", exact: true })
    .click();
  await create("pair-a");
  await expect(choose).toHaveText("pair-a");
  const code =
    'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[1];\ncreg c[1];\nx q[0];\nmeasure q[0] -> c[0];\n';
  await editor.fill(code);
  await button("Synthesis").click();
  await button("Compile model →").click();
  await button("Run setup").click();
  await button("Shot presets").click();
  await page.getByRole("option", { name: "128", exact: true }).click();
  await button("Run simulation").click();
  await expect(button("Review & rerun")).toBeVisible({ timeout: 20000 });
  await button("Editor").click();
  await expect(panel.locator(".fq-project-outputs")).toHaveCount(2);
  await button("Synthesis").click();
  await button("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Fourier transform/ })
    .click();
  await button("Toggle constraints").click();
  const size = page.locator(".fq-build-settings").getByLabel("Register size");
  await size.selectOption("5");
  await select("Open another project…");
  await create("pair-b");
  await expect(choose).toHaveText("pair-b");
  await expect(editor).toHaveValue("");
  await expect(panel.locator(".fq-project-outputs")).toHaveCount(0);
  await editor.fill("// second project");
  await page.reload();
  await expect(editor).toHaveValue("// second project");
  await select("pair-a");
  await expect(editor).toHaveValue(code);
  await expect(panel.locator(".fq-project-outputs")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("project-switch.png") });
  await button("Synthesis").click();
  await button("Toggle constraints").click();
  await expect(size).toHaveValue("5");
  await button("Editor").click();
  await panel
    .locator(".fq-project-outputs")
    .first()
    .getByRole("button")
    .first()
    .click();
  await button("Run setup").click();
  await expect(page.getByLabel("Shots", { exact: true })).toHaveValue("128");
  await select("pair-b");
  await expect(editor).toHaveValue("// second project");
  await expect(page.locator(".ex-inspector")).toHaveCount(0);
});

test("root switcher shows the project name and supports keyboard navigation", async ({
  page,
}, info) => {
  const response = await page.request.post("/api/projects", {
    data: { path: "." },
  });
  expect(response.ok()).toBeTruthy();
  const root = await response.json();
  await page.goto("/#model");
  const menu = page.locator(".fq-project-switch");
  const trigger = menu.getByRole("button", {
    name: "Switch project",
    exact: true,
  });
  await trigger.click();
  await menu.getByRole("button", { name: root.name, exact: true }).click();
  await expect(trigger).toHaveText(root.name);
  await trigger.press("ArrowDown");
  const current = menu.locator("[aria-current]");
  await expect(current).toHaveText(root.name);
  await expect(current).toBeFocused();
  await menu
    .locator(".fq-toolbar-menu-items")
    .screenshot({ path: info.outputPath("switcher.png") });
  await current.press("End");
  const open = menu.getByRole("button", { name: "Open another project…" });
  await expect(open).toBeFocused();
  await open.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(open).toBeHidden();
});

test("workspace chooser preserves the page on cancel and on a failed recent project", async ({
  page,
}) => {
  const b = (name) => page.getByRole("button", { name, exact: true });
  const trigger = b("Switch project");
  const open = b("Open another project…");
  const menu = page.locator(".fq-project-switch");
  for (const path of ["west/demo", "east/demo"]) {
    const response = await page.request.post("/api/projects", {
      data: { path, create: true },
    });
    expect(response.ok()).toBeTruthy();
  }
  await page.goto("/#model");
  await trigger.click();
  await menu.getByRole("button", { name: "./west/demo" }).click();
  await expect(trigger).toHaveText("./west/demo");
  await b("Synthesis").click();
  await trigger.click();
  await open.click();
  await expect(
    page.getByRole("dialog", { name: "Open local project" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#synthesis$/);
  await b("Cancel").click();
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(/#synthesis$/);
  await page.route("**/api/projects", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 400,
          json: { error: "No such file or directory" },
        })
      : route.continue(),
  );
  await trigger.click();
  await menu.getByRole("button", { name: "./east/demo" }).click();
  const dialog = page.getByRole("dialog", { name: "Open local project" });
  await expect(dialog.getByRole("alert")).toContainText("Folder not found");
  await expect(dialog.getByRole("textbox")).toHaveValue("east/demo");
  await dialog.press("Escape");
  await expect(trigger).toHaveText("./west/demo");
  await expect(page).toHaveURL(/#synthesis$/);
  await trigger.click();
  await menu.locator("[aria-current]").click();
  await expect(page).toHaveURL(/#model$/);
  await expect(b("Source control")).toBeVisible();
});

test("workspace names and open action stay in view on compact screens", async ({
  page,
}) => {
  const projects = Array.from({ length: 24 }, (_, i) => ({
    id: String(i),
    name: "Experiment " + i,
    path: "lab/" + i,
    root: "/lab/" + i,
  }));
  await page.route("**/api/projects", (route) =>
    route.fulfill({ json: { workspace_root: "/lab", projects } }),
  );
  await page.goto("/#model");
  const menu = page.locator(".fq-project-switch");
  const trigger = menu.getByRole("button", { name: "Switch project" });
  for (const width of [320, 375, 560, 720, 800, 1440]) {
    await page.setViewportSize({ width, height: 460 });
    await expect(trigger.locator("span")).toBeVisible();
    await trigger.click();
    const box = await menu.locator(".fq-toolbar-menu-items").boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await expect(
      menu.getByRole("button", { name: "Open another project…" }),
    ).toBeInViewport({ ratio: 1 });
    await trigger.press("Escape");
  }
});

test("first project can be chosen without leaving the current page", async ({
  page,
}) => {
  await page.route("**/api/projects", (route) =>
    route.fulfill({ json: { workspace_root: "/lab", projects: [] } }),
  );
  await page.goto("/#jobs");
  const choose = page.getByRole("button", {
    name: "Choose project",
    exact: true,
  });
  await choose.click();
  const dialog = page.getByRole("dialog", { name: "Open local project" });
  await expect(dialog).toBeVisible();
  await dialog.press("Escape");
  await expect(choose).toBeFocused();
  await expect(page).toHaveURL(/#jobs$/);
});

test("project layout, selection and scroll follow same-name drafts through reload", async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  const button = name => page.getByRole("button", {name, exact: true});
  const editor = page.getByLabel("Quantum model code editor", {exact: true});
  const side = button("Project sidebar");
  const bottom = button("Bottom panel");
  const resize = page.getByRole("separator", {name:"Resize left sidebar"});
  const command = async name => {
    await page.keyboard.press("ControlOrMeta+k");
    const search = page.getByRole("combobox", {name:"Search commands"});
    await search.fill(name);
    await expect(page.getByRole("option").filter({hasText:name})).toHaveCount(1);
    await search.press("Enter");
    if (name !== "Open project") await expect(button("Switch project")).toHaveText(name);
  };
  const create = async name => {
    await command("Open project");
    await button("Create new").click();
    await page.getByLabel("Project directory", {exact:true}).fill(name);
    await button("Create folder").click();
    await expect(button("Switch project")).toHaveText(name);
    await button("New file").click();
    await page.getByLabel("New project file", {exact:true}).fill("main.py");
    await button("Create project file").click();
    await expect(button("Switch to main.py")).toBeVisible();
  };
  const position = () => editor.evaluate(e => [e.selectionStart, e.selectionEnd, e.scrollTop]);
  const source = Array.from({length:100}, (_,i) => "# row " + i).join("\n");
  await page.goto("/#model");
  await create("layout-one");
  const width = await resize.getAttribute("aria-valuenow");
  await resize.press("ArrowRight");
  const resized = await resize.getAttribute("aria-valuenow");
  expect(resized).not.toBe(width);
  await bottom.click();
  await side.click();
  await editor.fill(source);
  await editor.evaluate(e => {
    e.setSelectionRange(300, 310, "backward");
    e.scrollTop = 620;
  });
  await expect.poll(position).toEqual([300,310,620]);
  await create("layout-two");
  await expect(resize).toHaveAttribute("aria-valuenow", width);
  await expect(bottom).toHaveAttribute("aria-pressed","true");
  await editor.fill("# other draft");
  await editor.press("Home");
  await editor.press("ArrowRight");
  await command("layout-one");
  await expect(editor).toHaveValue(source);
  await expect(side).toHaveAttribute("aria-pressed","false");
  await expect(bottom).toHaveAttribute("aria-pressed","false");
  await expect.poll(position).toEqual([300,310,620]);
  await page.reload();
  await expect(editor).toHaveValue(source);
  await expect.poll(position).toEqual([300,310,620]);
  await expect(side).toHaveAttribute("aria-pressed","false");
  await side.click();
  await expect(resize).toHaveAttribute("aria-valuenow", resized);
  await button("Editor tools").click();
  await button("Use Monaco Editor").click();
  const caret = page.locator(".fq-caret-position");
  await expect(page.locator(".fq-monaco .view-lines")).toBeVisible();
  await expect(caret).not.toContainText("Ln 1,");
  await command("layout-two");
  await expect(caret).toContainText("Ln 1, Col 2");
  await page.locator(".fq-monaco .view-lines").click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(caret).toContainText("Ln 1, Col 3");
  await page.reload();
  await expect(caret).toContainText("Ln 1, Col 3");
  await button("Editor tools").click();
  await button("Use basic editor").click();
  await expect(editor).toHaveValue("# other draft");
  await expect.poll(position).toEqual([2,2,0]);
  await button("Close main.py (draft retained)").click();
  await command("layout-one");
  await page.reload();
  await command("layout-two");
  await button("Retained drafts (1)").click();
  await button("Reopen layout-two / main.py").click();
  await expect(editor).toHaveValue("# other draft");
});
