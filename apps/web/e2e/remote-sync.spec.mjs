import { test, expect } from "@playwright/test";
test("SSH sync retries reads only, restores layout and protects edited tabs", async ({
  page,
}) => {
  const config = { transport: "ssh", ssh_target: "lab.invalid", ssh_port: 22 };
  await page.route("**/api/compute-environment/nodes", (r) =>
    r.fulfill({
      json: {
        nodes: [{ config, id: "lab", name: "Lab", ssh_connected: false }],
      },
    }),
  );
  let broken = false,
    version = 1,
    saves = 0,
    expired = false,
    syncs = 0;
  const file = () => ({
    path: "demo.py",
    source: "value = " + version,
    version: String(version),
  });
  await page.route("**/api/remote-files", (r) => {
    const req = r.request().postDataJSON();
    if (req.action === "open")
      return r.fulfill({
        json: {
          session: "test",
          sync: true,
          root: "/lab",
          name: "Lab",
          entries: [{ name: "demo.py", directory: false }],
        },
      });
    if (req.action === "read") return r.fulfill({ json: file() });
    if (req.action === "save") saves++;
    if (req.action === "sync") {
      syncs++;
      if (expired || broken)
        return r.fulfill({
          status: 400,
          json: {
            error: expired
              ? "Remote session expired. Reopen the folder."
              : "SSH: Connection reset",
          },
        });
      return r.fulfill({
        json: {
          folders: [],
          files: Object.keys(req.files).length ? [file()] : [],
        },
      });
    }
    return r.abort();
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const code = page.locator(".fq-ssh-slot .view-lines").first();
  const wake = () =>
    page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.goto("/#model");
  await page.getByRole("button", {name:"Choose compute environment"}).click();
  await button("Remote development").click();
  await page.getByLabel("Remote directory").fill("/lab");
  await button("Open folder").click();
  await button("demo.py").click();
  await expect(code).toContainText("value = 1");
  broken = true;
  await wake();
  await expect(button("Retry now")).toBeVisible();
  broken = false;
  version++;
  await expect(code).toContainText("value = 2", { timeout: 7000 });
  await button("Project sidebar").click();
  await expect(button("Project sidebar")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await button("Close remote workspace").click();
  await button("Open remote folder").click();
  await expect(page.getByLabel("Remote directory")).toHaveValue("/lab");
  await button("Open folder").click();
  await expect(code).toContainText("value = 2");
  await expect(button("Project sidebar")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await code.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("# draft");
  version++;
  await wake();
  await expect(
    page.getByRole("button", { name: "Download draft" }),
  ).toBeVisible();
  await expect(code).toContainText("draft");
  await expect(button("Save")).toBeDisabled();
  await button("Compare changes").click();
  await expect(
    page.getByRole("dialog", { name: "Compare remote changes" }),
  ).toContainText("draft");
  await button("Keep draft").click();
  await expect(button("Save")).toBeEnabled();
  expect(saves).toBe(0);
  expired = true;
  await wake();
  await expect(page.locator(".fq-sync-warning")).toContainText("expired");
  const last = syncs;
  await wake();
  await page.waitForTimeout(400);
  expect(syncs).toBe(last);
  expect(saves).toBe(0);
});
