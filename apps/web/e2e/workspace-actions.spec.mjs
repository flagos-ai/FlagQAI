import { test, expect } from "@playwright/test";
import { openWorkspaceAction } from "./workspace-actions.mjs";

test("workspace actions disclose keyboard-accessible dialogs and preserve drafts", async ({
  page,
}, testInfo) => {
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const draft = "# Keep the unsaved editor while opening workspace tools\n";
  await editor.fill(draft);
  const agent = page.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await agent.getAttribute("aria-expanded")) !== "true")
    await agent.click();
  const chat = page.getByRole("textbox", {
    name: "Message FlagQAI",
    exact: true,
  });
  await chat.fill("Keep this unsent question.");
  const jobsBefore = await (await page.request.get("/api/jobs")).json();
  const runsBefore = await (await page.request.get("/api/python/runs")).json();
  const trigger = page.getByRole("button", {
    name: "Workspace settings",
    exact: true,
  });
  const menu = page.getByRole("dialog", { name: "Workspace settings" });
  const header = page.locator(".fq-header");
  await expect(header).toHaveCSS("height", "38px");
  for (const brand of ["FlagQuantum", "FlagOS"]) {
    const logo = header.getByRole("img", { name: brand });
    await expect(logo).toBeVisible();
    await expect
      .poll(() => logo.evaluate((img) => img.naturalWidth))
      .toBeGreaterThan(0);
  }
  await expect(header.locator(".fq-compute-trigger")).toBeVisible();
  await expect(
    header.locator(".fq-disk-launch, .fq-partner-logos, .fq-ssh-launch"),
  ).toHaveCount(0);
  await trigger.focus();
  await trigger.press("Enter");
  await expect(menu.getByLabel("Search settings")).toBeFocused();
  await menu.getByLabel("Search settings").fill("about");
  await menu.getByLabel("Search settings").press("Enter");
  await expect(menu.getByRole("img", { name: "FlagOS" })).toBeVisible();
  await menu.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Space");
  const research = menu.getByRole("button", { name: "Research", exact: true });
  await research.focus();
  await research.press("Enter");
  const library = page.getByRole("dialog", {
    name: "Research packages",
    exact: true,
  });
  await expect(library).toBeVisible();
  await library.press("Escape");
  await expect(library).toHaveCount(0);
  await expect(menu).toBeHidden();
  await openWorkspaceAction(page, "Backups");
  const backups = page.getByRole("dialog", {
    name: "Workspace backups",
    exact: true,
  });
  await expect(backups).toBeVisible();
  await backups.press("Escape");
  await expect(backups).toHaveCount(0);
  await expect(menu).toBeHidden();
  await openWorkspaceAction(page, "Quick start");
  const guide = page.getByRole("dialog", {
    name: "FlagQuantum guide",
    exact: true,
  });
  await expect(guide).toBeVisible();
  await guide.press("Escape");
  await expect(guide).toHaveCount(0);
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(editor).toHaveValue(draft);
  await expect(chat).toHaveValue("Keep this unsent question.");
  for (const width of [1440, 1024, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await trigger.click();
    const bounds = await menu.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: testInfo.outputPath(`workspace-actions-${width}.png`),
      fullPage: true,
    });
    await menu.press("Escape");
  }
  await page.reload();
  await expect(editor).toHaveValue(draft);
  await expect(chat).toHaveValue("Keep this unsent question.");
  expect(
    (await (await page.request.get("/api/jobs")).json()).map((item) => item.id),
  ).toEqual(jobsBefore.map((item) => item.id));
  expect(
    (await (await page.request.get("/api/python/runs")).json()).map(
      (item) => item.id,
    ),
  ).toEqual(runsBefore.map((item) => item.id));
});

test("Changes opens disk review from the project rail", async ({ page }) => {
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Open project").click();
  await button("Open folder").click();
  await button("Source control").waitFor();
  await expect(button("Source control")).toHaveText("Git");
  await expect(button("Open remote folder")).toHaveCount(0);
  await expect(button("Change project")).toHaveCount(0);
  await expect(button("Deleted files")).toBeVisible();
  const changes = page.locator(".fq-nav .fq-disk-launch");
  await changes.click();
  await expect(
    page.getByRole("region", { name: "Review disk changes" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(changes).toHaveAttribute("aria-current", "page");
  await button("Experiments").click();
  await expect(page.getByRole("region", { name: "Experiments" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Review disk changes" }),
  ).toBeHidden();
  await changes.click();
  await page.getByRole("button", { name: "Close file review" }).click();
  await expect(button("Editor")).toHaveAttribute("aria-current", "page");
});

test("empty Changes view uses the full pane and follows the workspace language", async ({ page }) => {
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Open project").click();
  await button("Create new").click();
  await page.getByLabel("Project directory", { exact: true }).fill("empty-review-" + Date.now());
  await button("Create folder").click();
  await button("Changes").click();
  const review = page.locator(".fq-disk-review");
  await expect(review.getByText("No tracked source files")).toBeVisible();
  await expect(review.locator("aside")).toHaveCount(0);
  await button("Workspace settings").click();
  await button("简体中文").click();
  await page.keyboard.press("Escape");
  await expect(review.getByText("暂无跟踪的源文件")).toBeInViewport();
  await button("关闭文件审查").click();
  await expect(button("编辑器")).toHaveAttribute("aria-current", "page");
});
