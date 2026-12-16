import { test, expect } from "@playwright/test";

test("IDE panel toggles preserve the explorer and remember layout", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#model");
  const sidebar = page.locator(".fq-app > .fq-sidebar:not(.fq-agent-right)");
  const side = page.getByRole("button", {
    name: "Project sidebar",
    exact: true,
  });
  const panel = page.getByRole("button", { name: "Bottom panel", exact: true });
  await expect(sidebar).toBeVisible();
  const before = (await page.locator(".fq-main").boundingBox()).width;
  await side.click();
  await expect(sidebar).toBeHidden();
  await expect(sidebar).toHaveCount(1);
  await expect
    .poll(async () => (await page.locator(".fq-main").boundingBox()).width)
    .toBeGreaterThan(before);
  await page.reload();
  await expect(side).toHaveAttribute("aria-pressed", "false");
  await page
    .locator(
      ".fq-main .fq-editor textarea:visible, .fq-main .monaco-editor .view-lines:visible",
    )
    .first()
    .click();
  await page.keyboard.press("ControlOrMeta+b");
  await expect(sidebar).toBeVisible();
  const open = await panel.getAttribute("aria-pressed");
  await panel.click();
  await expect(panel).not.toHaveAttribute("aria-pressed", open);
  await page.keyboard.press("ControlOrMeta+j");
  await expect(panel).toHaveAttribute("aria-pressed", open);
});
