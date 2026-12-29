import { useDarkTheme } from "./workspace-actions.mjs";
import { test, expect } from "@playwright/test";
test("synthesis studio saves SDK plans and preserves the editor", async ({
  page,
}, info) => {
  test.setTimeout(125000);
  page.setDefaultTimeout(6500);
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const draft = "# keep draft\nprint('hello synthesis')";
  await editor.fill(draft);
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Synthesis").click();
  const view = page.locator(".fq-synthesis-content");
  const panel = page.locator(".fq-synth-config");
  await btn("Programs").click();
  await panel.getByRole("button", { name: /Fourier transform/ }).click();
  const banner = view.locator(".fq-synth-banner");
  await expect(banner).toHaveCSS("background-image", "none");
  await expect(banner).toHaveCSS("background-color", "rgb(255, 255, 255)");
  expect((await banner.boundingBox()).height).toBeLessThan(80);
  await btn("Concept").click();
  const basis = page.getByRole("slider", { name: "Input k" });
  await basis.press("ArrowRight");
  await expect(view.locator(".fq-lens")).toContainText("4/16");
  await btn("Circuit").click();
  await expect(view.locator(".fq-build-plan")).toBeVisible();
  await btn("Full script").click();
  await expect(view).toContainText("synth.synthesize");
  await expect(view).not.toContainText("fq.run(");
  await btn("Source").click();
  await expect(view.locator(".fq-lens")).toHaveCount(0);
  await expect(view.locator(".fq-source-pane")).toBeVisible();
  await expect(view.locator(".fq-studio-bottom")).toHaveCount(0);
  await page.mouse.move(500, 100);
  await page.screenshot({
    path: info.outputPath("source.png"),
    animations: "disabled",
  });
  const result = page.locator(".fq-studio-right dl");
  await btn("Synthesize circuit").click();
  await expect(result).toContainText("Qubits4", { timeout: 45000 });
  await expect(view.locator(".fq-preview-viewport svg").first()).toBeVisible();
  await expect(btn("Semantic")).toHaveAttribute("aria-pressed", "true");
  await view.locator(".fq-semantic-block").first().click();
  await expect(btn("Collapse")).toBeVisible();
  await btn("Collapse").click();
  await btn("Physical").click();
  const phase = view
    .getByRole("button", { name: /Inspect CPHASE gate/ })
    .first();
  await expect(phase.locator("circle")).toHaveCount(1);
  await expect(phase.locator("text").first()).toHaveText("P");
  const row = (text) =>
    view
      .locator(".fq-studio-code .view-line")
      .filter({ hasText: text })
      .first();
  const operation = view.getByRole("combobox", { name: "Semantic operation" });
  await expect(operation.locator("option:checked")).toContainText(
    "Fourier transform",
  );
  await expect(btn("Next operation")).toBeDisabled();
  await expect(btn("Play gate sequence")).toHaveCount(0);
  await expect(view.locator(".fq-preview-gate-details")).toHaveCount(0);
  await row("import").click();
  await expect(view.locator(".fq-link-info")).toContainText("No mapped gates");
  await row("qft(x)").click();
  await expect(view.locator('[data-linked="true"]')).toHaveCount(12);
  await btn("Advanced debug").click();
  await btn("Play gate sequence").click();
  await expect(
    page.getByRole("slider", { name: "Gate position" }),
  ).not.toHaveValue("1");
  await row("allocate").click();
  await expect(btn("Play gate sequence")).toBeVisible();
  await expect(view.locator('[data-linked="true"]')).toHaveCount(0);
  await phase.click();
  await expect(view.locator(".fq-link-info")).toContainText("L7");
  await expect(view.locator(".fq-synth-linked-line").first()).toBeVisible();
  await expect(view.locator(".fq-preview-gate-details")).toContainText(
    "CPHASE",
  );
  await expect(
    view.locator(".fq-preview-gate-details code").first(),
  ).toBeVisible();
  await expect(page.locator(".fq-studio-mix")).toContainText("CPHASE6");
  const step = page.getByRole("slider", { name: "Gate position" });
  await btn("Next gate").click();
  await expect(step).toHaveValue("3");
  await btn("Previous gate").click();
  await expect(step).toHaveValue("2");
  await btn("Play gate sequence").click();
  await expect(step).not.toHaveValue("2");
  await btn("Pause gate sequence").click();
  await step.press("End");
  await expect(step).toHaveValue("12");
  await btn("Link source").click();
  await expect(view.locator(".fq-source-pane")).toBeHidden();
  const canvas = await view.locator(".fq-preview-viewport").boundingBox();
  expect(canvas.width).toBeGreaterThan((await view.boundingBox()).width * 0.9);
  await btn("Link source").click();
  await btn("Output").click();
  await expect(view).toContainText("qft-4q-width-free.fqx");
  await btn("Circuit").click();
  await expect(result).toContainText("Gates12");
  // 0.4.0 archives preserve submission order, the pinned snapshot schedules layers.
  await expect(result).toContainText(
    process.env.FQ_STUDIO_SDK === "0.4.0" ? "Depth11" : "Depth8",
  );
  await expect(step).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("resources.png"),
    animations: "disabled",
  });
  await useDarkTheme(page);
  await expect(banner).toHaveCSS("background-image", /gradient/);
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.screenshot({
    path: info.outputPath("dark.png"),
    animations: "disabled",
  });
  await expect(view).toBeVisible();
  const viewport = view.locator(".fq-preview-viewport");
  expect(
    await viewport.evaluate((n) => n.scrollWidth - n.clientWidth),
  ).toBeLessThan(2);
  await page.getByTitle("Actual circuit size").click();
  expect(
    await viewport.evaluate((n) => n.scrollWidth - n.clientWidth),
  ).toBeGreaterThan(0);
  await page.getByTitle("Fit circuit to width").click();
  expect(
    await view.evaluate((n) => n.scrollWidth - n.clientWidth),
  ).toBeLessThan(2);
  await page.setViewportSize({ width: 1440, height: 930 });
  await btn("Toggle constraints").click();
  await page
    .locator(".fq-build-settings")
    .getByLabel("Objective")
    .selectOption("depth");
  await expect(result).toHaveCount(0);
  await expect(view.locator(".fq-link-info")).toHaveCount(0);
  await page
    .locator(".fq-build-settings")
    .getByLabel("Topology")
    .selectOption("line");
  await btn("Programs").click();
  await panel.getByRole("button", { name: /Polynomial/ }).click();
  await btn("Full script").click();
  await expect(view).toContainText('topology="line"');
  await btn("Synthesize circuit").click();
  await expect(result).toBeVisible({ timeout: 45000 });
  await btn("Output").click();
  await expect(view).toContainText("polynomial-depth-line.fqx");
  await btn("Circuit").click();
  await btn("Toggle constraints").click();
  await expect(view.locator(".fq-semantic-block").first()).toBeVisible();
  await expect(view.locator(".fq-module-cost")).toContainText("Compute / undo");
  await page.screenshot({ path: info.outputPath("modules.png") });
  await expect(result).toContainText("Gates18");
  await btn("Logical").click();
  await expect(result).toContainText("Gates18");
  await expect(view.locator(".fq-module-cost")).toContainText("Aux");
  await btn("Physical").click();
  await expect(result).toContainText("Gates131");
  await expect(view.locator(".fq-module-cost")).toContainText("Routing");
  await btn("Zoom in").click();
  const mini = view.locator(".fq-map");
  const rect = await mini.boundingBox();
  await mini.click({ position: { x: rect.width - 3, y: 10 } });
  await expect
    .poll(() => viewport.evaluate((n) => n.scrollLeft))
    .toBeGreaterThan(500);
  const box = await viewport.boundingBox();
  await page.mouse.move(box.x + 15, box.y + 5);
  const before = await viewport.evaluate((n) => n.scrollLeft);
  await page.mouse.down();
  await page.mouse.move(box.x + 155, box.y + 5, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(() => viewport.evaluate((n) => n.scrollLeft))
    .toBeLessThan(before);
  await btn("Zoom out").click();
  await btn("Fit").click();
  await expect
    .poll(() => viewport.evaluate((n) => n.scrollWidth - n.clientWidth))
    .toBeLessThan(2);
  await btn("Semantic").click();
  await expect(operation.locator("option:checked")).toContainText("Multiply");
  await btn("Next operation").click();
  await expect(operation.locator("option:checked")).toContainText("Add");
  await expect(view.locator(".fq-link-info")).toContainText("L3");
  await btn("Previous operation").click();
  await expect(view.locator(".fq-link-info")).toContainText("L2");
  await operation.selectOption({
    index: (await operation.locator("option").count()) - 1,
  });
  await expect(operation.locator("option:checked")).toContainText("Uncompute");
  await btn("Advanced debug").click();
  await step.press("End");
  await expect(step).toHaveValue("131");
  await expect(
    view.locator(".fq-pan-view [aria-pressed=true]").first(),
  ).toBeInViewport();
  await step.press("Home");
  await expect(view.locator(".fq-preview-gate-details")).toContainText(
    "Input preparation",
  );
  await expect(view.locator(".fq-synth-linked-line")).toHaveCount(0);
  await row("square =").click();
  await expect(view.locator(".fq-link-info")).toContainText("L2");
  await expect(view.locator(".fq-circuit-sources")).toContainText(
    "qint.multiply",
  );
  const first = await step.inputValue();
  await row("return").click();
  await expect(view.locator(".fq-link-info")).toContainText("L3");
  await expect(view.locator(".fq-circuit-sources")).toContainText("qint.add");
  await step.fill(first);
  await expect(view.locator(".fq-link-info")).toContainText("L2");
  await expect(view.locator(".fq-circuit-sources")).toContainText(
    "source line 2",
  );
  await btn("Play gate sequence").click();
  await btn("Advanced debug").click();
  await expect(step).toHaveCount(0);
  await expect(view.locator(".fq-preview-gate-details")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("mapping.png") });
  await btn("Advanced debug").click();
  await expect(btn("Play gate sequence")).toBeVisible();
  await btn("Programs").click();
  await panel.getByRole("button", { name: /Current editor/ }).click();
  await btn("Run full script").click();
  await expect(view.locator(".fq-synth-output pre")).toContainText(
    "hello synthesis",
    { timeout: 25000 },
  );
  await btn("Open Python in Editor").click();
  await expect(editor).toHaveValue(draft);
});

test("synthesis studio edits, validates, persists and compiles a user program", async ({
  page,
}, info) => {
  test.setTimeout(100000);
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const edit = async (text) => {
    await page.locator(".fq-studio-code .view-lines").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(text);
  };
  await btn("Programs").click();
  await page
    .getByRole("button", { name: /Fourier transform/ })
    .first()
    .click();
  await edit("# modified template");
  await expect(page.locator(".fq-lens")).toHaveCount(0);
  await btn("Circuit").click();
  await expect(page.locator(".fq-build-plan")).toBeVisible();
  await btn("Source").click();
  await btn("Programs").click();
  await btn("New program").click();
  await edit("def main(:");
  await expect(page.locator(".fq-syntax-link")).toContainText("Line 1");
  await expect(btn("Synthesize circuit")).toBeDisabled();
  await edit("def main(x: int, y: int) -> int:\n    return x + y + 1");
  await btn("Toggle constraints").click();
  await page.getByLabel("Max depth").fill("300");
  await btn("Full script").click();
  await expect(page.locator(".fq-studio-bottom pre")).toContainText(
    "max_depth=300",
  );
  await page.reload();
  await btn("Full script").click();
  await expect(page.locator(".fq-studio-bottom pre")).toContainText(
    "return x + y + 1",
  );
  await btn("Toggle constraints").click();
  await expect(page.getByLabel("Max depth")).toHaveValue("300");
  await btn("Synthesize circuit").click();
  await expect(page.locator(".fq-studio-right dl")).toBeVisible({
    timeout: 25000,
  });
  await btn("Advanced debug").click();
  await page.getByRole("slider", { name: "Gate position" }).press("End");
  await expect(
    page.getByRole("slider", { name: "Gate position" }),
  ).toBeInViewport();
  await expect(page.locator(".fq-preview-gate-details")).toContainText(
    "Gate 49",
  );
  await expect(page.locator(".fq-link-info")).toContainText("Compiler mapping");
  await btn("Report").click();
  await expect(page.locator(".fq-resource-chart")).toBeVisible();
  await page.screenshot({
    path: info.outputPath("edited.png"),
    animations: "disabled",
  });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /GHZ state/ })
    .click();
  await page.getByLabel("Register size").selectOption("3");
  await page.getByLabel("Gate basis").selectOption("line");
  await btn("Synthesize circuit").click();
  await expect(page.locator(".fq-studio-right dl")).toContainText("Qubits3", {
    timeout: 25000,
  });
  await expect(page.locator(".fq-link-info")).toContainText("L6");
  await btn("Report").click();
  await page.getByLabel("Compare with").selectOption({ index: 1 });
  await expect(page.locator(".fq-compare-note")).toContainText("polynomial");
  await btn("Open circuit").click();
  await expect(page).toHaveURL(/#program$/);
});

test("synthesis studio compares real topology plans and reveals changed modules", async ({
  page,
}, info) => {
  page.setDefaultTimeout(6500);
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  // Other tests share the experiment archive and have already run the stock recipe.
  await page.locator(".fq-studio-code .view-lines").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("  # topology comparison");
  await expect(page.locator(".fq-synth-banner")).toContainText("copy");
  await btn("Compare").click();
  await btn("Synthesize baseline").click();
  await expect(btn("Synthesize linear chain")).toBeVisible({ timeout: 35000 });
  await btn("Synthesize linear chain").click();
  const table = page.locator(".fq-plan-table");
  await expect(table).toBeVisible({ timeout: 35000 });
  const gates = page.locator(".fq-plan-metrics strong").nth(2);
  await expect(gates).toHaveText(/^18 → \d{3}$/);
  await expect(table.locator("tr[data-changed=true]").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("plans.png") });
  await btn("Swap plans").click();
  await expect(gates).toHaveText(/^\d{3} → 18$/);
  await page.getByLabel("Changes only").check();
  await expect(table.locator("tr[data-changed=false]")).toHaveCount(0);
  await table.getByRole("button", { name: "Baseline" }).first().click();
  await expect(btn("Physical")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".fq-link-info")).toContainText("L2");
  await expect(page.locator(".fq-studio-right dl")).toContainText(/Gates\d{3}/);
  await btn("Compare").click();
  await expect(gates).toHaveText(/^\d{3} → 18$/);
  await btn("Edit constraints").click();
  await page
    .locator(".fq-build-settings")
    .getByLabel("Max qubits")
    .selectOption("15");
  await btn("Toggle constraints").click();
  await btn("Synthesize candidate").click();
  await expect(table).toBeVisible({ timeout: 35000 });
  const baseline = page.locator(".fq-plan-choices select").first();
  await expect(baseline.locator("option")).toHaveCount(3);
  await baseline.selectOption({ index: 2 });
  await expect(gates).toHaveText("18 → 18");
  await expect(table.locator("tr[data-changed=true]")).toHaveCount(0);
  await page.getByLabel("Changes only").check();
  await expect(page.getByText("No module changes.")).toBeVisible();
});

test("synthesis studio explores physical plans, filters the frontier and links heat", async ({
  page,
}, info) => {
  test.setTimeout(125000);
  page.setDefaultTimeout(6000);
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  await btn("Explore").click();
  await btn("Explore 4 plans").click();
  const panel = page.locator(".fq-explore");
  await expect(panel).toContainText("Completed 4 / 4", { timeout: 80000 });
  await page.screenshot({ path: info.outputPath("frontier.png") });
  await expect(panel.locator("tbody tr")).toHaveCount(4);
  await panel
    .getByRole("button", { name: "Apply", exact: true })
    .first()
    .click();
  await expect(panel).toContainText("Applied plan #2");
  await expect(panel.locator(".fq-recommend")).toContainText(
    "Current plan ranks first",
  );
  await btn("Toggle constraints").click();
  await expect(
    page.locator(".fq-build-settings").getByLabel("Objective"),
  ).toHaveValue("depth");
  await btn("Toggle constraints").click();
  await btn("Undo apply").click();
  await btn("Toggle constraints").click();
  await expect(
    page.locator(".fq-build-settings").getByLabel("Objective"),
  ).toHaveValue("width");
  await btn("Toggle constraints").click();
  await panel.getByLabel("Frontier only").check();
  expect(await panel.locator("tbody tr").count()).toBeLessThan(4);
  await panel.getByLabel("Frontier only").uncheck();
  await panel.getByLabel("Pareto X").selectOption("qubits");
  await panel.getByRole("button", { name: "Depth", exact: true }).click();
  await panel.getByLabel("Base 3").check();
  await panel.getByRole("button", { name: "Compare" }).first().click();
  await expect(page.locator(".fq-plan-metrics strong").nth(2)).toHaveText(
    /^\d{3} → 18$/,
  );
  await btn("Source").click();
  const heat = page.locator(".view-lines .fq-line-cost");
  await expect(heat.first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("heat.png") });
  await btn("Heatmap").click();
  await expect(heat).toHaveCount(0);
  await btn("Heatmap").click();
  await heat.first().click();
  await expect(btn("Physical")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".fq-link-info")).toContainText("L2");
});

test("synthesis studio explores both bases and keeps only successful costs", async ({
  page,
}) => {
  test.setTimeout(150000);
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  await btn("Toggle constraints").click();
  await page.getByLabel("Max depth").fill("30");
  await btn("Toggle constraints").click();
  await btn("Explore").click();
  await page.getByLabel("Include both gate bases").check();
  const panel = page.locator(".fq-explore");
  await expect(panel.locator("tbody tr")).toHaveCount(8);
  await btn("Explore 8 plans").click();
  await expect(btn("Stop after current")).toBeVisible();
  await expect(btn("Explore 8 plans")).toBeVisible({ timeout: 115000 });
  await expect(panel.locator("tbody details").first()).toBeVisible();
  await expect(
    panel.locator("tbody [data-changed=true]").first(),
  ).toBeVisible();
  await expect(panel.locator("tbody [data-changed=true] details")).toHaveCount(
    0,
  );
  await btn("Explore 8 plans").click();
  await btn("Stop after current").click();
  await expect(panel).toContainText("Completed 1 / 8", { timeout: 26000 });
});
test("synthesis studio preflight detects bounds and unsafe expressions", async ({
  page,
}, info) => {
  page.setDefaultTimeout(7000);
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  const analysis = page.locator(".fq-analysis");
  await expect(analysis).toContainText("Min 6 / 16");
  await expect(analysis).toContainText("0–4");
  await btn("Toggle constraints").click();
  await page
    .locator(".fq-build-settings")
    .getByLabel("Max qubits")
    .selectOption("5");
  await btn("Toggle constraints").click();
  await expect(analysis).toContainText("At least 6 qubits");
  await expect(btn("Synthesize circuit")).toBeDisabled();
  await btn("Adjust limits").click();
  await page
    .locator(".fq-build-settings")
    .getByLabel("Max qubits")
    .selectOption("16");
  await btn("Toggle constraints").click();
  await expect(btn("Synthesize circuit")).toBeEnabled();
  await analysis.getByRole("button", { name: /square/ }).click();
  await page.screenshot({ path: info.outputPath("preflight.png") });
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "def main(x: int, y: int) -> int:\n    return x - y",
  );
  await expect(analysis).toContainText("subtraction");
  await expect(btn("Synthesize circuit")).toBeDisabled();
  await analysis.locator(".fq-problem").click();
  await page.keyboard.insertText("+");
  await expect(analysis).toContainText("0–4");
  await expect(btn("Synthesize circuit")).toBeEnabled();
});

test("synthesis studio maps SDK errors to editable expressions", async ({
  page,
}) => {
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  await page.locator(".fq-studio-code .view-lines").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "def main(x: int, y: int) -> int:\n    return missing_helper(x) + y",
  );
  await btn("Synthesize circuit").click();
  const jump = page
    .locator(".fq-studio-bottom button")
    .filter({ hasText: /L2.*helper/ });
  await expect(jump).toBeVisible({ timeout: 16000 });
  await jump.click();
  await expect(page.locator(".fq-analysis")).toContainText("helper");
});

test("synthesis studio hardware mapping follows real target constraints", async ({
  page,
}, info) => {
  test.setTimeout(115000);
  page.setDefaultTimeout(6000);
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Fourier transform/ })
    .click();
  const panel = page.locator(".fq-build-settings");
  for (const topology of ["ring", "grid", "custom"]) {
    await btn("Toggle constraints").click();
    await panel.getByLabel("Topology").selectOption(topology);
    if (topology === "custom") {
      await panel.getByLabel("Device edges").fill("0-1, 2-3");
      await expect(btn("Synthesize circuit")).toBeDisabled();
      await panel.getByLabel("Device edges").fill("0-1, 0-2, 0-3");
      await panel.getByLabel("Gate basis").selectOption("custom");
      await page.screenshot({ path: info.outputPath("hardware.png") });
    }
    await btn("Toggle constraints").click();
    await btn("Synthesize circuit").click();
    await expect(page.locator(".fq-studio-right dl")).toContainText("Qubits4", {
      timeout: 25000,
    });
    await btn("Mapping").click();
    const mapping = page.locator(".fq-mapping");
    await expect(mapping.locator(".fq-map-node")).toHaveCount(4);
    await expect(mapping.locator(".fq-map-links button")).toHaveCount(
      topology === "custom" ? 3 : 4,
    );
    await expect(mapping).not.toContainText("Incomplete routing");
    await btn("Initial").click();
    await expect(mapping.locator(".fq-map-node").nth(1)).toContainText("L1");
    await btn("Final").click();
    await mapping.locator(".fq-map-links button").first().click();
    await mapping.getByLabel("Routing only").check();
    await expect(mapping.locator(".fq-map-gates button").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath(topology + ".png") });
    await mapping.locator(".fq-map-gates button").first().click();
    await expect(btn("Physical")).toHaveAttribute("aria-pressed", "true");
  }
  await btn("Compare").click();
  await expect(
    page.locator(".fq-plan-choices select").first().locator("option"),
  ).toHaveCount(3);
});
test("synthesis studio calibration simulates GHZ and compares plans", async ({
  page,
}, info) => {
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /GHZ/ })
    .click();
  await btn("Toggle constraints").click();
  const panel = page.locator(".fq-build-settings");
  await panel.getByLabel("Noise model").selectOption("ibm");
  await expect(btn("Synthesize circuit")).toBeDisabled();
  await panel.getByLabel("Register size").selectOption("3");
  await btn("Toggle constraints").click();
  await btn("Synthesize circuit").click();
  const noise = page.locator(".fq-noise");
  await expect(noise).toContainText("48.02%", { timeout: 28000 });
  await expect(noise).toContainText("46.95%");
  await page.screenshot({ path: info.outputPath("noise.png") });
  await btn("Explore").click();
  await btn("Explore 2 plans").click();
  await expect(page.getByRole("cell", { name: "5.02%" })).toHaveCount(2, {
    timeout: 35000,
  });
  await page.getByLabel("Recommendation goal").selectOption("tvd");
  await expect(page.locator(".fq-recommend")).toContainText(
    "Current plan ranks first",
  );
  await page.getByLabel("Pareto Y").selectOption("tvd");
  await expect(page.locator(".fq-front svg")).toHaveAttribute(
    "aria-label",
    "Depth × TVD",
  );
  await btn("Toggle constraints").click();
  await panel.getByLabel("Noise model").selectOption("off");
  await expect(panel.getByLabel("Topology")).toHaveValue("none");
});

test("synthesis studio recommends compatible plans and undoes a topology switch", async ({
  page,
}, info) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.goto("/#synthesis");
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  await btn("Toggle constraints").click();
  const topology = page.locator(".fq-build-settings").getByLabel("Topology");
  await topology.selectOption("line");
  await btn("Toggle constraints").click();
  await btn("Explore").click();
  await btn("Explore 4 plans").click();
  const pick = page.locator(".fq-recommend");
  await expect(pick).toContainText("Current plan ranks first", {
    timeout: 60000,
  });
  await pick.getByLabel("Recommendation goal").selectOption("gates");
  await pick.getByLabel("Allow topology changes").check();
  await expect(pick).toContainText("Linear chain → All-to-all");
  await expect(pick).toContainText("131 → 18");
  await page.screenshot({ path: info.outputPath("recommend.png") });
  await btn("Switch topology & apply").click();
  await expect(pick).toContainText("Current plan ranks first");
  await btn("Toggle constraints").click();
  await expect(topology).toHaveValue("none");
  await btn("Toggle constraints").click();
  await btn("Undo apply").click();
  await btn("Toggle constraints").click();
  await expect(topology).toHaveValue("line");
});
test("synthesis studio chip placement imports and routes on calibrated edges", async ({
  page,
}, info) => {
  // Two individual runs plus a four-plan sweep include SDK archive collection.
  test.setTimeout(210000);
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /GHZ/ })
    .click();
  await btn("Toggle constraints").click();
  const panel = page.locator(".fq-build-settings");
  await panel.getByLabel("Register size").selectOption("3");
  const upload = (chip) =>
    panel.locator("input[type=file]").setInputFiles({
      name: "chip.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(chip)),
    });
  await upload({ name: "Invalid", edges: [], readout: [0.1, 0.2] });
  await expect(panel.getByRole("alert")).toBeVisible();
  await upload({
    name: "Lab · 5Q",
    readout: [0.16, 0.17, 0.003, 0.004, 0.005],
    edges: [
      [0, 1, 0.15],
      [1, 2, 0.15],
      [2, 3, 0.004],
      [2, 4, 0.003],
    ],
  });
  await btn("Toggle constraints").click();
  await btn("Mapping").click();
  const map = page.locator(".fq-chip-map");
  await map.getByRole("button", { name: /^P2 ·/ }).click();
  await expect(map).toContainText("Readout 0.30%");
  const synthesize = async () => {
    const launch = btn("Synthesize circuit");
    await launch.click();
    // The workspace stays on Output while the SDK collects the artifacts.
    await expect(launch).toBeEnabled({ timeout: 55000 });
    await expect(btn("Mapping")).toHaveAttribute("aria-pressed", "true");
  };
  await synthesize();
  await expect(map).toContainText("Layouts evaluated");
  await expect(map).toContainText(/W0 → P[234].*W1 → P[234].*W2 → P[234]/);
  await page.screenshot({ path: info.outputPath("chip.png") });

  await expect(map).toContainText("→ 0.0190");
  await btn("Toggle constraints").click();
  await panel.getByLabel("Placement").selectOption("fixed");
  await btn("Toggle constraints").click();
  await synthesize();
  await expect(map).toContainText("W0 → P0");
  await btn("Toggle constraints").click();
  await panel.getByLabel("Placement").selectOption("auto");
  await btn("Toggle constraints").click();
  await expect(map).toContainText("→ 0.0190");
  await btn("Explore").click();
  await btn("Explore 4 plans").click();
  await expect(page.locator(".fq-explore")).toContainText("Completed 4 / 4", {
    timeout: 90000,
  });
  await btn("Mapping").click();
  await expect(map).toContainText("→ 0.0190");
});
test("synthesis studio compares multiple chips and applies a lower cost placement", async ({
  page,
}, info) => {
  await page.goto("/#synthesis");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /GHZ/ })
    .click();
  await btn("Toggle constraints").click();
  const panel = page.locator(".fq-build-settings");
  await panel.getByLabel("Register size").selectOption("3");
  await panel.getByLabel("Target chip").selectOption("1");
  await btn("Toggle constraints").click();
  await btn("Explore").click();
  await page
    .locator(".fq-chip-set")
    .getByRole("checkbox", { name: /FakePittsburgh/ })
    .check();
  test.setTimeout(180000);
  await btn("Explore 8 plans").click();
  const view = page.locator(".fq-explore");
  await expect(view).toContainText("Completed 8 / 8", { timeout: 150000 });
  await view.getByLabel("Pareto Y").selectOption("cost");
  await expect(view.getByLabel("Recommendation goal")).toHaveValue("cost");
  await page.screenshot({ path: info.outputPath("multi.png") });
  await btn("Switch chip & apply").click();
  await expect(view).toContainText("Current plan ranks first");
  await btn("Undo apply").click();
  await expect(btn("Switch chip & apply")).toBeVisible();
  const demo = view
    .locator("tbody tr")
    .filter({ hasText: "FakePittsburgh" })
    .first();
  await demo.getByRole("button", { name: "Compare" }).click();
  const diff = page.locator(".fq-diff");
  await expect(diff.locator("article")).toHaveCount(2);
  await expect(diff).toContainText("FakePittsburgh");
  await expect(diff).toContainText("Demo");
  await expect(diff.locator(".fq-sites span")).toHaveCount(6);
  await expect(diff.locator(".fq-device-mini")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("diff.png") });
  await btn("Swap plans").click();
  await expect(diff.locator("article").first()).toContainText("FakePittsburgh");
});

test("Synthesis handoff opens the saved output without replacing the draft or submitting", async ({
  page,
}, info) => {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const draft = "print('keep this draft')";
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  await editor.fill(draft);
  await button("Synthesis").click();
  await expect(button("Run full script")).toBeVisible();
  await button("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Fourier transform/ })
    .click();
  await button("Toggle constraints").click();
  await page
    .locator(".fq-build-settings")
    .getByLabel("Register size")
    .selectOption("5");
  await button("Toggle constraints").click();
  const setup = page
    .locator(".fq-synth-actions")
    .getByRole("button", { name: "Run setup" });
  await expect(setup).toBeInViewport({ ratio: 1 });
  await expect(setup).toBeDisabled();
  await page.setViewportSize({ width: 850, height: 720 });
  await expect(setup).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1440, height: 960 });
  await button("Synthesize circuit").click();
  await expect(button("Run setup")).toBeEnabled({ timeout: 35000 });
  const jobs = async () =>
    (await (await page.request.get("/api/jobs")).json()).map((j) => j.id);
  const before = await jobs();
  await button("Run setup").click();
  await expect(page).toHaveURL(/#synthesis$/);
  await expect(page.locator(".ex-snapshot-name")).toHaveText(/qft-5q/);
  await expect(page.getByLabel("Execution source")).toContainText("5 qubits");
  await expect(button("Synthesize circuit")).toBeVisible();
  await expect(button("Run simulation")).toBeEnabled({ timeout: 20000 });
  await page
    .locator(".ex-inspector")
    .screenshot({ path: info.outputPath("handoff.png") });
  await page.screenshot({path: info.outputPath("synthesis-docked.png")});
  await button("Close run configuration").click();
  await expect(page).toHaveURL(/#synthesis$/);
  await expect(setup).toBeEnabled();
  await button("Circuits").click();
  await button("Run setup").click();
  await expect(page.locator(".ex-snapshot-name")).toHaveText(/qft-5q/);
  await button("Synthesis").click();
  await expect(page.locator(".ex-inspector")).toHaveCount(0);
  await setup.click();
  await button("Toggle constraints").click();
  await page.locator(".fq-build-settings").getByLabel("Register size").selectOption("6");
  await expect(page.locator(".ex-inspector")).toHaveCount(0);
  await expect(setup).toBeDisabled();
  expect(await jobs()).toEqual(before);
  await button("Editor").click();
  await expect(editor).toHaveValue(draft);
});
