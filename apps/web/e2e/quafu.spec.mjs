import { test, expect } from "@playwright/test";
test.use({ locale: "en-US" });

test("QUAFU review binds the selected account and requires a separate confirmation before sending", async ({
  page,
}) => {
  const calls = [];
  const qasm =
    'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[1];\ncreg c[1];\nx q[0];\nmeasure q -> c;';
  const device = { name: "ChipA", queue: 2, qubits: 4, online: true };
  const quota = { used: 1, limit: 4, degraded: false };
  await page.route("**/api/quafu", (route) => {
    const data = route.request().postDataJSON();
    calls.push(data);
    const json = {
      accounts: {
        accounts: [
          { id: "1", name: "Personal" },
          { id: "2", name: "Work" },
        ],
      },
      connect: {
        devices: [device, { ...device, name: "ChipB", online: false }],
        quota,
        owner: "user2",
        jobs: [],
      },
      review: {
        owner: "user2",
        ticket: "test-ticket",
        device,
        quota,
        shots: 2048,
        digest: "abc",
      },
      submit: { job: "job1", saved: true },
      status: {
        job: "job1",
        status: "Finished",
        shots: 2048,
        counts: { 1: 2048 },
      },
    }[data.action];
    return route.fulfill({ json });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto("/#model");
  await button("OpenQASM").click();
  await page
    .getByRole("textbox", { name: "Quantum model code editor" })
    .fill(qasm);
  await button("Run configuration").click();
  await button("Real QPU").click();
  await expect(button("Run simulation")).toHaveCount(0);
  expect(calls).toEqual([]);
  const panel = page.getByRole("region", { name: "QUAFU" });
  const source = page.getByLabel("Quantum model code editor");
  await expect(source).toHaveValue(qasm);
  await source.fill("");
  await button("Load Bell example").click();
  await expect(source).toHaveValue(/cx q\[0\], q\[1\]/);
  await button("Close run configuration").click();
  await expect(button("Load accounts")).toBeHidden();
  await button("Run configuration").click();
  await expect(button("Load accounts")).toBeVisible();
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 720, height: 800 });
  expect(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.setViewportSize(viewport);
  await button("Simulator").click();
  await expect(panel).toHaveCount(0);
  await button("Real QPU").click();
  await expect(source).toHaveValue(/cx q\[0\], q\[1\]/);
  await source.fill(qasm);
  expect(calls).toEqual([]);
  await button("Load accounts").click();
  await panel
    .getByRole("combobox", { name: "Account", exact: true })
    .selectOption("2");
  await button("Check devices & quota").click();
  await expect(panel.getByText(/Work · user2/)).toBeVisible();
  await expect(panel.getByLabel("Real QPU device")).toHaveValue("ChipA");
  await panel.getByRole("combobox", { name: "Shots" }).selectOption("2048");
  await expect(source).toHaveValue(qasm);
  await button("Review hardware job").click();
  await expect(panel.getByLabel("Reviewed OpenQASM")).toHaveText(qasm);
  await source.fill(qasm + "\n// changed");
  await expect(
    panel.getByRole("button", { name: /Confirm submission/ }),
  ).toHaveCount(0);
  await source.fill(qasm);
  await button("Review hardware job").click();
  await expect(panel.getByLabel("Reviewed OpenQASM")).toHaveText(qasm);
  expect(calls.at(-1)).toEqual({
    action: "review",
    account: "2",
    owner: "user2",
    device: "ChipA",
    shots: 2048,
    qasm,
  });
  await panel.getByRole("button", { name: "Cancel" }).click();
  expect(calls.some((c) => c.action === "submit")).toBe(false);
  await button("Review hardware job").click();
  await panel.getByRole("button", { name: /Confirm submission/ }).click();
  await expect(panel.getByLabel("QUAFU job ID")).toHaveValue("job1");
  expect(calls.at(-1)).toEqual({ action: "submit", ticket: "test-ticket" });
  await button("Check status & results").click();
  await expect(panel.getByText("Finished · job1")).toBeVisible();
  await expect(panel.locator("pre")).toContainText('"1": 2048');
  await expect(
    panel.getByRole("link", { name: "Download JSON" }),
  ).toHaveAttribute("download", "quafu-job1.json");
  expect(calls.filter((c) => c.action === "submit")).toHaveLength(1);
});
