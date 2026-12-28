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
