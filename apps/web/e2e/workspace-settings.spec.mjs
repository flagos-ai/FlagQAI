import { test, expect } from "@playwright/test";
test.use({ locale: "en-US" });
test("preferences persist and switching language preserves the editor", async ({
  page,
}) => {
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Dismiss welcome").click();
  const draft = "# unsaved model\nprint('Model')";
  await page
    .getByRole("textbox", { name: "Quantum model code editor" })
    .fill(draft);
  await button("Workspace settings").click();
  const dialog = page.getByRole("dialog");
  await button("English").press("ArrowRight");
  await expect(button("简体中文")).toBeFocused();
  await expect(button("English")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveAccessibleName("工作台设置");
  for (const name of ["深色", "仅图标", "左侧", "折叠"]) {
    await button(name).click();
    await expect(button(name)).toHaveAttribute("aria-pressed", "true");
  }
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("textbox", { name: "量子模型代码编辑器" }),
  ).toHaveValue(draft);
  await expect(button("编辑器")).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.locator(".fq-welcome")).toHaveCount(0);
  await page.keyboard.press("Control+,");
  await expect(dialog).toHaveAccessibleName("工作台设置");
  for (const name of ["深色", "仅图标", "左侧", "折叠"])
    await expect(button(name)).toHaveAttribute("aria-pressed", "true");
  await button("English").click();
  await button("Quick start").click();
  await expect(dialog).toHaveAccessibleName("FlagQuantum guide");
  await dialog.getByText("Open the model editor").click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Quantum model code editor" }),
  ).toHaveValue(draft);
});
test("first visit and settings lead to real setup dialogs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 540 });
  await page.goto("/#model");
  await page.locator(".fq-welcome").getByText("Quick start").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Check your compute environment").click();
  await expect(dialog).toHaveAccessibleName("Compute environment");
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Workspace settings", exact: true })
    .click();
  await dialog.getByText("Agent models & providers").click();
  await expect(dialog).toHaveAccessibleName("Models and providers");
  await expect(dialog.locator(".fq-settings-heading h3")).toBeFocused();
  await expect(dialog.getByText("Providers", { exact: true })).toBeVisible();
});

test("latency probe is manual and sends only saved model identifiers", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/v1/backends", (r) =>
    r.fulfill({
      json: {
        backends: [
          {
            id: "dsh",
            label: "DSH",
            detection: { installed: true, auth: "ready" },
          },
        ],
      },
    }),
  );
  await page.route("**/v1/providers", (r) =>
    r.fulfill({
      json: {
        ready: true,
        available: true,
        active: "baai",
        catalog: [],
        configured: [
          {
            kind: "custom",
            route: "baai",
            models: ["flash", "other"],
            baseURL: "https://test.invalid",
            api: "anthropic-messages",
            keyConfigured: true,
          },
        ],
      },
    }),
  );
  await page.route("**/api/agent/provider-latency", (r) => {
    calls++;
    expect(r.request().postDataJSON()).toEqual({
      agent: "dsh",
      route: "baai",
      model: "flash",
    });
    return r.fulfill({ json: { firstTextMs: 1271 } });
  });
  await page.goto("/#model");
  await page
    .getByRole("button", { name: "Workspace settings", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Agent models & providers").click();
  await dialog.getByText("Providers", { exact: true }).click();
  const probe = dialog.getByRole("button", { name: /Test latency/ });
  await expect(probe).toBeVisible();
  expect(calls).toBe(0);
  await probe.click();
  await expect(probe).toContainText("1.27 s");
  expect(calls).toBe(1);
});

test("discovered Agents appear in settings and the chat switcher without opening a chat", async ({
  page,
}) => {
  const created = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/v1/sessions"
    )
      created.push(request.url());
  });
  await page.route("**/v1/backends", (route) =>
    route.fulfill({
      json: {
        backends: [
          { id: "dsh", label: "DSH" },
          { id: "codex", label: "Codex" },
          { id: "claude", label: "Claude Code" },
        ].map((backend) => ({
          ...backend,
          detection: { installed: true, auth: "ok" },
        })),
      },
    }),
  );
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Workspace settings").click();
  await button("Agent models & providers").click();
  const dialog = page.getByRole("dialog");
  const backends = dialog.getByRole("navigation", { name: "Agent backends" });
  await expect(backends.getByRole("button", { pressed: true })).toHaveCount(1);
  for (const name of ["DeepSeek Harness", "Codex", "Claude Code"]) {
    await expect(
      dialog.getByRole("button", { name, exact: true }),
    ).toBeVisible();
  }
  await page.keyboard.press("Escape");
  const agent = button("FlagQAI Agent");
  if ((await agent.getAttribute("aria-expanded")) !== "true")
    await agent.click();
  const selector = page.getByRole("combobox", {
    name: "Switch Agent and start a new chat",
  });
  for (const id of ["dsh", "codex", "claude"]) {
    await expect(selector.locator('option[value="' + id + '"]')).toBeEnabled();
  }
  expect(created).toEqual([]);
});

test("Chinese workspace keeps filter values and retries history without starting a run", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("fq-interface-language", "zh-CN"),
  );
  await page.route("**/api/{experiments,jobs}", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/#model");
  const navigate = (name) =>
    page.locator(".fq-nav").getByRole("button", { name, exact: true }).click();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("笔记本").click();
  await expect(button("全部运行")).toBeVisible();
  await expect(button("重启内核")).toBeVisible();
  await button("Python").click();
  await navigate("综合");
  await expect(
    page.getByText("可以运行 Python", { exact: true }),
  ).toBeVisible();
  await navigate("电路");
  await expect(button("导入量子程序")).toBeVisible();
  await expect(page.getByText("本地最多保留 8 个快照")).toHaveCount(0);
  await navigate("任务");
  await expect(page.getByLabel("按状态筛选任务")).toContainText("全部状态");

  const methods = [];
  await page.route("**/v1/backends", route => route.fulfill({
    json: { backends: [{ id: "dsh", label: "DSH", detection: { installed: true, auth: "ready" } }] },
  }));
  let offline = true;
  await page.route("**/api/python/runs", (route) => {
    methods.push(route.request().method());
    return route.fulfill(
      offline
        ? { status: 503, json: { error: "History unavailable" } }
        : { json: [] },
    );
  });
  await page
    .locator(".fq-job-sources")
    .getByText("Python", { exact: true })
    .click();
  const alert = page
    .getByRole("alert")
    .filter({ hasText: "History unavailable" });
  await expect(alert).toBeVisible();
  await expect(page.getByText("暂无 Python 运行记录")).toHaveCount(0);
  offline = false;
  await alert.getByRole("button", { name: "重试" }).click();
  await expect(page.getByText("暂无 Python 运行记录")).toBeVisible();
  expect(methods.length).toBeGreaterThanOrEqual(2);
  expect([...new Set(methods)]).toEqual(["GET"]);
  const status = page.getByRole("combobox", { name: "运行状态", exact: true });
  await status.selectOption({ label: "已超时" });
  await expect(status).toHaveValue("timed_out");
  await navigate("实验");
  await expect(page.getByRole("region", { name: "实验", exact: true }).getByText("全部研究")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("single Agent settings keep model entry and recovery available in a narrow window", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.route("**/v1/backends", route => route.fulfill({
    json: { backends: [{ id: "dsh", label: "DSH", detection: { installed: true, auth: "ready" } }] },
  }));
  let offline = true;
  await page.route("**/v1/providers", route => route.fulfill(offline
    ? { status: 503, json: { error: { code: "harness_unavailable", message: "Agent offline" } } }
    : { json: { available: true, ready: false, catalog: [], configured: [] } }));
  await page.goto("/#model");
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Workspace settings").click();
  await button("Agent models & providers").click();
  const dialog = page.getByRole("dialog", { name: "Models and providers" });
  await expect(dialog.getByRole("alert")).toContainText("Agent offline");
  offline = false;
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await button("Add provider").click();
  const ids = dialog.getByLabel("Provider model IDs");
  await ids.pressSequentially("test-model");
  await expect(ids).toHaveValue("test-model");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog.getByText("test-model", { exact: true })).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("empty project sidebar keeps onboarding separate from file actions", async ({ page }, info) => {
  await page.goto("/#model");
  const explorer = page.locator(".fq-project-explorer");
  const actions = explorer.locator(".fq-start-options button");
  const guide = explorer.locator(".fq-welcome");
  await expect(actions).toHaveText(["Open project", "Open remote folder"]);
  await expect(guide.locator("img")).toHaveCount(0);
  const button = name => page.getByRole("button", { name, exact: true });
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 640 });
    await expect(guide).toBeVisible();
    await expect.poll(() => explorer.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect.poll(() => guide.evaluate(el =>
      el.parentElement.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
    )).toBeLessThan(20);
    const sidebar = page.locator(".fq-app > .fq-sidebar:not(.fq-agent-right)");
    await sidebar.screenshot({ path: info.outputPath("sidebar-" + width + ".png") });
    if (width === 1440) {
      const edge = page.getByRole("separator", { name: "Resize left sidebar" });
      await edge.press("Home");
      await expect(edge).toHaveAttribute("aria-valuenow", "170");
      await expect.poll(() => actions.evaluateAll(([local, remote]) =>
        remote.offsetHeight <= local.offsetHeight,
      )).toBe(true);
      await sidebar.screenshot({ path: info.outputPath("sidebar-min.png") });
      await button("Workspace settings").click();
      await button("简体中文").click();
      await button("深色").click();
      await page.keyboard.press("Escape");
      await expect(guide.getByRole("button", { name: "快速入门" })).toBeVisible();
    }
  }
  await guide.getByRole("button", { name: "快速入门" }).focus();
  await page.keyboard.press("Tab");
  await expect(button("关闭入门提示")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(guide).toHaveCount(0);
});
