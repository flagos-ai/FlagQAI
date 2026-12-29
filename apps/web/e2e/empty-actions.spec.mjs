import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  // Browser contexts are fresh, but the SDK archive is shared between tests.
  await page.route("**/api/{experiments,jobs}", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: [] })
      : route.continue(),
  );
});

test("Quantum can import in focus mode and return to the Python draft", async ({
  page,
}) => {
  await page.goto("/#program");
  const focus = page.getByRole("button", { name: "Focus quantum circuit" });
  await expect(page.locator("#fq-program-info-panel")).toHaveCount(0);
  for (const name of ["Info", "Download circuit", "Run setup"])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  for (const [width, height] of [[1360, 800], [760, 440], [960, 400]]) {
    await page.setViewportSize({ width, height });
    for (const name of ["Open Python in Editor", "Import circuit"])
      await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  await focus.click();
  const panel = page.locator(".fq-workspace-empty");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    panel.getByRole("button", { name: "Import circuit" }).click(),
  ]);
  expect(await chooser.element().getAttribute("accept")).toContain(".qasm");
  await chooser.setFiles([]);
  await panel.getByRole("button", { name: "Open Python in Editor" }).click();
  await expect(page).toHaveURL(/#model$/);
});

test("Jobs offers both the editor and the saved experiments", async ({
  page,
}) => {
  await page.goto("/#jobs");
  const panel = page.locator(".fq-workspace-empty");
  await panel.getByRole("button", { name: "Open Editor →" }).click();
  await expect(page).toHaveURL(/#model$/);
  await page.goto("/#jobs");
  await panel.getByRole("button", { name: "Browse experiments" }).click();
  const hub = page.getByRole("region", { name: "Experiments" });
  await expect(hub.getByRole("button", { name: "Studies", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("OpenQASM draft can be compiled directly from Quantum", async ({
  page,
}) => {
  await page.goto("/#model");
  await page.getByRole("button", { name: "OpenQASM", exact: true }).click();
  await page.getByRole("button", { name: "Circuits", exact: true }).click();
  await page.getByRole("button", { name: "Compile current model →" }).click();
  await expect(
    page.getByRole("button", { name: "Download circuit" }),
  ).toBeEnabled();
  await expect(page.getByRole("button", { name: "Run setup", exact: true })).toBeEnabled();
  const focus = page.getByRole("button", { name: "Focus quantum circuit" });
  const info = page.getByRole("button", { name: "Info", exact: true });
  await focus.click();
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await info.click();
  await expect(page.locator("#fq-program-info-panel")).toBeVisible();
  await expect(focus).toHaveAttribute("aria-pressed", "false");
});

test("Python panel keeps a single editor run action without simulator controls", async ({
  page,
}) => {
  await page.goto("/#execution");
  const message = page.locator(".fq-run-guidance");
  await expect(message).toContainText("Run Python");
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Execution", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Editor", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("Quantum model code editor")).toBeVisible();
  await expect(page.getByLabel("Simulation method")).toHaveCount(0);
  const code = 'print("panel run")';
  await page.getByLabel("Quantum model code editor").fill(code);
  const submitted = page.waitForRequest(r => r.url().endsWith("/api/python/runs") && r.method() === "POST");
  await expect(page.getByRole("button", { name: /^Run Python/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Run Python", exact:true }).click();
  expect((await submitted).postDataJSON().source).toBe(code);
  await page.getByRole("button", { name: "Close run configuration" }).click();
  await expect(page).toHaveURL(/#model$/);
});
