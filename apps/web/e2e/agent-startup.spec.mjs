import { test, expect } from "@playwright/test";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const draft = page => page.getByRole("textbox", {name: "Message FlagQAI", exact:true});
async function openPanel(page) {
  await page.goto("/#model");
  const agent = button(page, "FlagQAI Agent");
  if (await agent.getAttribute("aria-expanded") !== "true") await agent.click();
}

test("starting and retrying does not depend on history or submit the chat draft", async ({page}) => {
  let opens = 0;
  const messages = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith("/messages")) messages.push(req.url());
  });
  await page.route("**/v1/sessions", route => {
    if (route.request().method() === "GET") return route.fulfill({ status: 503 });
    if (++opens === 1) return route.fulfill({
      status: 503, json: {error:{code:"backend_unavailable",message:"Fixture is restarting"}},
    });
    return route.continue();
  });
  await openPanel(page);
  await draft(page).fill("Keep this unsent draft");
  await button(page, "Start chat").click();
  await expect(page.getByText("Could not start this chat.")).toBeVisible();
  await page.getByText("Technical details", {exact:true}).click();
  await expect(page.getByText("Fixture is restarting")).toBeVisible();
  await button(page, "Retry").click();
  await expect(page.getByRole("status", { name:"Connected", exact:true })).toBeVisible();
  await expect(draft(page)).toHaveValue("Keep this unsent draft");
  expect(opens).toBe(2);
  expect(messages).toEqual([]);
});

test("an unavailable runtime is detected before a session is created", async ({page}) => {
  let installed = false, opens = 0;
  await page.route("**/v1/backends", route => installed ? route.continue() :
    route.fulfill({json:{backends:[{id:"dsh",detection:{installed:false}}]}}));
  page.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith("/v1/sessions")) opens++;
  });
  await openPanel(page);
  await expect(page.getByText("No Agent backend is installed.")).toBeVisible();
  await button(page,"Check setup").click();
  await expect(page.getByRole("dialog",{name:"Runtime diagnostics"})).toBeVisible();
  await expect(page.getByText("Backend unavailable", {exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  expect(opens).toBe(0);
  installed = true;
  await button(page,"Retry").click();
  await expect(button(page,"Start chat")).toBeEnabled();
  expect(opens).toBe(0);
  await button(page,"Start chat").click();
  await expect(page.getByRole("status",{name:"Connected",exact:true})).toBeVisible();
  expect(opens).toBe(1);
});

test("missing model setup opens provider settings and rechecks without creating a chat", async ({page}) => {
  let configured = false;
  const posts = [];
  await page.route("**/v1/backends", route => route.fulfill({
    json: {backends:[{id:"dsh",detection:{installed:true,auth:"unknown"}}]},
  }));
  await page.route("**/v1/providers", route => route.fulfill({
    json: {available:true, ready:configured, configured:[], catalog:[]},
  }));
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("/v1/")) posts.push(req.url());
  });
  await openPanel(page);
  await draft(page).fill("Keep the question");
  await button(page,"Set up model").click();
  await expect(page.getByRole("dialog",{name:"Models and providers"})).toBeVisible();
  await expect(button(page,"Start new chat")).toBeDisabled();
  configured = true;
  await page.keyboard.press("Escape");
  await expect(button(page,"Start chat")).toBeEnabled();
  await expect(draft(page)).toHaveValue("Keep the question");
  expect(posts).toEqual([]);
});

test("Chinese setup reports an incompatible service without opening a session", async ({page}) => {
  await page.addInitScript(() => localStorage.setItem("fq-interface-language", "zh-CN"));
  let requests = 0;
  await page.route("**/v1/health", route => route.fulfill({
    json:{product:"FlagQAI", protocolVersion:"legacy", backendCount:1},
  }));
  page.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith("/v1/sessions")) requests++;
  });
  await openPanel(page);
  await expect(page.getByText("请更新并重启 Agent 服务。")).toBeVisible();
  await expect(button(page,"重试")).toBeEnabled();
  await expect(button(page,"运行环境诊断")).toBeVisible();
  expect(requests).toBe(0);
});

test("checking the Agent keeps the empty conversation and draft stable", async ({ page }) => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route("**/v1/backends", async route => {
    await pending;
    await route.continue();
  });
  await openPanel(page);
  try {
    await expect(page.getByRole("status", { name: "Connecting…", exact: true })).toBeVisible();
    await expect(page.locator(".fq-agent-state-note")).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Suggested questions" })).toBeVisible();
    await draft(page).fill("Unsent");
  } finally {
    release();
  }
  await expect(button(page, "Start chat")).toBeEnabled();
  await expect(draft(page)).toHaveValue("Unsent");
  await expect(page.locator(".fq-agent-connection-status")).not.toHaveAttribute("data-connecting", "true");
});

test("new chats isolate drafts and attachments, including after reload", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("fq-agent-attachments-v1", JSON.stringify([
      { id: "first", name: "private.py", kind: "model", source: "print(1)" },
    ]));
  });
  await openPanel(page);
  await draft(page).fill("First conversation only");
  await button(page, "Connect Agent").click();
  await expect(page.getByRole("status", {name: "Connected", exact: true})).toBeVisible();
  const attachment = page.locator(".fq-attachment-chip");
  await expect(attachment).toHaveCount(1);
  await expect(draft(page)).toHaveValue("First conversation only");
  const first = await page.evaluate(() => localStorage.getItem("fq-agent-session-v1"));
  await button(page, "New chat").click();
  await expect(draft(page)).toHaveValue("");
  await expect(attachment).toHaveCount(0);
  await draft(page).fill("Second conversation");
  await page.reload();
  await expect(draft(page)).toHaveValue("Second conversation");
  await expect(attachment).toHaveCount(0);
  await page.evaluate(first => localStorage.setItem("fq-agent-session-v1", first), first);
  await page.reload();
  await expect(draft(page)).toHaveValue("First conversation only");
  await expect(attachment).toHaveCount(1);
});
