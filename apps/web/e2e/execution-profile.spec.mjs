import { test, expect } from "@playwright/test";

test("checked simulator profile records actual execution and the hardware catalog cannot submit", async ({
  page,
}) => {
  await page.goto("/#model");
  await page.getByRole("button", { name: "OpenQASM", exact: true }).click();
  const draft =
    'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[2];\ncreg c[2];\nx q[0];\nmeasure q[0] -> c[0];\nmeasure q[1] -> c[1];\n';
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  await editor.fill(draft);
  const get = async (path) => {
    const response = await page.request.get(path);
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const old = await get("/api/execution-profile");
  const oldJobs = new Set((await get("/api/jobs")).map(({ id }) => id));
  await page
    .getByRole("button", { name: "Run configuration", exact: true })
    .click();
  const profile = page.getByRole("region", {
    name: "Execution target and simulator settings",
  });
  const run = page.getByRole("button", { name: "Run simulation", exact: true });
  await page.getByRole("button", { name: "Real QPU", exact: true }).click();
  await expect(run).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Real QPU device" }),
  ).toBeDisabled();
  expect((await get("/api/jobs")).every(({ id }) => oldJobs.has(id))).toBe(
    true,
  );
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  await expect(run).toBeEnabled({ timeout: 30000 });
  await expect(
    profile.getByRole("button", { name: /Check environment|Apply/ }),
  ).toHaveCount(0);
  const checked = await get("/api/execution-profile");
  expect(checked.revision).toBe(old.revision);
  expect(
    checked.capabilities.devices
      .find(({ id }) => id === "cpu")
      .methods.find(({ id }) => id === "statevector").available,
  ).toBe(true);
  const method = profile.getByRole("combobox", { name: "Simulation method" });
  await method.selectOption("statevector");
  expect((await get("/api/execution-profile")).revision).toBe(old.revision);
  await run.click();
  let job;
  await expect
    .poll(async () => {
      const jobs = (await get("/api/jobs")).filter(
        ({ id }) => !oldJobs.has(id),
      );
      expect(jobs.length).toBeLessThanOrEqual(1);
      job = jobs[0];
      if (job?.status === "failed") throw new Error(job.error);
      return job?.status;
    })
    .toBe("completed");
  const applied = await get("/api/execution-profile");
  expect(applied.revision).toBeGreaterThan(0);
  expect(job.result.execution_requested).toMatchObject({
    method: "statevector",
    device: "cpu",
  });
  expect(job.result.execution_actual).toMatchObject({
    method: "statevector",
    device: "cpu",
  });
  await expect(
    page.getByLabel("Recorded execution configuration"),
  ).toContainText("Actual");
  await page.getByRole("button", { name: "Editor", exact: true }).click();
  await expect(editor).toHaveValue(draft);
});

test("checked simulator blocks a failed probe and retries without submitting", async ({
  page,
}) => {
  let attempts = 0;
  const profile = await (
    await page.request.get("/api/execution-profile")
  ).json();
  await page.route("**/api/execution-profile", (route) =>
    route.fulfill({ json: { ...profile, capabilities: null } }),
  );
  await page.route("**/api/execution-profile/check", (route) =>
    ++attempts === 1
      ? route.fulfill({ status: 503, json: { error: "Probe unavailable" } })
      : route.continue(),
  );
  await page.goto("/#model");
  await page.getByRole("button", { name: "OpenQASM", exact: true }).click();
  await page
    .getByRole("button", { name: "Run configuration", exact: true })
    .click();
  const run = page.getByRole("button", { name: "Run simulation" });
  const retry = page.getByRole("alert").getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await expect(run).toBeDisabled();
  await retry.click();
  await expect(run).toBeEnabled({ timeout: 30000 });
  expect(attempts).toBe(2);
});
