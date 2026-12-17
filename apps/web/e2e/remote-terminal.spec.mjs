import { test, expect } from "@playwright/test";
test("interactive SSH tabs stream, resize, retain output and close independently", async ({
  page,
}, testInfo) => {
  const api = "/api/compute-environment/nodes";
  const before = await (await page.request.get(api)).json();
  const saved = await (
    await page.request.post(api, {
      data: {
        action: "save",
        node_revision: before.node_revision,
        name: "Research cluster",
        config: {
          ...before.config,
          transport: "ssh",
          ssh_target: "terminal.fixture.invalid",
          ssh_port: 22,
        },
      },
    })
  ).json();
  const terminalRequests = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/api/remote-terminal"))
      terminalRequests.push(req.postDataJSON());
  });
  try {
    await page.goto("/#model");
    await page.getByRole("button", { name: "Open remote folder" }).click();
    const dialog = page.locator(".fq-workspace:has(.ssh-active), dialog.fq-remote[open]");
    const b = (name) => dialog.getByRole("button", { name, exact: true });
    await dialog.getByLabel("Saved SSH node").selectOption(saved.selected_node);
    await b("Open folder").click();
    await b("bell.py").click();
    await expect(dialog.locator(".fq-ssh-slot .monaco-editor").first()).toBeVisible();
    await b("Terminal").click();
    const rows = dialog.locator(".fq-shell:not([hidden]) .xterm-rows");
    await expect(rows).toContainText("research@cluster");
    await page.keyboard.type("pwd");
    await page.keyboard.press("Enter");
    await expect(rows).toContainText("/home/research/bell");
    await b("Minimize remote workspace").click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "Restore remote workspace" }).click();
    await expect(rows).toContainText("/home/research/bell");
    expect(terminalRequests.filter((r) => r.action === "start")).toHaveLength(1);
    await b("New terminal").click();
    await expect(rows).toContainText("research@cluster");
    await expect(rows).not.toContainText("/home/research/bell");
    await b("Split terminal").click();
    await expect(rows).toHaveCount(2);
    await b("Rename terminal").click();
    await dialog.getByLabel("Terminal name").fill("Build");
    await b("Rename").click();
    await expect(b("Build")).toBeVisible();
    await b("Split terminal").click();
    await expect(rows).toHaveCount(1);
    await b("Conda").click();
    await b("conda activate …").click();
    await page.keyboard.type("test-two");
    await page.keyboard.press("Enter");
    await expect(rows).toContainText("Received: conda activate test-two");
    await b("SSH 1").click();
    await expect(rows).toContainText("/home/research/bell");
    await b("Toggle terminal height").click();
    await expect
      .poll(() => terminalRequests.some((r) => r.action === "resize"))
      .toBe(true);
    await b("Toggle terminal height").click();
    await b("Terminal").click();
    await expect(rows).toHaveCount(0);
    await b("Terminal").click();
    await expect(rows).toContainText("/home/research/bell");
    await dialog.screenshot({ path: testInfo.outputPath("terminal.png") });
    await b("Build").click();
    await page.keyboard.type("exit");
    await page.keyboard.press("Enter");
    await expect(rows).toContainText("Session ended (0)");
    await b("Close active terminal").click();
    await expect(rows).toContainText("/home/research/bell");
    for (const agent of ["DSH", "Codex"]) {
      await b("On-node Agent").click();
      await b(agent).click();
      await expect(rows).toContainText("research@cluster");
      await expect(b("Conda")).toHaveCount(0);
      expect(
        terminalRequests.filter((r) => r.action === "start").at(-1).agent,
      ).toBe(agent.toLowerCase());
    }
    await expect(b("On-node Agent")).toBeDisabled();
    await page.route("**/api/remote-files", (route) =>
      route.fulfill({
        json: { source: "# changed by agent", version: "changed" },
      }),
    );
    await b("Terminal").click();
    await expect(dialog.locator(".fq-ssh-slot .view-lines").first()).toContainText(
      "changed by agent",
    );
    page.once("dialog", (d) => d.accept());
    await b("Close remote workspace").click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(() => terminalRequests.filter((r) => r.action === "close").length)
      .toBe(3);
    expect(terminalRequests.filter((r) => r.action === "start")).toHaveLength(
      4,
    );
  } finally {
    await page.request.post(api, {
      data: {
        action: "delete",
        node_revision: saved.node_revision,
        node_id: saved.selected_node,
      },
    });
  }
});
