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
    const guide = rail.getByRole("button", { name: "Learn more", exact: true });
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
    "Workspace",
    "Learn more",
  ]);
  await rail.getByRole("button", { name: "Collapse navigation" }).click();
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
