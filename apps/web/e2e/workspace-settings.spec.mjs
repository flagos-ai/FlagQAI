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
  await dialog.getByRole("button", { name: "简体中文" }).click();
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
