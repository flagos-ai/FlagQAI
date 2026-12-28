import { test, expect } from "@playwright/test";
test("remote developer tools stay scoped to the open workspace", async ({
  page,
}) => {
  const node = {
    id: "dev",
    name: "Test host",
    config: { transport: "ssh", ssh_target: "dev.invalid", ssh_port: 22 },
  };
  await page.route("**/api/compute-environment/nodes", (r) =>
    r.fulfill({ json: { nodes: [node] } }),
  );
  const actions = [];
  let staged = false,
    ports = [],
    debug;
  await page.route("**/api/remote-files", (r) => {
    const d = r.request().postDataJSON();
    const answer = (json) => r.fulfill({ json });
    if (d.action === "open")
      return answer({
        session: "dev",
        developer_tools: true,
        root: "/work",
        name: "Test host",
        entries: [{ name: "demo.py", directory: false }],
      });
    expect(d.session).toBe("dev");
    actions.push(d.method || d.action);
    if (d.action === "read")
      return answer({
        source: "x = 40\ny = x + 2\nprint(y)\n",
        version: "a".repeat(64),
      });
    if (d.action === "metrics")
      return answer({
        memory: [4000000000, 1000000000],
        disk: [10000000000, 50000000],
        cpu: 24,
        gpus: [{ name: "Test GPU", total: 8192, used: 4096, load: 32 }],
        services: [{ name: "jupyter", port: 8889 }],
      });
    if (d.action === "ports") {
      if (d.method === "start") ports = [{ local: d.local, remote: d.remote }];
      if (d.method === "stop") ports = [];
      return answer({ ports });
    }
    if (d.action === "git") {
      if (d.method === "diff") return answer({ diff: "+abc" });
      if (d.method === "stage") staged = true;
      if (d.method === "unstage") staged = false;
      return answer({
        branch: "main",
        branches: ["main", "dev"],
        changes: [{ path: "demo.py", status: staged ? "M " : " M" }],
      });
    }
    if (d.action === "python")
      return answer(
        d.method === "complete"
          ? { items: [{ name: "remoteSymbol", detail: "Python" }] }
          : {},
      );
    return r.abort();
  });
  await page.route("**/api/remote-terminal", (r) => {
    const d = r.request().postDataJSON();
    if (d.action === "start") {
      debug = d.debug;
      return r.fulfill({
        headers: { "X-Terminal-Id": "debug" },
        body:
          JSON.stringify({
            output: Buffer.from("(Pdb) ").toString("base64"),
            exit: 0,
          }) + "\n",
      });
    }
    return r.fulfill({ json: {} });
  });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => btn(name).click();
  await page.goto("/#model");
  await page.getByRole("button", {name:"Choose compute environment"}).click();
  await click("Remote development");
  await click("Open folder");
  await click("demo.py");
  const code = page.locator(".fq-ssh-slot .view-lines").first();
  await expect(code).toContainText("print");
  await code.locator(".view-line").first().click();
  await page.keyboard.press("F9");
  await expect(page.locator(".fq-debug-dot").first()).toBeVisible();
  await code.locator(".view-line").last().click();
  await page.keyboard.press("Control+Space");
  await expect(page.locator(".fq-ssh-slot .suggest-widget")).toContainText(
    "remoteSymbol",
  );
  await page.keyboard.press("Escape");
  await click("Git");
  await page.locator(".fq-dev-file").click();
  await expect(page.getByRole("dialog", { name: "Git diff" })).toContainText(
    "+abc",
  );
  await page.keyboard.press("Escape");
  await click("Stage demo.py");
  await click("Unstage demo.py");
  await expect(btn("Stage demo.py")).toBeVisible();
  page.once("dialog", (d) => d.dismiss());
  await click("Push");
  expect(actions).not.toContain("push");
  await click("Ports");
  await click("Find dev services");
  await click("jupyter · 8889");
  await click("Forward port");
  await expect(
    page.getByRole("link", { name: /localhost:8889/ }),
  ).toBeVisible();
  await page
    .locator(".fq-dev-tools")
    .getByRole("button", { name: "Stop" })
    .click();
  await click("Resources");
  await expect(page.locator(".fq-dev-tools")).toContainText("Test GPU");
  await click("Files");
  page.once("dialog", (d) => d.accept());
  await click("Debug");
  await expect.poll(() => debug?.lines).toEqual([1]);
  expect(debug.path).toBe("demo.py");
  await expect(btn("Step over")).toBeVisible();
});
