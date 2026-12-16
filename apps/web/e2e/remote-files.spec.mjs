import { test, expect } from "@playwright/test";

test("SSH editor keeps local drafts separate and blocks stale saves", async ({
  page,
}, testInfo) => {
  const node = {
    name: "Research cluster",
    id: "cluster",
    config: {
      transport: "ssh",
      ssh_target: "alice@cluster.invalid",
      ssh_port: 22,
      ssh_identity: "",
      remote_python: "python3",
      local_python: "python3",
    },
  };
  await page.route("**/api/compute-environment/nodes", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ json: { ...data, nodes: [...data.nodes, node] } });
  });
  let source =
    "import flagquantum as fq\n\ncircuit = fq.Circuit(2)\ncircuit.h(0)\ncircuit.cx(0, 1)\n";
  let version = 1;
  await page.route("**/api/remote-files", async (route) => {
    const req = route.request().postDataJSON();
    if (req.action === "open") {
      expect(req.node_id).toBe(node.id);
      return route.fulfill({
        json: {
          session: "test",
          name: node.name,
          root: "/home/alice/projects/bell",
          entries: [
            { name: "src", directory: true },
            { name: "README.md", directory: false },
          ],
        },
      });
    }
    expect(req.session).toBe("test");
    if (req.action === "list")
      return route.fulfill({
        json: { entries: [{ name: "bell.py", directory: false }] },
      });
    expect(req.path).toBe("src/bell.py");
    if (req.action === "read")
      return route.fulfill({ json: { source, version: String(version) } });
    if (req.version !== String(version))
      return route.fulfill({ status: 409, json: { error: "conflict" } });
    source = req.source;
    return route.fulfill({ json: { version: String(++version) } });
  });
  await page.goto("/#model");
  const local = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  await local.fill("# local draft");
  await page.getByRole("button", { name: "Open remote folder" }).click();
  const dialog = page.locator(".fq-workspace:has(.ssh-active), dialog.fq-remote[open]");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  await dialog.getByLabel("Remote directory").fill("~/projects/bell");
  await button("Open folder").click();
  await expect(page.locator("dialog.fq-remote[open]")).toHaveCount(0);
  await expect(page.locator(".fq-app.ssh-active > .fq-sidebar .fq-ssh-root")).toBeVisible();
  await expect(local).toBeHidden();
  await button("src").click();
  await page.keyboard.press("ControlOrMeta+p");
  const picker = page.getByRole("dialog", { name: "Find project file" });
  await picker.getByRole("combobox").fill("bell.py");
  await picker.getByRole("option", {name:/bell.py/}).click();
  await expect(picker).toBeHidden();
  const code = dialog.locator(".fq-ssh-slot .monaco-editor").first();
  await expect(code).toBeVisible();
  await expect(dialog.locator(".fq-ssh-slot .view-lines").first()).toContainText(
    "flagquantum",
  );
  await page.setViewportSize({ width: 1280, height: 780 });
  await dialog.screenshot({ path: testInfo.outputPath("remote.png") });
  await dialog.locator(".fq-ssh-slot .view-lines").first().click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("# edited");
  await button("Minimize remote workspace").click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Restore remote workspace" }).click();
  await expect(button("Save")).toBeEnabled();
  await page.getByRole("button", {name:"Synthesis", exact:true}).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", {name:"Restore remote workspace"}).click();
  await expect(button("Save")).toBeEnabled();
  await dialog.locator(".fq-ssh-slot .view-lines").first().click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => source).toContain("# edited");
  await expect(button("Save")).toBeDisabled();
  source = "# changed elsewhere";
  version++;
  await page.keyboard.type(" more");
  await button("Save").click();
  await expect(dialog.getByRole("alert")).toContainText("Remote file changed");
  await expect(button("Save")).toBeDisabled();
  expect(source).toBe("# changed elsewhere");
  page.once("dialog", (d) => d.accept());
  await button("Close remote workspace").click();
  await expect(local).toHaveValue("# local draft");
});
