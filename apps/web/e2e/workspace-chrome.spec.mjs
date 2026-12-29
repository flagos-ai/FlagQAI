import { test, expect } from "@playwright/test";
test("Model panel stays accessible beside Agent and remembers collapse without changing drafts", async ({
  page,
}) => {
  await page.goto("/#model");
  await expect(page.locator(".fq-python-logs")).toBeEmpty();
  await expect(
    page.getByRole("button", { name: "Copy Python output" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Jump to latest Python output" }),
  ).toHaveCount(0);
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first();
  if ((await button("FlagQAI Agent").getAttribute("aria-expanded")) !== "true")
    await button("FlagQAI Agent").click();
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("a = 1\nb = 2");
  await expect(page.locator(".fq-caret-position")).toContainText("Ln 2, Col 6");
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect
    .poll(
      async () => (await page.locator(".fq-source-bar").boundingBox()).height,
    )
    .toBeLessThan(55);
  await button("Conversation options").click();
  await expect(
    page.getByRole("dialog", { name: "Conversation options" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1120, height: 670 });
  const rail = page.getByRole("navigation", { name: "Research workspace" });
  await expect
    .poll(() => rail.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBe(0);
  const initial = (await editor.boundingBox()).height;
  await button("Collapse bottom panel").click();
  await expect(page.locator(".fq-python-console")).toBeHidden();
  const expand = button("Expand bottom panel");
  await expand.click({ trial: true, timeout: 1800 });
  expect((await editor.boundingBox()).height).toBeGreaterThan(initial + 60);
  await page.reload();
  await expect(expand).toBeVisible();
  await expect(editor).toHaveValue("a = 1\nb = 2");
  await editor.press("Control+j");
  await expect(page.locator(".fq-python-console")).toBeVisible();
  await button("Collapse bottom panel").click();
  await button("Problems").click();
  await expect(button("Problems")).toHaveAttribute("aria-pressed", "true");
});

test("narrowing the editor keeps the active file and chat action visible", async ({ page }) => {
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 1366, height: 780 });
  await page.goto("/#model");
  await page.locator(".fq-project-explorer").getByRole("button", {
    name: "Open project", exact: true,
  }).click();
  await button("Create new").click();
  await page.getByLabel("Project directory", { exact: true }).fill("layout-" + Date.now());
  await button("Create folder").click();
  for (const name of ["bell_state.qasm", "quantum_simulation.py"]) {
    await button("New file").click();
    await page.getByLabel("New project file", { exact: true }).fill(name);
    await button("Create project file").click();
    await expect(button("Switch to " + name)).toBeVisible();
  }
  const actions = page.locator(".fq-editor-file-actions summary");
  await actions.press("Enter");
  const copy = button("Copy path");
  await expect(copy).toBeInViewport({ ratio: 1 });
  await page.context().grantPermissions(["clipboard-write", "clipboard-read"]);
  await copy.click();
  await expect(button("Copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/quantum_simulation.py$/);
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  await actions.press("Enter");
  await copy.press("Enter");
  const path = page.getByLabel("Copy path manually");
  await expect(path).toBeFocused();
  expect(await path.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toMatch(/quantum_simulation.py$/);
  await path.press("Escape");
  await expect(actions).toBeFocused();
  const more = button("File actions for bell_state.qasm");
  await page.mouse.move(0, 0);
  await expect(more).toHaveCSS("opacity", "0");
  await more.focus();
  await expect(more).toHaveCSS("opacity", "1");
  const agent = page.locator(".fq-nav").getByRole("button", { name: "FlagQAI Agent" });
  if (await agent.getAttribute("aria-expanded") !== "true") await agent.click();
  await page.setViewportSize({ width: 750, height: 780 });
  const strip = page.locator(".fq-project-tabs");
  await expect(strip.locator(":scope > .selected")).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator(".fq-chat-start")).toBeVisible();
  const start = await page.locator(".fq-chat-start").boundingBox();
  const picker = await page.locator(".fq-fast-agent").boundingBox();
  expect(Math.abs(start.y - picker.y)).toBeLessThan(10);
});

test("stale Python output stops polling and can be dismissed without changing history or code", async ({ page }) => {
  const id = "a".repeat(32);
  const requests = [];
  await page.route("**/api/python/runs", route => {
    if (route.request().method() !== "GET") requests.push("submit");
    return route.fulfill({ json: [{ id, name: "Saved", status: "completed", logs: [] }] });
  });
  await page.route("**/api/python/runs/" + id, route => {
    requests.push(route.request().method());
    return route.fulfill({
      status: requests.length === 1 ? 503 : 404,
      json: { error: requests.length === 1 ? "Service restarting" : "Python task not found." },
    });
  });
  await page.goto("/#model");
  const field = page.getByLabel("Quantum model code editor", { exact: true });
  await field.fill("# preserved draft");
  const history = page.getByLabel("Python run history");
  await history.selectOption(id);
  await expect(page.locator(".fq-python-request-error")).toContainText("Service restarting", { timeout: 1500 });
  const status = page.getByRole("status", { name: "Python run status" });
  await expect(status).toHaveText("Run not found");
  await expect(page.locator(".fq-python-request-error")).toHaveCount(0);
  const agent = page.locator(".fq-nav").getByRole("button", { name: "FlagQAI Agent" });
  if (await agent.getAttribute("aria-expanded") !== "true") await agent.click();
  await page.setViewportSize({ width: 750, height: 955 });
  await expect(status).toBeVisible();
  await expect(status).toHaveAttribute("title", new RegExp(id));
  await expect(history).toHaveValue("");
  await expect(history.locator("option:checked")).toHaveText("History");
  await expect.poll(() => status.locator("span").evaluate(el =>
    el.scrollWidth <= el.clientWidth
  )).toBe(true);
  // Wait beyond the previous polling interval to catch background retries.
  await page.waitForTimeout(2200);
  expect(requests).toEqual(["GET", "GET"]);
  await page.getByRole("button", { name: "Retry loading", exact: true }).press("Enter");
  await expect(history).toBeFocused();
  await expect(status).toHaveText("Run not found");
  await page.getByRole("button", { name: "Dismiss missing run" }).press("Space");
  await expect(history).toBeFocused();
  await expect(status).toHaveText("Ready");
  await expect(history).toHaveValue("");
  await expect(history.locator('option[value="' + id + '"]')).toHaveCount(1);
  await expect(field).toHaveValue("# preserved draft");
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem("fq-react-workspace-v1")).pythonRunId
  )).toBeUndefined();
  await page.reload();
  await expect(status).toHaveText("Ready");
  await expect(field).toHaveValue("# preserved draft");
  expect(requests).toEqual(["GET", "GET", "GET"]);
});

test.describe("desktop display preferences", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", forcedColors: "active" });

  test("editor tools remain reachable without animation in a short window", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/#model");
    const tools = page.getByRole("button", { name: "Editor tools", exact: true });
    const panel = page.locator(".fq-editor-tools .fq-toolbar-menu-items");
    await tools.press("ArrowDown");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("animation-name", "none");
    for (const width of [1280, 750]) {
      await page.setViewportSize({ width, height: 540 });
      await expect(panel).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("End");
      const style = panel.getByRole("combobox", { name: "Python authoring style" });
      await expect(style).toBeFocused();
      await expect(style).toBeInViewport({ ratio: 1 });
      // Home belongs to the native select while it has focus.
      await page.keyboard.press("Shift+Tab");
      const focused = panel.locator("button:focus-visible");
      await expect(focused).toHaveAccessibleName(/\S/);
      await page.keyboard.press("Home");
      await expect(panel.getByRole("button", { name: "Use Monaco Editor" })).toBeFocused();
      await expect(focused).toBeInViewport({ ratio: 1 });
    }
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(tools).toBeFocused();
  });
});

test("file tabs separate keyboard focus from selection and preserve long-name drafts", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 780 });
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.locator(".fq-project-explorer").getByRole("button", {
    name: "Open project", exact: true,
  }).click();
  await button("Create new").click();
  await page.getByLabel("Project directory", { exact: true }).fill("tabs-" + Date.now());
  await button("Create folder").click();
  const name = "quantum_simulation_with_a_very_long_filename.py";
  for (const file of ["bell.qasm", name]) {
    await button("New file").click();
    await page.getByLabel("New project file", { exact: true }).fill(file);
    await button("Create project file").click();
    await expect(button("Switch to " + file)).toBeVisible();
  }
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const current = button("Switch to " + name);
  const other = button("Switch to bell.qasm");
  await editor.fill("# keep my changes");
  await expect(current).toHaveAccessibleDescription("Unsaved changes");
  await expect(current.locator(".fq-tab-unsaved")).toBeInViewport({ ratio: 1 });
  await current.press("ArrowLeft");
  await expect(other).toBeFocused();
  await expect(other).toHaveCSS("outline-style", "dashed");
  await expect(current).toHaveCSS("outline-style", "solid");
  await expect(current).toHaveAttribute("aria-current", "true");
  await expect(editor).toHaveValue("# keep my changes");
  await page.keyboard.press("Home");
  await expect(button("Scratch")).toBeFocused();
  await page.keyboard.press("End");
  await expect(current).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(other).toHaveAttribute("aria-current", "true");
  await other.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(editor).toHaveValue("# keep my changes");
  await button("Close " + name + " (draft retained)").press("Enter");
  await expect(other).toBeFocused();
  await expect(button("Retained drafts (1)")).toBeVisible();
});

test("resizing uses the visible pane edge and saves only a completed drag", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 920 });
  await page.goto("/#model");
  const agent = page.locator(".fq-nav").getByRole("button", { name: "FlagQAI Agent" });
  if (await agent.getAttribute("aria-expanded") === "true") await agent.click();
  const edge = page.getByRole("separator", { name: "Resize left sidebar" });
  const sidebar = page.locator(".fq-app > .fq-sidebar:not(.fq-agent-right)");
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("fq-pane-layout-v1")).sidebar);
  const width = async () => Math.round((await sidebar.boundingBox()).width);
  await edge.press("End");
  await expect.poll(saved).toBe(480);
  await page.setViewportSize({ width: 950, height: 720 });
  await expect.poll(width).toBeLessThan(480);
  const limited = await width();
  await expect(edge).toHaveAttribute("aria-valuenow", String(limited));
  await expect(edge).toHaveAttribute("aria-valuemax", String(limited));
  await page.setViewportSize({ width: 1600, height: 920 });
  await expect.poll(width).toBe(480);
  await page.setViewportSize({ width: 950, height: 720 });
  await expect.poll(width).toBe(limited);
  const box = await edge.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  for (const cancel of [true, false]) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 50, y, { steps: 4 });
    await expect.poll(width).toBe(limited - 50);
    expect(await saved()).toBe(480);
    if (cancel) {
      await page.keyboard.press("Escape");
      await expect.poll(width).toBe(limited);
    }
    await page.mouse.up();
    await expect.poll(saved).toBe(cancel ? 480 : limited - 50);
  }
  await page.reload();
  await expect.poll(width).toBe(limited - 50);
  await page.setViewportSize({ width: 750, height: 720 });
  await edge.press("Home");
  await expect.poll(width).toBe(170);
  await page.setViewportSize({ width: 950, height: 720 });
  await edge.press("Enter");
  await expect.poll(width).toBe(280);
});

test("Agent and output panels restore preferred sizes after temporary window constraints", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 1100 });
  await page.goto("/#model");
  const agent = page.locator(".fq-nav").getByRole("button", { name: "FlagQAI Agent" });
  if (await agent.getAttribute("aria-expanded") !== "true") await agent.click();
  const chat = page.getByRole("separator", { name: "Resize Agent", exact: true });
  const output = page.getByRole("separator", { name: "Resize model errors panel" });
  await chat.press("End");
  await output.press("End");
  const size = async (element, dim) => Math.round((await element.boundingBox())[dim]);
  const chatWidth = () => size(page.locator(".fq-app > .fq-agent-right"), "width");
  const panelHeight = () => size(page.locator(".fq-model-center > .fq-errors"), "height");
  await expect.poll(chatWidth).toBe(580);
  await expect.poll(panelHeight).toBe(500);
  await page.setViewportSize({ width: 960, height: 500 });
  await expect.poll(chatWidth).toBeLessThan(580);
  await expect.poll(panelHeight).toBeLessThan(500);
  await expect(chat).toHaveAttribute("aria-valuenow", String(await chatWidth()));
  await expect(output).toHaveAttribute("aria-valuenow", String(await panelHeight()));
  await page.setViewportSize({ width: 1800, height: 1100 });
  await expect.poll(chatWidth).toBe(580);
  await expect.poll(panelHeight).toBe(500);
  await output.dblclick();
  await expect.poll(panelHeight).toBe(180);
});

test("completed Python output shares its status row with run details", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 900 });
  await page.goto("/#model");
  const button = name => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("print('compact output')");
  await button("Run Python").click();
  const status = page.getByRole("status", { name: "Python run status" });
  await expect(status).toHaveText("Completed", { timeout: 18000 });
  const details = button("Run details");
  const footer = page.locator(".fq-model-center > .fq-editor-status");
  const title = page.locator(".fq-python-console > .fq-pane-title");
  const top = await footer.boundingBox();
  const end = await title.boundingBox();
  expect(end.y + end.height - top.y).toBeLessThanOrEqual(106);
  await expect(footer).not.toContainText("Script completed");
  await expect(page.locator(".fq-python-result-toolbar")).toBeHidden();
  await details.press("Enter");
  await expect(page.locator(".fq-python-run-details")).toContainText("execution");
  await details.click();
  await expect(page.locator(".fq-python-run-details")).toBeHidden();
  await button("Collapse bottom panel").click();
  await expect(footer).toContainText("Script completed");
});
