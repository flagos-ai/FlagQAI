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
    page.getByRole("dialog", { name: "Agent connection" }),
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
  await expect.poll(() => status.locator("span").evaluate(el =>
    el.scrollWidth <= el.clientWidth
  )).toBe(true);
  // Wait beyond the previous polling interval to catch background retries.
  await page.waitForTimeout(2200);
  expect(requests).toEqual(["GET", "GET"]);
  await page.getByRole("button", { name: "Retry loading", exact: true }).click();
  await expect(status).toHaveText("Run not found");
  await page.getByRole("button", { name: "Dismiss missing run" }).click();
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
      const focused = panel.locator("button:focus-visible");
      await expect(focused).toBeInViewport({ ratio: 1 });
      await expect(focused).toHaveAccessibleName(/\S/);
      await page.keyboard.press("Home");
      await expect(focused).toBeInViewport({ ratio: 1 });
    }
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(tools).toBeFocused();
  });
});
