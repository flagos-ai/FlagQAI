import { test, expect } from "@playwright/test";

test("live compaction, session and turn costs and opt-in notifications survive replay", async ({ page }) => {
  await page.addInitScript(() => {
    window.alerts = [];
    window.Notification = class {
      static permission = sessionStorage.getItem("test-permission") || "default";
      static async requestPermission() {
        sessionStorage.setItem("test-permission", "granted");
        return this.permission = "granted";
      }
      constructor(title, options) { window.alerts.push({title, body: options.body}); }
    };
    document.hasFocus = () => false;
  });
  await page.goto("/#model");
  const button = name => page.getByRole("button", { name, exact: true });
  const agent = button("FlagQAI Agent");
  if (await agent.getAttribute("aria-expanded") !== "true") await agent.click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status", { name: "Connected", exact: true })).toBeVisible();
  const meter = button("Conversation options");
  await meter.click();
  const toggle = page.getByRole("checkbox", {name: "Background task notifications"});
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(toggle).toBeChecked();
  await page.keyboard.press("Escape");
  await page.locator("#fq-agent-request").fill("Usage fixture");
  await button("Send message").click();
  await expect(meter).toHaveText("Compacting");
  await meter.click();
  const popup = page.getByRole("dialog", {name: "Conversation options"});
  await expect(popup).toContainText("Summarizing · 420 chars");
  await expect(meter).toHaveText("9%");
  await popup.getByText(/Compaction history/).click();
  await expect(popup).toContainText("110,000 → 12,000");
  await popup.getByText(/Usage & cost/).click();
  await expect(popup).toContainText("USD 0.008");
  await expect(popup).toContainText("1,000 tokens");
  await expect(popup).toContainText("In 700 · Out 200 · Cache read 100");
  await expect(popup).toContainText("Cost unavailable");
  await expect.poll(() => page.evaluate(() => window.alerts)).toEqual([{title: "FlagQAI", body: "Task completed"}]);
  await page.reload();
  await expect(meter).toHaveText("9%");
  await meter.click();
  await expect(toggle).toBeChecked();
  await expect(popup).toContainText("Compaction history · 1");
  expect(await page.evaluate(() => window.alerts)).toEqual([]);
  await page.keyboard.press("Escape");
  await page.locator("#fq-agent-request").fill("Usage error fixture");
  await button("Send message").click();
  await expect.poll(() => page.evaluate(() => window.alerts.map(a => a.body))).toEqual(["Task failed or was interrupted"]);
  await page.locator("#fq-agent-request").fill("control acceptance: permission");
  await button("Send message").click();
  await expect.poll(() => page.evaluate(() => window.alerts.map(a => a.body))).toEqual(["Task failed or was interrupted", "Task needs your input"]);
  await meter.click();
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
});

test("parallel chats retain permission requests, notify and jump to the exact turn", async ({ page }) => {
  await page.addInitScript(() => {
    window.notices = [];
    window.Notification = class {
      static permission = "granted";
      constructor(_, options) { this.body = options.body; window.notices.push(this); }
      close() {}
    };
    localStorage.setItem("fq-agent-notifications-v1", "on");
  });
  const sends = [];
  page.on("request", r => {
    if (r.method() === "POST" && r.url().endsWith("/messages")) sends.push(r.url());
  });
  await page.goto("/#model");
  const button = name => page.getByRole("button", { name, exact: true });
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  const input = page.locator("#fq-agent-request");
  await input.fill("control acceptance: permission");
  await button("Send message").click();
  await expect(button("Reject")).toBeVisible();
  await button("New chat").click();
  await expect(button("Background chats 1 · Needs input 1")).toBeVisible({timeout:5000});
  await input.fill("Usage fixture");
  await button("Send message").click();
  await expect(button("Conversation options")).toHaveText("Compacting");
  await button("Background chats 1 · Needs input 1").click();
  const currentUsage = page.locator(".fq-background-project").filter({hasText:"Current chat"}).locator(".fq-task-usage");
  await expect(currentUsage.locator("summary")).toContainText("1,000 tokens");
  await expect(currentUsage.locator("[title='Elapsed time including waits']")).toBeVisible();
  await button("Needs input →").click();
  await expect(button("Reject")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.notices.some(n => n.body === "Task completed")), {timeout:8000}).toBe(true);
  await page.evaluate(() => window.notices.find(n => n.body === "Task completed").onclick());
  await expect(button("Conversation options")).toHaveText("9%");
  await expect(button("Reject")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await button("Background chats 1 · Needs input 1").click();
  await page.locator(".fq-background-project header button").first().click();
  await button("Reject").click();
  await expect(page.locator(".fq-agent-message.assistant")).toContainText("The read was rejected");
  expect(new Set(sends).size).toBe(2);
  expect(sends).toHaveLength(2);
});

test("manual compaction and the saved threshold use the native session", async ({page}) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact:true});
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name:"Connected", exact:true})).toBeVisible();
  await button("Conversation options").click();
  await button("Configure automatic compaction").click();
  const threshold = page.getByLabel("Compaction threshold percent");
  await expect(threshold).toHaveValue("80");
  await threshold.fill("75");
  await page.locator(".fq-auto-compaction-dialog").getByRole("button", {name:"Save", exact:true}).click();
  await expect(page.locator(".fq-auto-compaction-dialog")).toContainText("Saved to this session");
  await page.keyboard.press("Escape");
  await button("Conversation options").click();
  await expect(button("Configure automatic compaction")).toContainText("75%");
  await button("Compact context").click();
  await expect(button("Conversation options")).toHaveText("9%");
  await button("Conversation options").click();
  const popup = page.getByRole("dialog", { name:"Conversation options" });
  await expect(popup).toContainText("116,000 tokens left");
  await popup.getByText(/Compaction history/).click();
  await expect(popup).toContainText("110,000 → 12,000 · −98,000");
});

test("task usage separates a background turn from its session total after reload", async ({ page }, testInfo) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact:true});
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  const input = page.locator("#fq-agent-request");
  await input.fill("Usage fixture");
  await button("Send message").click();
  await expect(button("Conversation options")).toHaveText("Compacting");
  await expect(button("Conversation options")).toHaveText("9%");
  await button("Conversation options").click();
  await page.getByText("Turn budget · Off", {exact:true}).click();
  await page.getByLabel("Token limit", {exact:true}).fill("1000");
  await page.getByLabel("Cost limit", {exact:true}).fill("0.01");
  await button("Save budget").click();
  await page.keyboard.press("Escape");
  await input.fill("Metered background fixture");
  await button("Send message").click();
  await expect(button("Stop Agent")).toBeVisible();
  await button("New chat").click();
  const tasks = page.getByRole("button", {name:/Background chats 1/});
  const details = page.locator(".fq-background-project .fq-task-usage").first();
  await tasks.click();
  const center = page.getByRole("region", {name:"Task center"});
  const tokens = center.getByRole("meter", {name:"Token budget"});
  const cost = center.getByRole("meter", {name:"Cost budget"});
  await expect(tokens).toHaveAttribute("aria-valuenow", "50");
  await expect(details.locator("summary")).toContainText("500 tokens");
  await expect(details.locator("summary")).not.toContainText("USD 0.008");
  await expect(details.locator("summary")).toContainText("USD 0.003", {timeout:8000});
  await expect(cost).toHaveAttribute("aria-valuetext", /30%.*0.003.*USD 0.01/);
  await center.screenshot({path:testInfo.outputPath("turn-budget.png")});
  const elapsed = await details.locator("[title='Elapsed time including waits']").innerText();
  expect(elapsed).toMatch(/^\d+s$/);
  await page.reload();
  await tasks.click();
  await expect(details.locator("summary")).toContainText(elapsed);
  await expect(tokens).toHaveAttribute("aria-valuenow", "50");
  await expect(cost).toHaveAttribute("aria-valuenow", "30");
  expect(await center.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await details.locator("summary").click();
  const turn = details.locator(".fq-usage-row").first();
  await expect(turn).toContainText("USD 0.003");
  await expect(turn).toContainText("In 370 · Out 80 · Cache write 50");
  const total = details.locator(".fq-usage-row").last();
  await expect(total).toContainText("Session total");
  await expect(total).toContainText("1,500 tokens");
  await expect(total).toContainText("USD 0.011");
});

test("turn budgets warn before stopping a detached task and stay scoped to one chat", async ({page}) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact:true});
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name:"Connected",exact:true})).toBeVisible();
  const menu = button("Conversation options");
  await menu.click();
  await page.getByText("Turn budget · Off", {exact:true}).click();
  const limit = page.getByLabel("Token limit", {exact:true});
  await limit.fill("-10");
  await expect(button("Save budget")).toBeDisabled();
  await limit.fill("1000");
  await button("Save budget").click();
  await expect(page.locator(".fq-budget summary")).toContainText("1,000 tokens");
  await page.keyboard.press("Escape");
  const sent = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/messages"));
  await page.locator("#fq-agent-request").fill("Budget fixture");
  await button("Send message").click();
  const request = await sent;
  expect(request.postDataJSON().budget).toEqual({tokens:1000});
  await expect(page.locator(".fq-budget-notice")).toContainText("80% · Near limit");
  await button("Tasks · Running").click();
  const meter = page.getByRole("meter", {name:"Token budget"});
  await expect(meter).toHaveAttribute("aria-valuenow", "80");
  await button("Collapse task center").click();
  await button("New chat").click();
  await menu.click();
  await expect(page.locator(".fq-budget summary")).toContainText("Off");
  await page.keyboard.press("Escape");
  const resource = request.url().replace(/\/messages$/, "");
  await expect.poll(async () => (await (await page.request.get(resource + "/activity")).json()).budget?.state,
    {timeout:9000}).toBe("stopped");
  await page.getByRole("button", {name:/Background chats 1.*Budget alert/}).click();
  await expect(meter).toHaveAttribute("aria-valuenow", "100");
  await expect(page.locator(".fq-background-project .fq-budget-notice")).toContainText("100% · Limit reached, task stopped");
  await page.locator(".fq-background-project header button").first().click();
  await expect(button("Continue task")).toBeVisible({timeout:5000});
  const stopped = page.locator(".fq-agent-panel .fq-budget-notice");
  await expect(stopped).toContainText("task stopped", {timeout:5000});
  await page.reload();
  await expect(stopped).toContainText("task stopped", {timeout:5000});
  await menu.click();
  await page.locator(".fq-budget summary").click();
  await button("Disable budget").click();
  await expect(page.locator(".fq-budget summary")).toContainText("Off");
});

test("a silent task hits its deadline and continuation uses the revised budget", async ({page}) => {
  const button = name => page.getByRole("button",{name,exact:true});
  await page.goto("/#model");
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status",{name:"Connected",exact:true})).toBeVisible();
  const input = page.locator("#fq-agent-request");
  async function setLimit(seconds) {
    await button("Conversation options").click();
    await page.locator(".fq-budget summary").click();
    const limit = page.getByLabel("Time limit (s)",{exact:true});
    await limit.fill("0");
    await expect(button("Save budget")).toBeDisabled();
    await limit.fill(String(seconds));
    await button("Save budget").click();
    await page.keyboard.press("Escape");
  }
  await setLimit(2);
  await input.fill("Background project fixture");
  await button("Send message").click();
  await expect(page.locator(".fq-budget-strip")).toBeVisible();
  await expect(page.locator(".fq-budget-notice")).toContainText("Time budget",{timeout:6000});
  await expect(button("Continue task")).toBeVisible({timeout:6000});
  await setLimit(30);
  await button("Continue task").click();
  await expect(input).toHaveValue(/Resume at the first unfinished step/);
  const sent = page.waitForRequest(r=>r.method()==="POST" && r.url().endsWith("/messages"));
  await button("Send message").click();
  expect((await sent).postDataJSON().budget).toEqual({seconds:30});
  await button("Stop Agent").click();
});

test("child usage alone can bring its parent to the token limit", async ({page}) => {
  const button = name => page.getByRole("button", {name, exact:true});
  await page.goto("/#model");
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name:"Connected", exact:true})).toBeVisible();
  await button("Conversation options").click();
  await page.locator(".fq-budget summary").click();
  await page.getByLabel("Token limit", {exact:true}).fill("100");
  await button("Save budget").click();
  await page.keyboard.press("Escape");
  const sent = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/messages"));
  await page.locator("#fq-agent-request").fill("Child budget fixture");
  await button("Send message").click();
  const activity = (await sent).url().replace(/\/messages$/, "/activity");
  await expect(page.locator(".fq-budget-notice")).toContainText("task stopped");
  expect(await (await page.request.get(activity)).json()).toMatchObject({
    budget: {state:"stopped"}, usage: {children:[{id:"worker", usage:{input:60, output:10}}]},
  });
});

test("project budget interrupts a live chat and persists after reload", async ({page}) => {
  const path = "budget-" + Date.now();
  const created = await page.request.post("/api/projects", {data:{path,create:true}});
  expect(created.ok()).toBeTruthy();
  const button = name => page.getByRole("button", {name,exact:true});
  await page.goto("/#model");
  await button("Switch project").click();
  await page.locator(".fq-project-switch").getByRole("button",{name:path,exact:true}).click();
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status",{name:"Connected",exact:true})).toBeVisible();
  await button("Task center").click();
  const area = page.getByRole("region", {name:"Project usage"});
  await area.getByText("Project budget · Off",{exact:true}).click();
  await area.getByLabel("Token limit").fill("1000");
  await area.getByRole("button",{name:"Save budget"}).click();
  await expect(area.locator(".fq-budget summary")).toContainText("1,000");
  await button("Collapse task center").click();
  await page.locator("#fq-agent-request").fill("Budget fixture");
  const submitted = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/messages"));
  await button("Send message").click();
  const request = await submitted;
  const notice = page.locator(".fq-budget-notice").filter({hasText:"Project budget"});
  await expect(notice).toContainText("80%");
  const url = page.url();
  await page.goto("about:blank");
  const resource = request.url().replace(/\/messages$/, "");
  await expect.poll(async () => (await (await page.request.get(resource + "/activity")).json()).session.status,
    {timeout:9000}).toBe("idle");
  const blocked = await page.request.post(request.url(), {
    headers:{"X-FlagQAI-Project":(await created.json()).id},
    data:{clientMessageId:"blocked",text:"Blocked",placement:"turn"},
  });
  expect((await blocked.json()).receipt).toMatchObject({accepted:false,reason:expect.stringContaining("Project budget")});
  await page.goto(url);
  await expect(notice).toContainText("Limit reached");
  await page.locator("#fq-agent-request").fill("Blocked");
  await expect(button("Send message")).toBeDisabled();
});
