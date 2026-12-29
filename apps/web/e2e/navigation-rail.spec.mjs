import { test, expect } from "@playwright/test";

test("navigation stays reachable in short viewports and preserves drafts", async ({
  page,
}, testInfo) => {
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const draft = "# Navigation must preserve unsaved research\n";
  await editor.fill(draft);
  const rail = page.getByRole("navigation", { name: "Research workspace" });
  const agent = rail.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await agent.getAttribute("aria-expanded")) !== "true")
    await agent.click();
  const chat = page.getByRole("textbox", {
    name: "Message FlagQAI",
    exact: true,
  });
  await chat.fill("Keep this unsent research question.");
  for (const [width, height] of [
    [1440, 900],
    [1024, 600],
    [800, 400],
  ]) {
    await page.setViewportSize({ width, height });
    for (const [label, hash] of [
      ["Synthesis", "synthesis"],
      ["Circuits", "program"],
      ["Jobs", "jobs"],
      ["Editor", "model"],
    ]) {
      const button = rail.getByRole("button", { name: label, exact: true });
      await button.focus();
      await button.press("Enter");
      await expect(page).toHaveURL(new RegExp(`#${hash}$`));
      await expect(button).toHaveAttribute("aria-current", "page");
      await expect(rail.locator('[aria-current="page"]')).toHaveCount(1);
    }
    const settings = page.getByRole("button", {
      name: "Workspace settings",
      exact: true,
    });
    await settings.press("Enter");
    const guide = page
      .getByRole("dialog")
      .getByRole("button", { name: "Quick start", exact: true });
    await guide.focus();
    await expect(guide).toBeInViewport();
    await guide.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: "FlagQuantum guide",
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await dialog.press("Escape");
    await rail.getByRole("button", { name: "Editor", exact: true }).click();
    await page.screenshot({
      path: testInfo.outputPath(`navigation-${width}-${height}.png`),
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  if ((await agent.getAttribute("aria-expanded")) !== "true")
    await agent.click();
  await expect(editor).toHaveValue(draft);
  await expect(chat).toHaveValue("Keep this unsent research question.");
  await page.reload();
  await expect(editor).toHaveValue(draft);
  await expect(chat).toHaveValue("Keep this unsent research question.");
});

test("navigation uses workflow order and finds legacy destinations in the palette", async ({
  page,
}) => {
  await page.goto("/#model");
  const rail = page.getByRole("navigation", { name: "Research workspace" });
  await expect(rail.locator("button span")).toHaveText([
    "Editor",
    "Synthesis",
    "Circuits",
    "Jobs",
    "Experiments",
    "Agent",
  ]);
  await expect(rail).toHaveCSS("width", "48px");
  for (const [query, label, hash] of [
    ["Go to Quantum", "Circuits", "program"],
    ["Go to Model", "Editor", "model"],
    ["Go to Jobs", "Jobs", "jobs"],
  ]) {
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search commands" }).fill(query);
    await page.getByRole("option", { name: "Go to " + label }).click();
    await expect(page).toHaveURL(new RegExp("#" + hash + "$"));
    await expect(
      rail.getByRole("button", { name: label, exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      rail.getByRole("button", { name: "Expand navigation" }),
    ).toBeVisible();
  }
});

test("navigation keeps the editor toolbar aligned with docked panels", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  await page.goto("/#model");
  const toolbar = page.locator(".fq-source-bar");
  const setup = toolbar.getByRole("button", { name: "Run configuration" });
  const agent = page
    .getByRole("navigation", { name: "Research workspace" })
    .getByRole("button", { name: "FlagQAI Agent", exact: true });
  if ((await agent.getAttribute("aria-expanded")) === "true")
    await agent.click();

  async function checkRow(selector) {
    await expect(page.locator(selector)).toBeVisible();
    await expect(setup.getByText("Run setup")).toBeVisible();
    await expect(
      toolbar.getByRole("button", { name: "Save", exact: true }),
    ).toBeVisible();
    await expect
      .poll(async () => {
        const row = await toolbar.boundingBox();
        const pane = await page.locator(selector).boundingBox();
        return Math.abs(row.y + row.height - pane.y - pane.height);
      })
      .toBeLessThanOrEqual(1);
  }

  await checkRow(".fq-model-library-tabs");
  await setup.click();
  await checkRow(".ex-heading");
  await setup.click();
  await agent.click();
  await checkRow(".fq-agent-header");
});

test("navigation keeps the command palette anchored across pages and docked Agent", async ({
  page,
}) => {
  await page.route("**/api/{experiments,jobs}", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const palette = page.locator(".fq-command-launch");
  const toggles = page.locator(".fq-header .fq-panel-switches button");
  const geometry = () =>
    page
      .locator(
        ".fq-header .fq-command-launch, .fq-header .fq-panel-switches button, .fq-header .fq-compute-trigger, .fq-header .fq-theme-button",
      )
      .evaluateAll((items) =>
        items.map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height].map(Math.round);
        }),
      );
  for (const width of [1440, 1024, 800, 720]) {
    await page.setViewportSize({ width, height: 650 });
    await button("Editor").click();
    await expect(palette.locator("span")).toBeVisible();
    await expect(toggles).toHaveCount(2);
    for (const toggle of await toggles.all()) {
      if (width > 720) await expect(toggle).toBeVisible();
      else await expect(toggle).toBeHidden();
      await expect(toggle).toBeEnabled();
    }
    const initial = await geometry();
    for (const name of ["Synthesis", "Circuits", "Jobs"]) {
      await button(name).click();
      await expect(button(name)).toHaveAttribute("aria-current", "page");
      expect(await geometry()).toEqual(initial);
      for (const toggle of await toggles.all())
        await expect(toggle).toBeDisabled();
      if (name === "Synthesis") {
        await expect(
          page.locator(".fq-app > .fq-sidebar:not(.fq-agent-right)"),
        ).toBeHidden();
      }
      if (name !== "Jobs") {
        const bar = page.locator(
          name === "Circuits" ? ".fq-circuit-header" : ".fq-synthesis-toolbar",
        );
        await expect(bar).toHaveCSS("height", "44px");
        await expect(
          bar.getByRole("button", {
            name: name === "Circuits" ? "Gate reference" : "Run setup",
          }),
        ).toBeInViewport();
      }
    }
    await button("Experiments").click();
    const folders = page.locator(".fq-ex-hub .rc-folders button");
    await expect(folders).toHaveCount(4);
    const tops = await folders.evaluateAll((items) =>
      items.map((el) => el.offsetTop),
    );
    expect(tops[0]).toEqual(tops[1]);
    expect(tops[2]).toEqual(tops[3]);
    await page.keyboard.press("Escape");
    await button("FlagQAI Agent").click();
    await expect(page.locator(".fq-agent-header")).toHaveCSS("height", "44px");
    expect(await geometry()).toEqual(initial);
    await button("FlagQAI Agent").click();
    await button("Editor").click();
    expect(await geometry()).toEqual(initial);
    for (const toggle of await toggles.all())
      await expect(toggle).toBeEnabled();
  }
});

test("compact editor keeps commands reachable without wrapping", async ({ page }) => {
  await page.goto("/#model");
  const agent = page.locator(".fq-nav").getByRole("button", { name: "FlagQAI Agent" });
  if (await agent.getAttribute("aria-expanded") === "true") await agent.click();
  const bar = page.locator(".fq-source-bar");
  const button = name => bar.getByRole("button", { name, exact: true });
  for (const width of [750, 390]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(bar).toHaveCSS("height", "44px");
    for (const name of ["Save", "Run Python", "Editor tools"])
      await expect(button(name)).toBeInViewport({ ratio: 0.99 });
    await button("Editor tools").click();
    const focus = button("Focus model editor");
    await expect(focus).toBeVisible();
    expect(await focus.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await focus.press("Escape");
    await expect(button("Editor tools")).toBeFocused();
  }
  await button("Source language").click();
  await button("OpenQASM").click();
  await expect(button("Compile")).toBeInViewport();
});
