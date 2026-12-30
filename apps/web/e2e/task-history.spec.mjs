import { test, expect } from "@playwright/test";

test("task history filters across projects, resumes and forks without sending", async ({page}) => {
  const first = "timeline-" + Date.now(), second = "other-" + Date.now();
  for (const path of [first,second])
    expect((await page.request.post("/api/projects", {data:{path,create:true}})).ok()).toBeTruthy();
  const sends = [], forks = [];
  page.on("request", r => {
    if (r.method() !== "POST") return;
    if (r.url().endsWith("/messages")) sends.push(r.url());
    if (r.url().endsWith("/fork")) forks.push(r.postDataJSON());
  });
  const button = name => page.getByRole("button", {name, exact:true});
  const select = async name => {
    await button("Switch project").click();
    await page.locator(".fq-project-switch").getByRole("button",{name,exact:true}).click();
  };
  const history = page.getByRole("dialog", {name:"Resume Agent session"});
  const tasks = history.getByRole("region",{name:"Task history"});
  const show = async () => {
    await button("Resume Agent session").click();
    await history.getByRole("button",{name:"Tasks",exact:true}).click();
    await history.getByRole("searchbox").fill(first);
    await expect(tasks.locator(".fq-turn-toggle")).toHaveCount(2,{timeout:6000});
  };
  await page.goto("/#model");
  await select(first);
  if (await button("FlagQAI Agent").getAttribute("aria-expanded") !== "true") await button("FlagQAI Agent").click();
  await button("Connect Agent").click();
  const input = page.locator("#fq-agent-request");
  await input.fill("Usage error fixture");
  await button("Send message").click();
  await expect(input).toHaveValue("");
  await input.fill("control acceptance: permission");
  await button("Send message").click();
  await button("Reject").click();
  await expect(button("Stop Agent")).toHaveCount(0);
  await input.fill("Unsent follow-up");
  await select(second);
  await expect(page.locator(".fq-agent-project")).toContainText(second);
  await show();
  await history.getByLabel("Task status").selectOption("failed");
  await expect(tasks).toContainText("Turn 1");
  await history.getByLabel("Task status").selectOption("");
  await tasks.getByRole("button",{name:/Turn 2/}).click();
  await expect(tasks).toContainText("Approval");
  await expect(tasks).toContainText("Rejected");
  await tasks.getByRole("button",{name:"Continue task"}).click();
  await expect(page.locator(".fq-agent-project")).toContainText(first);
  await expect(input).toHaveValue("Unsent follow-up");
  await show();
  await tasks.getByRole("button",{name:/Turn 1/}).click();
  await tasks.getByRole("button",{name:"Fork from message"}).click();
  await expect.poll(() => forks.length).toBe(1);
  expect(forks[0].anchor).toBeTruthy();
  await expect(page.getByText("Switched to conversation fork",{exact:true})).toBeVisible();
  expect(sends).toHaveLength(2);
});
