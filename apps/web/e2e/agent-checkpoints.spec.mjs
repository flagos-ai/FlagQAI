import { test, expect } from "@playwright/test";
test("wrapped editor menu allows mouse restore and protects newer edits", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#model");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("# new draft");
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("fq-react-workspace-v1"))?.source ===
      "# new draft",
  );
  await page.addInitScript(() => {
    const key = "fq-react-workspace-v1",
      s = JSON.parse(localStorage.getItem(key));
    if (!s) return;
    s.checkpoints = [
      {
        id: 10,
        time: Date.now(),
        label: "AI edit",
        files: [
          {
            id: JSON.stringify(["scratch", null, s.name, s.language]),
            name: "example.py",
            language: s.language,
            source: "# original",
            after: s.source,
            conflict: false,
          },
        ],
      },
    ];
    localStorage.setItem(key, JSON.stringify(s));
  });
  await page.reload();
  const agent = btn("FlagQAI Agent");
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  const open = async () => {
    await btn("Editor tools").click();
    await btn("Checkpoints (1)").click();
  };
  await editor.fill("# manual");
  await open();
  await expect(btn("Restore drafts")).toBeDisabled();
  await btn("Close checkpoints").click();
  await editor.fill("# new draft");
  await open();
  await btn("Restore drafts").click();
  await expect(editor).toHaveValue("# original");
});
test("pin and group survive reopening history and filter with search", async ({
  page,
}) => {
  const cwd = "/test-workspace";
  await page.route("**/api/agent", (r) => r.fulfill({ json: { cwd } }));
  await page.route("**/v1/sessions*", (r) =>
    r.fulfill({
      json: {
        sessions: ["Alpha", "Beta"].map((title, i) => ({
          sessionId: "fake" + i,
          backendId: "dsh",
          title,
          cwd,
          updatedAt: 2000 - i * 1000,
        })),
      },
    }),
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const rows = page.locator(".fq-history-row");
  await page.goto("/#model");
  const agent = btn("FlagQAI Agent");
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  await btn("Resume Agent session").click();
  await expect(rows).toHaveCount(2);
  await btn("Pin").last().click();
  await expect(rows.first()).toContainText("Beta");
  await btn("Group").first().click();
  await page.getByLabel("Group name").fill("Research");
  await btn("Save group").click();
  await btn("Close session history").click();
  await btn("Resume Agent session").click();
  await expect(rows.first()).toContainText("Beta");
  await page.getByLabel("Filter by group").selectOption("Research");
  await expect(rows).toHaveCount(1);
  await page
    .getByRole("searchbox", { name: "Search conversations" })
    .fill("Alpha");
  await expect(rows).toHaveCount(0);
});
