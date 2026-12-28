import { test, expect } from "@playwright/test";

const project = {
  session: "test",
  name: "Cluster",
  root: "/work",
  entries: [{ name: "demo.py", directory: false }],
};
const node = {
  id: "fixture",
  name: "Cluster",
  config: { transport: "ssh", ssh_target: "fixture.invalid", ssh_port: 22 },
};
const button = (page, name) => page.getByRole("button", { name, exact: true });
const nodes = (route) => route.fulfill({ json: { nodes: [node] } });
test("pending node lookup can be dismissed; cancelled SSH operations cannot replace a retry", async ({
  page,
}) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let waiting = false,
    opens = 0,
    reads = 0;
  await page.route("**/api/compute-environment/nodes", async (route) => {
    if (waiting) await gate;
    await nodes(route);
  });
  await page.route("**/api/remote-files", async (route) => {
    const { action } = route.request().postDataJSON();
    if (action === "open") {
      const first = ++opens === 1;
      if (first) await gate;
      return route.fulfill({
        json: first ? { ...project, root: "/stale" } : project,
      });
    }
    const first = ++reads === 1;
    if (first) await gate;
    return route.fulfill({
      json: { source: first ? "stale" : "print(42)", version: "1" },
    });
  });
  await page.goto("/#model");
  const launch = button(page, "Open remote folder");
  await expect(launch).toBeVisible();
  waiting = true;
  await launch.click();
  await button(page, "Cancel connection").click();
  await expect(launch).toBeVisible();
  waiting = false;
  await launch.click();
  await button(page, "Open folder").click();
  await expect.poll(() => opens).toBe(1);
  await button(page, "Cancel connection").click();
  await button(page, "Open folder").click();
  await button(page, "demo.py").click();
  await expect.poll(() => reads).toBe(1);
  await button(page, "Cancel request").click();
  await button(page, "demo.py").click();
  await expect(page.locator(".fq-ssh-slot .view-lines").first()).toContainText(
    "print(42)",
  );
  release();
  await expect(page.locator(".fq-ssh-root")).toHaveText("/work");
  await expect(page.locator(".fq-ssh-slot .view-lines").first()).toContainText(
    "print(42)",
  );
  await button(page, "Close remote workspace").click();
  await expect(launch).toBeVisible();
});

test("stalled SSH startup expires and a new terminal can connect", async ({
  page,
}) => {
  await page.route("**/api/compute-environment/nodes", nodes);
  await page.route("**/api/remote-files", (route) =>
    route.fulfill({ json: project }),
  );
  let starts = 0,
    release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/api/remote-terminal", async (route) => {
    if (route.request().postDataJSON().action === "start" && ++starts === 1)
      await gate;
    return route.fulfill({
      headers: { "X-Terminal-Id": "test" },
      body: JSON.stringify({ output: btoa("ready"), exit: 0 }) + "\n",
    });
  });
  await page.goto("/#model");
  await button(page, "Open remote folder").click();
  await button(page, "Open folder").click();
  await page.clock.install();
  await button(page.locator(".fq-ssh-slot"), "Terminal").click();
  await expect.poll(() => starts).toBe(1);
  await page.clock.fastForward(31000);
  await expect(button(page, "Cancel connection")).toBeVisible();
  await expect(
    page.locator(".fq-ssh-progress").filter({ hasText: /Starting terminal|Waiting for SSH output/ }),
  ).toBeVisible();
  await page.clock.fastForward(30000);
  await expect(page.getByText(/SSH startup timed out/)).toBeVisible();
  release();
  await button(page, "Reconnect").click();
  await expect(page.locator(".fq-shell .xterm-rows")).toContainText("ready");
  expect(starts).toBe(2);
});

test("environment check can be cancelled without activating a node", async ({
  page,
}) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/api/compute-environment/check", async (route) => {
    await gate;
    await route.abort();
  });
  await page.goto("/#model");
  await button(page, "Choose compute environment").click();
  const dialog = page.getByRole("dialog", { name: "Compute environment" });
  await button(dialog, "Check environment").click();
  await button(dialog, "Cancel check").click();
  release();
  await expect(button(dialog, "Check environment")).toBeEnabled();
  await expect(button(dialog, "Use environment")).toBeDisabled();
  await button(dialog, "Close compute environment").click();
  await expect(dialog).toBeHidden();
});

test("closing or parking keeps SSH, explicit disconnect is confirmed and accessible after reload", async ({
  page,
}) => {
  let connected = false,
    disconnects = 0;
  await page.route("**/api/compute-environment/nodes", (route) =>
    route.fulfill({ json: { nodes: [{ ...node, ssh_connected: connected }] } }),
  );
  await page.route("**/api/remote-files", (route) => {
    const body = route.request().postDataJSON();
    expect(body.node_id).toBe(node.id);
    if (body.action === "open") {
      connected = true;
      return route.fulfill({ json: project });
    }
    expect(body.action).toBe("disconnect");
    disconnects++;
    connected = false;
    return route.fulfill({ json: { disconnected: true } });
  });
  await page.goto("/#model");
  await button(page, "Open remote folder").click();
  await button(page, "Open folder").click();
  await button(page, "Minimize remote workspace").click();
  await button(page, "Restore remote workspace").click();
  page.once("dialog", (d) => d.dismiss());
  await button(page, "Disconnect SSH").click();
  await button(page, "Close remote workspace").click();
  expect(disconnects).toBe(0);
  await page.reload();
  await button(page, "Open remote folder").click();
  page.once("dialog", (d) => d.accept());
  await button(page, "Disconnect SSH").click();
  await expect(button(page, "Disconnect SSH")).toHaveCount(0);
  expect(disconnects).toBe(1);
  await button(page, "Open folder").click();
  page.once("dialog", (d) => d.accept());
  await button(page, "Disconnect SSH").click();
  await expect(button(page, "Open remote folder")).toBeVisible();
  expect(disconnects).toBe(2);
});
