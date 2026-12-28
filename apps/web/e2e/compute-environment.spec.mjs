import { test, expect } from "@playwright/test";

test("compute settings apply only after a real local SDK check and survive refresh", async ({
  page,
}) => {
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const draft = "# Keep this compute test draft\nprint(42)\n";
  await editor.fill(draft);
  const select = page.getByRole("button", {
    name: "Choose compute environment",
  });
  const dialog = page.getByRole("dialog", { name: "Compute environment" });
  const check = dialog.getByRole("button", {
    name: "Check environment",
    exact: true,
  });
  const apply = dialog.getByRole("button", {
    name: "Use environment",
    exact: true,
  });
  const python = dialog.getByLabel("Python executable", { exact: true });
  const get = async (path) => {
    const response = await page.request.get(path);
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const before = await get("/api/compute-environment");
  const runs = (await get("/api/python/runs")).map(({ id }) => id);
  await select.click();
  await expect(python).toHaveValue(before.config.local_python);
  await expect(apply).toBeDisabled();
  await python.fill("/missing/compute-environment-test/python");
  await check.click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Python executable is unavailable",
  );
  await expect(dialog.getByRole("alert")).toContainText(
    "no research code was executed",
  );
  await expect(apply).toBeDisabled();
  expect(await get("/api/compute-environment")).toEqual(before);
  await python.fill(before.config.local_python);
  await check.click();
  await expect(
    dialog.getByText("Environment ready", { exact: true }),
  ).toBeVisible();
  expect(await get("/api/compute-environment")).toEqual(before);
  await apply.click();
  await expect(dialog).toBeHidden();
  expect(await get("/api/compute-environment")).toEqual({
    ...before,
    revision: before.revision + 1,
  });
  await page.reload();
  await expect(editor).toHaveValue(draft);
  await select.click();
  await expect(python).toHaveValue(before.config.local_python);
  expect((await get("/api/python/runs")).map(({ id }) => id)).toEqual(runs);
});

test("SDK failures show an actionable summary and expandable diagnostics", async ({
  page,
}) => {
  let detail = "ModuleNotFoundError: No module named 'flagquantum'";
  await page.route("**/api/compute-environment/check", (route) =>
    route.fulfill({
      status: 400,
      json: {
        error:
          "Environment check failed. Traceback (most recent call last):\n" +
          detail,
      },
    }),
  );
  await page.goto("/#model");
  await page
    .getByRole("button", { name: "Choose compute environment" })
    .click();
  const d = page.getByRole("dialog", { name: "Compute environment" });
  await d.getByRole("button", { name: "Add SSH node" }).click();
  await d.getByLabel("SSH command or host").fill("cluster.invalid");
  const check = d.getByRole("button", { name: "Check environment" });
  await check.click();
  const alert = d.getByRole("alert");
  await expect(alert).toContainText("Remote Python cannot import flagquantum");
  await expect(alert.locator("pre")).toBeHidden();
  await alert.getByText("Show diagnostics").click();
  await expect(alert.locator("pre")).toContainText(detail);
  detail = "AttributeError: module 'flagquantum' has no attribute 'run'";
  await check.click();
  await expect(alert).toContainText("incompatible FlagQuantum SDK");
  await expect(d.getByRole("button", { name: "Use environment" })).toHaveCount(
    0,
  );
});

test("SSH setup requires consent for repair and a verified receipt for activation", async ({
  page,
}) => {
  let base = true,
    repairs = 0,
    activations = 0,
    checks = 0;
  const report = (state, path) => ({
    repair_available: true,
    interpreters: [{ state, path, version: "3.12" }],
  });
  await page.route("**/api/compute-environment/hosts", (r) =>
    r.fulfill({ json: { hosts: [{ alias: "lab", port: 2202 }] } }),
  );
  await page.route("**/api/compute-environment/discover", (r) =>
    r.fulfill({
      json: base
        ? report("base", "/env/bin/python")
        : report("candidate", "/ready/bin/python"),
    }),
  );
  await page.route("**/api/compute-environment/repair", (r) => {
    expect(r.request().postDataJSON().confirmed).toBe(true);
    repairs++;
    return r.fulfill({ json: report("candidate", "/fixed/bin/python") });
  });
  await page.route("**/api/compute-environment/check", (r) => {
    checks++;
    return r.fulfill({
      json: { check_id: "receipt", runtime: { python: "3.12" } },
    });
  });
  await page.route("**/api/compute-environment/activate", (r) => {
    const data = r.request().postDataJSON();
    expect(data.check_id).toBe("receipt");
    expect(data.config.remote_python).toBe("/ready/bin/python");
    expect(data.config.ssh_port).toBe(2202);
    activations++;
    return r.fulfill({ json: {} });
  });
  await page.goto("/#model");
  await page
    .getByRole("button", { name: "Choose compute environment" })
    .click();
  const d = page.getByRole("dialog", { name: "Compute environment" });
  const click = (name) => d.getByRole("button", { name, exact: true }).click();
  await click("Add SSH node");
  await d.getByRole("combobox", { name: /SSH config/ }).selectOption("lab");
  await click("Connect");
  await click("Repair SDK");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(repairs).toBe(0);
  await click("Repair SDK");
  await page.getByRole("button", { name: "Install SDK", exact: true }).click();
  await expect(d.getByText("Environment ready", { exact: true })).toBeVisible();
  expect(repairs).toBe(1);
  expect(activations).toBe(0);
  base = false;
  await d.getByLabel("Remote Python executable").fill("python3");
  await click("Connect");
  await expect(d).toBeHidden();
  expect(activations).toBe(1);
  expect(checks).toBe(2);
});
