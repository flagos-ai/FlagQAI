import { test, expect } from "@playwright/test";
test("example previews, pinned tabs, retained edits and scratch survive reload", async ({
  page,
}) => {
  await page.goto("/#model");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("# original draft");
  await btn("Models").click();
  await btn("Examples").click();
  await btn("Helper scripts").click();
  const a = "compare_states.py",
    b = "cost_reference.py";
  await btn(a).click();
  await expect(btn("Keep open " + a)).toBeVisible();
  await btn(b).click();
  await expect(btn("Switch to " + b)).toBeVisible();
  await expect(btn("Switch to " + a)).toHaveCount(0);
  await btn(b).dblclick();
  await expect(btn("Keep open " + b)).toHaveCount(0);
  await btn(a).click();
  await expect(btn("Keep open " + a)).toBeVisible();
  await editor.fill("# custom");
  await expect(btn("Keep open " + a)).toHaveCount(0);
  await btn("Switch to " + a).dragTo(btn("Switch to " + b));
  await expect(
    page.locator(".fq-project-tabs [draggable]").first(),
  ).toContainText(a);
  await page.reload();
  await expect(editor).toHaveValue("# custom");
  await btn("Close " + a + " (draft retained)").click();
  await btn("Retained drafts (1)").click();
  await btn("Reopen Models / " + a).click();
  await expect(editor).toHaveValue("# custom");
  await btn("Scratch").click();
  await expect(editor).toHaveValue("# original draft");
});
test("basic suggestions, diagnostics, style and wrapping", async ({ page }) => {
  await page.goto("/#model");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("import flagquantum as fq\n\ncircuit = fq.");
  await expect(
    page.getByRole("listbox", { name: "Code suggestions" }),
  ).toBeVisible();
  await editor.press("Tab");
  await expect(editor).toHaveValue(/fq\.Circuit\(2\)$/);
  await editor.fill("if True print(42)");
  await page.locator(".fq-line-error").first().click();
  await btn("Fix with Agent").click();
  await expect(page.getByLabel("Edit instructions")).toHaveValue(
    /Fix the error/,
  );
  await btn("Close edit").click();
  await btn("Editor tools").click();
  await btn("Editor settings").click();
  await page.getByLabel("Font size").selectOption("16");
  await page.getByLabel("Indentation").selectOption("2");
  await btn("Apply").click();
  await expect(editor).toHaveCSS("font-size", "16px");
  await editor.fill("");
  await editor.press("Tab");
  await expect(editor).toHaveValue("  ");
  await btn("Editor tools").click();
  await btn("Editor settings").click();
  await page.getByLabel("Word wrap (Monaco)").check();
  await btn("Apply").click();
  await expect(page.locator(".monaco-editor .view-lines").first()).toHaveCSS(
    "font-size",
    "16px",
  );
  await page.reload();
  await expect(page.locator(".monaco-editor .view-lines").first()).toHaveCSS(
    "font-size",
    "16px",
  );
});

test("inline review snapshots explicit files and auto context follows the selection without submitting", async ({
  page,
}) => {
  await page.goto("/#model");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const agent = page.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  const context = page.locator(".fq-context-source");
  await click("Models");
  await click("Examples");
  await click("Helper scripts");
  await click("compare_states.py");
  await click("Keep open compare_states.py");
  await editor.fill("x = 2\n");
  await click("Scratch");
  await editor.fill("a = 1\nprint(a)\n");
  await editor.press("ArrowLeft");
  for (let i = 0; i < 8; i++) await editor.press("Shift+ArrowLeft");
  await expect(context).toContainText("L2");
  await expect(
    page.getByRole("button", { name: "Auto context", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await click("AI Edit");
  await expect(page.locator(".fq-inline-edit")).toBeVisible();
  await expect(page.locator("dialog.fq-inline-edit")).toHaveCount(0);
  await expect(page.locator(".fq-edit-scroll pre")).toHaveText("print(a)");
  await click("Files (1)");
  await page.locator(".fq-edit-files input").first().check();
  await expect(page.locator(".fq-edit-scroll pre")).toHaveText([
    "print(a)",
    "x = 2",
  ]);
  await click("Close compare_states.py (draft retained)");
  await expect(page.locator(".fq-inline-edit [role=alert]")).toContainText(
    "document changed",
  );
  await expect(page.locator(".fq-inline-edit button.primary")).toBeDisabled();
  await click("Close edit");
  await expect(editor).toHaveValue("a = 1\nprint(a)\n");
});
