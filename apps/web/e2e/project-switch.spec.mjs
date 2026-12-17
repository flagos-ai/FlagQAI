import { test, expect } from "@playwright/test";

test("local project switch keeps same-name drafts and scopes circuit jobs across reload", async ({
  page,
}, info) => {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const choose = page.getByRole("combobox", { name: "Switch project" });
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
  const first = await choose.inputValue();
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
  await page.locator(".fq-synth-config").getByRole("button", { name: /Fourier transform/ }).click();
  await button("Toggle constraints").click();
  const size = page.locator(".fq-build-settings").getByLabel("Register size");
  await size.selectOption("5");
  await choose.selectOption("open");
  await create("pair-b");
  const second = await choose.inputValue();
  expect(second).not.toEqual(first);
  await expect(editor).toHaveValue("");
  await expect(panel.locator(".fq-project-outputs")).toHaveCount(0);
  await editor.fill("// second project");
  await page.reload();
  await expect(editor).toHaveValue("// second project");
  await choose.selectOption(first);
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
  await choose.selectOption(second);
  await expect(editor).toHaveValue("// second project");
  await expect(page.locator(".ex-inspector")).toHaveCount(0);
});
