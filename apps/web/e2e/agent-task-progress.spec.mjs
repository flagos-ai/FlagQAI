import { expect, test } from "@playwright/test";

test("Parallel child controls target one run and preserve sibling progress", async ({page}) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact: true});
  const toggle = button("FlagQAI Agent");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name: "Connected", exact: true})).toBeVisible();
  const input = page.getByRole("textbox", {name: "Message FlagQAI", exact: true});
  await input.fill("Parallel child fixture");
  await button("Send message").click();
  await button("2 subagents running").click();
  const panel = page.getByRole("region", {name: "Task center"});
  const child = panel.locator(".fq-agent-child").filter({hasText: "verification"});
  await child.locator("summary").click();
  await expect(child).toContainText("solver.py");
  const controls = [];
  page.on("request", req => {
    if (req.method() === "POST") controls.push(new URL(req.url()).pathname);
  });
  await child.getByRole("button", {name: "Stop subagent"}).click();
  await expect(child.getByRole("button", {name: "Retry subagent"})).toBeVisible();
  await expect(button("1 subagent running")).toBeVisible();
  await child.getByRole("button", {name: "Retry subagent"}).click();
  await expect(child.locator("summary")).toContainText("Completed");
  await child.locator("summary").click();
  await expect(child).toContainText("Verification recovered.");
  await expect(panel.locator("summary").filter({hasText: "analysis"})).toContainText("Running");
  expect(controls.filter(path => path.endsWith("/control"))).toHaveLength(2);
  expect(controls.filter(path => path.endsWith("/control")).every(path => path.endsWith("/verification/control"))).toBe(true);
  expect(controls.some(path => /\/(cancel|messages)$/.test(path))).toBe(false);
});

test("Circuit recovery reads the original job after a window restart without sending or rerunning", async ({page}) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact: true});
  const toggle = button("FlagQAI Agent");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name: "Connected", exact: true})).toBeVisible();
  const key = await page.evaluate(() => {
    const reference = Object.keys(localStorage).find(k => k.startsWith("fq-agent-session-v1"));
    const {cwd, backendId, sessionId} = JSON.parse(localStorage.getItem(reference));
    const project = reference.split(":").slice(1).join(":") || null;
    const key = "fq-circuit-run-v1:" + JSON.stringify([project, cwd, backendId, sessionId]);
    localStorage.setItem(key, JSON.stringify({client: "old-window", session: sessionId, request: "original"}));
    sessionStorage.clear();
    return key;
  });
  const posts = [];
  page.on("request", request => {
    if (request.method() === "POST" && /\/(actions|messages|jobs)$/.test(request.url())) posts.push(request.url());
  });
  let reads = 0;
  await page.route("**/api/workspace/events?**", route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("request_id") !== "original") return route.continue();
    expect(query.get("client")).toBe("old-window");
    return route.fulfill({json: [{id: "original", origin: "ui", operation: "run", status: "completed",
      result: {job: {id: "original-job"}}}]});
  });
  await page.route("**/api/jobs/original-job", route => ++reads === 1
    ? route.fulfill({status: 503, json: {}})
    : route.fulfill({json: {id: "original-job", name: "Recovered", status: "completed",
      request: {source: "OPENQASM 2.0;", shots: 10, seed: 1},
      result: {counts: {"00": 6, "11": 4}, shots: 10}}}));
  await page.reload();
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await expect(page.locator(".fq-experiment")).toContainText("00 × 6");
  expect(reads).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  expect(posts).toEqual([]);
});

test("Background task survives hiding and reload, then restores an interrupted turn without resending", async ({page}) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact: true});
  const toggle = button("FlagQAI Agent");
  const input = page.getByRole("textbox", {name: "Message FlagQAI", exact: true});
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name: "Connected", exact: true})).toBeVisible();
  const submissions = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/messages")) submissions.push(request.url());
  });
  await input.fill("Interrupted task fixture");
  await button("Send message").click();
  await expect(button("Stop Agent")).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAccessibleDescription(/1\/2.*Review circuit/);
  await page.reload();
  if (await toggle.getAttribute("aria-expanded") === "true") await toggle.click();
  await expect(toggle).toHaveAccessibleDescription(/1\/2.*Review circuit/);
  expect(submissions).toHaveLength(1);
  // Drop the HTTP binding, keeping the native history and ID for resume.
  const resource = submissions[0].replace(/\/messages$/, "");
  await page.goto("about:blank");
  const response = await page.request.delete(resource);
  expect(response.status()).toBe(204);
  await page.goto("/#model");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await expect(button("Continue task")).toBeVisible();
  await button("Task center").click();
  const recovered = page.getByRole("region", {name:"Task center"});
  await expect(recovered).toContainText("Review circuit");
  await expect(recovered).toContainText("Tasks 1/2");
  await button("Collapse task center").click();
  await button("Continue task").click();
  await expect(input).toHaveValue(/Review the previous task/);
  await expect(input).toHaveValue(/In progress · "Review circuit"/);
  await expect(input).toHaveValue(/Reported complete · "Read source"/);
  await expect(input).toBeFocused();
  await expect(button("Stop Agent")).toHaveCount(0);
  await input.fill("Keep my replacement draft");
  await page.reload();
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await expect(input).toHaveValue("Keep my replacement draft");
  await expect(button("Continue task")).toHaveCount(0);
  await button("New chat").click();
  await page.getByRole("button", {name:/Background chats 1/}).click({timeout:5000});
  await page.locator(".fq-background-project").getByRole("button", {name:/Continue task/}).click({timeout:5000});
  await expect(input).toHaveValue("Keep my replacement draft");
  expect(submissions).toHaveLength(1);
});

test("Agent task summary names the live step and keeps the finished checklist", async ({
  page,
}) => {
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const draft = "# Keep this circuit draft during the progress check.\n";
  await editor.fill(draft);
  const agent = page.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await agent.getAttribute("aria-expanded")) !== "true")
    await agent.click();
  await page
    .getByRole("button", { name: "Connect Agent", exact: true })
    .click();
  const connected = page.getByRole("status", {
    name: "Connected",
    exact: true,
  });
  await expect(connected).toBeVisible();
  await page
    .getByRole("textbox", { name: "Message FlagQAI", exact: true })
    .fill("Inspect circuit progress.");
  await page.getByRole("button", { name: "Send message", exact: true }).click();

  const input = page.getByRole("textbox", { name: "Message FlagQAI", exact: true });
  const sent = [];
  page.on("request", request => {
    if (request.method() === "POST" && /\/(messages|compact)$/.test(request.url())) sent.push(request.url());
  });
  const counter = page.getByRole("button", { name: /Tasks 0\/3/ });
  await expect(counter).toBeVisible();
  await input.fill("/tasks");
  await input.press("Enter");
  const details = page.getByRole("region", { name: "Task center" });
  await expect(details.getByRole("listitem")).toHaveCount(3);
  await expect(details).toContainText("Review Bell circuit");
  await page.keyboard.press("Escape");
  await expect(counter).toBeFocused();
  await expect(input).toHaveValue("");
  await input.fill("/context");
  await input.press("Enter");
  await expect(page.getByRole("dialog", { name: "Conversation options" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(sent).toEqual([]);
  const progress = page.getByRole("region", { name: "Task progress" });
  const checklist = progress.locator("details").filter({
    has: page.getByRole("progressbar"),
  });
  const summary = checklist.locator(":scope > summary");
  await expect(summary).toContainText("Tasks 0/3");
  await expect(summary).toContainText("Inspect circuit");
  await expect(summary).not.toContainText("Review gate semantics");
  const live = page.locator(".fq-agent-work-live");
  await expect(live).toBeVisible();
  await expect(live.locator(".fq-live-activity-summary strong")).toBeVisible();
  await expect(live.locator(".fq-live-activity-preview")).toContainText(
    "Inspect circuit",
  );
  await expect(checklist).not.toHaveAttribute("open");
  await summary.press("Enter");
  await expect(checklist.getByRole("listitem")).toHaveCount(3);
  await summary.press("Enter");
  await expect(summary).toContainText("Tasks 2/3");
  await expect(summary).toContainText("Summarize findings");
  await agent.click();
  await expect(agent).toHaveAccessibleDescription(/2\/3.*Summarize findings/);
  await expect(agent).toHaveAccessibleDescription(/Completed/, {timeout: 45000});
  await agent.click();
  await expect(agent).toHaveAccessibleDescription("Agent");

  await expect(connected).toBeVisible();
  await expect(counter).toHaveCount(0);
  const history = page
    .getByRole("log", { name: "Agent conversation" })
    .getByText(/^Worked for /);
  await history.click();
  await expect(summary).toContainText("Tasks 3/3");
  await expect(summary).not.toContainText("Summarize findings");
  await summary.press("Enter");
  await expect(checklist.getByRole("listitem").last()).toContainText(
    "Summarize findings",
  );
  await expect(editor).toHaveValue(draft);
});

test("Agent fork keeps the original on failure and resumes a distinct conversation without sending", async ({page}) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact: true});
  const toggle = button("FlagQAI Agent");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await button("Connect Agent").click();
  const connected = page.getByRole("status", {name: "Connected", exact: true});
  await expect(connected).toBeVisible();
  const input = page.getByRole("textbox", {name: "Message FlagQAI", exact: true});
  await input.fill("transcript scroll acceptance\nExplain this circuit");
  await button("Send message").click();
  await expect(input).toHaveAttribute("data-follow-up", "true");
  const sent = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/messages")) sent.push(request.url());
  });
  await page.route("**/sessions/*/fork", route => route.fulfill({
    status: 409, json: {error: {code: "session_busy", message: "Session busy"}},
  }), {times: 1});
  await input.fill("/fork");
  const failed = page.waitForResponse(r => r.url().endsWith("/fork"));
  await input.press("Enter");
  const original = await failed;
  expect(original.status()).toBe(409);
  await expect(input).toHaveValue("/fork");
  await expect(page.getByText(/Session busy/).first()).toBeVisible();
  const success = page.waitForResponse(r => r.url() === original.url());
  const opened = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/v1/sessions"));
  await input.press("Enter");
  const response = await success;
  expect(response.status()).toBe(201);
  const {ref} = await response.json();
  expect((await opened).postDataJSON().sessionId).toBe(ref.sessionId);
  await expect(input).toHaveValue("");
  await expect(connected).toBeVisible();
  await expect(page.getByText("Switched to conversation fork")).toBeVisible();
  await expect(input).toHaveAttribute("data-follow-up", "true");
  expect(sent).toEqual([]);
});

test("Agent inventory and message fork preserve the draft and omit later replies", async ({page}) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact: true});
  const toggle = button("FlagQAI Agent");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await button("Connect Agent").click();
  const connected = page.getByRole("status", {name: "Connected", exact: true});
  await expect(connected).toBeVisible();
  const input = page.getByRole("textbox", {name: "Message FlagQAI", exact: true});
  await input.fill("/mcp");
  await input.press("Enter");
  const tools = page.getByRole("dialog", {name: "MCP tools"});
  await button("Install & connect").click();
  await expect(tools.getByRole("status")).toHaveText("Installing…");
  await expect(tools.getByRole("status")).toHaveText("Connection failed");
  await button("Reconnect").click();
  await expect(tools.getByRole("listitem")).toHaveCount(2);
  await tools.getByRole("textbox").fill("simulate");
  await expect(tools.getByRole("listitem")).toHaveCount(1);
  await expect(tools).toContainText("flagquantum");
  await button("Disable mcp__flagquantum__simulate").click();
  await button("Enable mcp__flagquantum__simulate").click();
  await expect(button("Disable mcp__flagquantum__simulate")).toBeVisible();
  await button("Disconnect").click();
  await expect(tools.getByRole("listitem")).toHaveCount(0);
  await button("Connect").click();
  await expect(tools.getByRole("listitem")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.route("**/sessions/*/inventory", r => r.fulfill({status: 503, json: {}}), {times: 1});
  await input.fill("/skills");
  await input.press("Enter");
  const skills = page.getByRole("dialog", {name: "Loaded skills"});
  await expect(skills.getByRole("alert")).toBeVisible();
  await skills.getByRole("button", {name: "Refresh"}).click();
  await expect(skills).toContainText("analysis");
  await button("Add skill").click();
  await skills.getByLabel("Skill name").fill("review-example");
  await skills.getByLabel("Description").fill("Check test inputs");
  await skills.getByLabel("Instructions").fill("Review the input.");
  await button("Add to session").click();
  await button("Disable review-example").click();
  await expect(button("Enable review-example")).toBeVisible();
  await button("Remove review-example").click();
  await expect(skills).not.toContainText("review-example");
  await page.keyboard.press("Escape");
  await input.fill("transcript scroll acceptance\nFirst question");
  await button("Send message").click();
  await expect(input).toHaveAttribute("data-follow-up", "true");
  await input.fill("Unsent follow-up");
  const question = page.getByLabel("Your message", {exact:true}).first();
  await question.hover();
  const fork = page.waitForResponse(r => r.url().endsWith("/fork"));
  await button("Fork from this message").click();
  const response = await fork;
  expect(response.request().postDataJSON().anchor).toBe("1");
  expect(response.status()).toBe(201);
  await expect(page.getByText("Switched to conversation fork")).toBeVisible();
  await expect(connected).toBeVisible();
  await expect(question).toContainText("First question");
  await expect(page.locator(".fq-agent-message.assistant")).toHaveCount(0);
  await expect(input).toHaveValue("Unsent follow-up");
  await button("Resume Agent session").click();
  const {ref} = await response.json();
  const child = page.locator('.fq-history-row[data-depth="1"]').filter({
    has: page.getByRole("radio", {name: new RegExp(ref.sessionId + "$")}),
  });
  await expect(child.first()).toBeVisible();
  const parent = child.first().locator("xpath=preceding-sibling::*[1]");
  const toggleBranch = parent.getByRole("button", {name: /^Branches/});
  await toggleBranch.click();
  await expect(child).toHaveCount(0);
  await page.getByPlaceholder("Search conversations").fill("Fork");
  await expect(page.locator(".fq-history-row").first()).toContainText("Fork");
});

for (const parallel of [false, true]) test("Project switch preserves background " + (parallel ? "children" : "turn"), async ({page}) => {
  const button = name => page.getByRole("button", {name, exact: true});
  const project = "active-" + Date.now();
  const other = "other-" + Date.now();
  for (const path of [project, other])
    expect((await page.request.post("/api/projects", {data: {path, create: true}})).ok()).toBeTruthy();
  await page.goto("/#model");
  const select = async name => {
    await button("Switch project").click();
    await page.locator(".fq-project-switch").getByRole("button", {name, exact: true}).click();
  };
  await select(project);
  const toggle = button("FlagQAI Agent");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await expect(page.locator(".fq-agent-project")).toContainText(project);
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name: "Connected", exact: true})).toBeVisible();
  const input = page.getByRole("textbox", {name: "Message FlagQAI", exact: true});
  const sent = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith("/messages")) sent.push(req.url());
  });
  await input.fill(parallel ? "Parallel child fixture" : "Background project fixture");
  await button("Send message").click();
  await expect(button(parallel ? "2 subagents running" : "Stop Agent")).toBeVisible();
  await select(other);
  await expect(page.locator(".fq-agent-project")).toContainText(other);
  await input.fill("untouched draft");
  await button("Background projects 1").click();
  const row = page.getByRole("region", {name: project, exact: true});
  const resource = sent[0].replace(/\/messages$/, "");
  if (parallel) {
    const child = row.locator(".fq-agent-child").filter({hasText: "verification"});
    await child.locator("summary").click();
    await child.getByRole("button", {name: "Stop subagent"}).click();
    await child.getByRole("button", {name: "Retry subagent"}).click();
    await expect(row.locator("summary").filter({hasText: "analysis"})).toContainText("Running");
  } else {
    await expect(row).toContainText("Check background circuit");
    const stale = await page.request.post(resource + "/cancel", {data:{expectedTurn: 999}});
    expect(stale.status()).toBe(409);
    const original = await (await page.request.get(resource)).json();
    expect((await page.request.delete(resource)).status()).toBe(204);
    const resumed = page.waitForResponse(r => r.request().method() === "POST" &&
      r.url().endsWith("/v1/sessions") && r.status() === 201);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const restored = (await (await resumed).json()).session;
    expect(restored.sessionId).toBe(original.session.sessionId);
    expect(restored.id).not.toBe(original.session.id);
    await expect(page.getByRole("region", {name: project, exact: true})).toContainText("Check background circuit");
    await row.getByRole("button", {name: "Stop", exact: true}).click();
    await expect(row).toContainText("Continue task");
  }
  await expect(input).toHaveValue("untouched draft");
  if (parallel) await row.getByRole("button", {name: project, exact: true}).click();
  else await row.getByRole("button", {name: /Continue task/}).click();
  await expect(page.locator(".fq-agent-project")).toContainText(project);
  if (parallel) await expect(button("1 subagent running")).toBeVisible();
  else await expect(input).toHaveValue(/In progress · "Check background circuit"/);
  expect(sent).toHaveLength(1);
});

test("Task center stops and resumes a parked chat in another project without sending", async ({page}) => {
  const button = name => page.getByRole("button", {name, exact: true});
  const source = "parked-" + Date.now();
  const other = "destination-" + Date.now();
  for (const path of [source, other])
    expect((await page.request.post("/api/projects", {data:{path, create:true}})).ok()).toBeTruthy();
  await page.goto("/#model");
  const select = async name => {
    await button("Switch project").click();
    await page.locator(".fq-project-switch").getByRole("button", {name, exact:true}).click();
  };
  await select(source);
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  const input = page.locator("#fq-agent-request");
  const messages = [], stops = [];
  page.on("request", request => {
    if (request.method() !== "POST") return;
    if (request.url().endsWith("/messages")) messages.push(request.url());
    if (request.url().endsWith("/cancel")) stops.push([request.url(), request.postDataJSON().expectedTurn]);
  });
  await input.fill("Background project fixture");
  await button("Send message").click();
  await expect(button("Stop Agent")).toBeVisible();
  await button("New chat").click();
  const tasks = page.getByRole("button", {name:/Background chats 1/});
  await expect(tasks).toBeVisible();
  await input.fill("Other chat draft");
  await select(other);
  await expect(page.locator(".fq-agent-project")).toContainText(other);
  await tasks.click();
  const center = page.getByRole("region", {name:"Task center"});
  await expect(center).toBeVisible();
  await expect(center).toContainText(source);
  await expect(center).toContainText("Check background circuit");
  await expect(center.locator("xpath=ancestor::*[@popover]")).toHaveCount(0);
  await center.getByRole("button", {name:"Stop", exact:true}).click();
  await expect(center).toContainText("Interrupted");
  expect(stops).toEqual([[messages[0].replace(/messages$/, "cancel"), 1]]);
  await center.getByRole("button", {name:/Continue task/}).click();
  await expect(page.locator(".fq-agent-project")).toContainText(source);
  await expect(input).toHaveValue(/Check background circuit/);
  expect(messages).toHaveLength(1);
});

test("Task center keeps a draft intact when stopping another chat in the same pane", async ({page}) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact:true});
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  const input = page.locator("#fq-agent-request");
  await input.fill("Background project fixture");
  await button("Send message").click();
  await expect(button("Stop Agent")).toBeVisible();
  await button("New chat").click();
  await input.fill("Keep this draft");
  const toggle = page.getByRole("button", {name:/Background chats 1/});
  await toggle.click();
  const center = page.getByRole("region", {name:"Task center"});
  await center.getByRole("button", {name:"Stop", exact:true}).click();
  await expect(center.getByRole("button", {name:/Continue task/})).toBeVisible({timeout:5000});
  await expect(input).toHaveValue("Keep this draft");
  expect(await center.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await button("Collapse task center").click();
  await expect(toggle).toBeFocused();
});

test("Task center header opens when empty and counts running chats once", async ({page}, testInfo) => {
  await page.goto("/#model");
  const button = name => page.getByRole("button", {name, exact:true});
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  const header = page.locator(".fq-agent-header");
  const toggle = header.getByRole("button", {name:"Task center", exact:true});
  const center = page.getByRole("region", {name:"Task center", exact:true});
  await expect(toggle).toHaveText("");
  await toggle.click();
  await expect(center).toContainText("No tasks yet");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(center).toHaveCount(0);
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name:"Connected", exact:true})).toBeVisible();
  const input = page.locator("#fq-agent-request");
  await input.fill("/tasks");
  await input.press("Enter");
  await expect(center).toContainText("No tasks yet");
  await toggle.click();
  const first = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/messages"));
  await input.fill("Parallel child fixture");
  await button("Send message").click();
  await expect(button("2 subagents running")).toBeVisible();
  await expect(toggle).toHaveText("1");
  await button("New chat").click();
  await expect(button("Background chats 1")).toBeVisible();
  await input.fill("Background project fixture");
  await button("Send message").click();
  await expect(toggle).toHaveText("2");
  await expect(toggle).toHaveAccessibleDescription("2 running");
  await toggle.click();
  await expect(center).toContainText("Check background circuit");
  await expect(header).toHaveCSS("height","44px");
  await header.screenshot({path:testInfo.outputPath("task-header.png")});
  await button("Stop Agent").click();
  await expect(toggle).toHaveText("1");
  await expect(center).toBeVisible();

  // One unresponsive parked chat must not delay its sibling's status or controls.
  await toggle.click();
  await button("New chat").click();
  const slow = (await first).url().replace(/messages$/, "activity");
  await page.addInitScript(url => {
    const fetch = window.fetch;
    const gate = new Promise(resolve => { window.releaseSlowTask = resolve; });
    window.fetch = async (resource, init) => {
      const request = resource instanceof Request ? resource.url : String(resource);
      if (new URL(request, location.href).href === url) await gate;
      return fetch(resource, init);
    };
  }, slow);
  await page.reload();
  await toggle.click();
  await expect(center.locator(".fq-background-project")).toHaveCount(2, {timeout:4000});
  await expect(center.getByText(/Last known/)).toHaveCount(1, {timeout:4000});
  await expect(center.getByRole("button", {name:/Continue task/})).toBeVisible({timeout:4000});
  await page.evaluate(() => window.releaseSlowTask());
  await expect(center.getByText(/Last known/)).toHaveCount(0);
  await expect(toggle).toHaveText("1");
});

test("Task center reconciles two native chats after a cold offline restart without replay", async ({page}) => {
  const network = "http://127.0.0.1:" + process.env.FQ_TEST_PROXY_PORT + "/__fixture/network";
  const configure = async data => expect((await page.request.post(network, {data})).ok()).toBeTruthy();
  const stats = async () => (await page.request.get(network)).json();
  const before = (await stats()).submissionCount;
  const button = name => page.getByRole("button", {name, exact:true});
  const source = "recover-" + Date.now();
  const other = "other-" + Date.now();
  for (const path of [source, other])
    expect((await page.request.post("/api/projects", {data:{path,create:true}})).ok()).toBeTruthy();
  const select = async name => {
    await button("Switch project").click();
    await page.locator(".fq-project-switch").getByRole("button", {name, exact:true}).click();
    await expect(page.locator(".fq-agent-project")).toContainText(name);
  };
  const sent = [];
  page.on("request", r => {
    if (r.method() === "POST" && r.url().endsWith("/messages")) sent.push(r.url());
  });
  await page.goto("/#model");
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await select(source);
  await button("Connect Agent").click();
  await expect(page.getByRole("status", {name:"Connected", exact:true})).toBeVisible();
  const input = page.locator("#fq-agent-request");
  await input.fill("Interrupted task fixture");
  await button("Send message").click();
  await expect(button("Stop Agent")).toBeVisible();
  await button("New chat").click();
  await expect(button("Background chats 1")).toBeVisible();
  await input.fill("Background project fixture");
  await button("Send message").click();
  // This fixture has no Git checkout. Confirm sharing before switching projects.
  const accepted = page.waitForResponse(r => r.url().endsWith("/messages") && r.request().method() === "POST");
  await button("Send anyway").click();
  expect((await (await accepted).json()).receipt.accepted).toBe(true);
  await expect(button("Stop Agent")).toBeVisible();
  await select(other);
  const center = page.getByRole("region", {name:"Task center",exact:true});
  await button("Task center").click();
  await expect(center).toContainText("Check background circuit");
  const expected = (await Promise.all(sent.map(async url =>
    (await (await page.request.get(url.replace(/\/messages$/, ""))).json()).session.sessionId))).sort();
  await page.evaluate(() => sessionStorage.clear());
  await page.goto("about:blank");
  const resumed = [];
  page.on("request", r => {
    if (r.method() === "POST" && r.url().endsWith("/v1/sessions")) resumed.push(r.postDataJSON().sessionId);
  });
  try {
    await configure({offline:true, restartAgent:true});
    // The last known state must be readable before a stalled activity call returns.
    await page.addInitScript(() => {
      const fetch = window.fetch;
      const gate = new Promise(resolve => { window.releaseActivity = resolve; });
      window.activityCalls = 0;
      window.fetch = async (resource, init) => {
        const url = resource instanceof Request ? resource.url : String(resource);
        if (url.endsWith("/activity")) {
          window.activityCalls++;
          await gate;
        }
        return fetch(resource, init);
      };
    });
    await page.goto("/#model");
    if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
    await button("Task center").click();
    await expect(center.locator(".fq-background-project")).toHaveCount(2, {timeout:6000});
    await expect(center.getByText(/Last known/)).toHaveCount(2, {timeout:5000});
    await expect(center.getByRole("button", {name:/Stop|Continue task/})).toHaveCount(0);
    await expect(button("Task center")).toHaveText("");
    await expect.poll(() => page.evaluate(() => window.activityCalls)).toBeGreaterThanOrEqual(2);
    await page.evaluate(() => window.releaseActivity());
    await expect.poll(() => page.evaluate(() => window.activityCalls), {timeout:6000}).toBeGreaterThanOrEqual(4);
    // A local service restart does not fire a browser network event.
    await configure({offline:false});
    await expect(center.getByText(/Last known/)).toHaveCount(0, {timeout:8000});
    await expect(center).toContainText("Check background circuit");
    await expect(center.getByRole("button", {name:/Continue task/})).toHaveCount(1, {timeout:5000});
    expect(resumed.sort()).toEqual(expected);
    await center.getByRole("button", {name:/Continue task/}).click();
    await expect(input).toHaveValue(/In progress · "Review circuit"/, {timeout:8000});
    await expect(input).toHaveValue(/Reported complete · "Read source"/);
    expect(sent).toHaveLength(2);
    expect((await stats()).submissionCount).toBe(before + 2);
  } finally {
    await configure({offline:false});
  }
});

test("Pause a specific turn and resume with additional instructions only after review", async ({page}) => {
  const button = name => page.getByRole("button", {name, exact: true});
  await page.goto("/#model");
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  const input = page.locator("#fq-agent-request");
  const messages = [], stops = [];
  page.on("request", r => {
    if (r.method() !== "POST") return;
    if (r.url().endsWith("/messages")) messages.push(r.postDataJSON());
    if (r.url().endsWith("/cancel")) stops.push(r.postDataJSON());
  });
  await input.fill("Background project fixture");
  await button("Send message").click();
  await expect(button("Pause task")).toBeVisible();
  const supportsSteer = process.env.FQ_TEST_TEAM === "1";
  if (supportsSteer) {
    await input.fill("Use the local simulator");
    await button("Add instructions").click({timeout:4000});
    await expect(input).toHaveValue("");
    expect(messages[1]).toMatchObject({placement:"steer",expectedTurn:1});
    expect(stops).toHaveLength(0);
  }
  const beforePause = supportsSteer ? 2 : 1;
  await input.fill("Limit to two qubits");
  await button("Pause task").click();
  await button("Resume with instructions").click({timeout:5000});
  expect(stops).toEqual([{cause:"interrupt", expectedTurn:1}]);
  expect(messages).toHaveLength(beforePause);
  await expect(input).toHaveValue(/first unfinished step[\s\S]*Limit to two qubits/);
  await button("Send message").click();
  await expect.poll(() => messages.length).toBe(beforePause + 1);
  expect(messages[beforePause].text).toContain("Limit to two qubits");
});
