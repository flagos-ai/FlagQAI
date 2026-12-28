import { test, expect } from "@playwright/test";
test("the inline experiments view keeps filters and an unsent goal across views", async ({
  page,
}) => {
  await page.goto("/#model");
  const hub = page.getByRole("region", { name: "Experiments" });
  const button = (name) => hub.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: "Experiments", exact: true }).click();
  await expect(button("Studies")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Python runs")).toHaveCount(0);
  await hub.getByLabel("Search studies").fill("first pass");
  await button("Queue").click();
  await button("New study").click();
  const goal = hub.getByLabel("Research goal");
  await goal.fill("Compare two circuits without submitting");
  await button("Studies").click();
  await expect(hub.getByLabel("Search studies")).toHaveValue("first pass");
  await page.setViewportSize({ width: 720, height: 580 });
  await button("Queue").click();
  await expect(goal).toHaveValue("Compare two circuits without submitting");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("Submit study").click({ trial: true });
  const rail = page.getByRole("navigation", { name: "Research workspace" });
  const experiments = rail.getByRole("button", { name: "Experiments" });
  await expect(experiments).toHaveAttribute("aria-current", "page");
  await rail.getByRole("button", { name: "Editor", exact: true }).click();
  await expect(hub).toBeHidden();
  await experiments.click();
  await expect(goal).toHaveValue("Compare two circuits without submitting");
  expect((await hub.boundingBox()).width).toBeLessThan(720);
  await page.keyboard.press("Escape");
  await expect(hub).toBeHidden();
  await page
    .getByRole("button", { name: "Command palette", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Research queue", exact: true })
    .click();
  await expect(button("Tasks")).toHaveAttribute("aria-pressed", "true");
  await button("Close experiments").click();
});
test("saved Python results open Jobs and Quantum without replacing the draft", async ({
  page,
}, info) => {
  const post = await page.request.post("/api/python/runs", {
    data: {
      name: "Bell experiment",
      source: `import flagquantum as fq
circuit = fq.Circuit(2).h(0).cx(0, 1)
result = fq.run(circuit, outputs=fq.counts(), options=fq.ExecutionOptions(shots=128, seed=42))
fq.save("bell-hub.fqx", result.plan, result=result)
print(result.counts)
`,
    },
  });
  expect(post.ok()).toBeTruthy();
  const { id } = await post.json();
  await expect
    .poll(async () => {
      const run = await (
        await page.request.get("/api/python/runs/" + id)
      ).json();
      if (run.status === "failed") throw Error(JSON.stringify(run.logs));
      return run.collection_status;
    })
    .toBe("completed");
  // Use a scripted queue entry to exercise the round link without sending a model request.
  const row = {
    id: "study-test",
    goal: "Inspect a Bell pair",
    group: "bell",
    title: "Bell study",
    backend: "dsh",
    kind: "study",
    status: "completed",
    label: "Study complete",
    updated: 1,
  };
  await page.route("**/api/studies", (route) => route.fulfill({ json: [row] }));
  await page.route("**/api/studies/library", (route) =>
    route.fulfill({ json: [row] }),
  );
  await page.route("**/api/studies/study-test", (route) =>
    route.fulfill({
      json: {
        ...row,
        elapsed: 1000,
        study: {
          goal: row.goal,
          group: row.group,
          limits: { tokens: 12000, minutes: 10, rounds: 1 },
          used: 100,
          reason: "Finished",
          trials: [{ id, code: "", plan: "", points: [] }],
        },
      },
    }),
  );
  await page.goto("/#model");
  const draft = page.getByLabel("Quantum model code editor", { exact: true });
  await draft.fill("# Keep my work");
  const hub = page.getByRole("region", { name: "Experiments" });
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (const [action, hash] of [
    ["View result", "jobs"],
    ["Open circuit", "program"],
  ]) {
    let history = hub;
    if (hash === "jobs") {
      await button("Experiments").click();
      await hub.getByRole("button", { name: "Queue", exact: true }).click();
      await hub.getByRole("button", { name: /Bell study/ }).click();
      await hub.getByText("Python runs by round", { exact: true }).click();
      await hub.getByRole("button", { name: /Round 1 ·/ }).click();
      await expect(hub.getByLabel("Search experiments")).toHaveValue("");
    } else {
      await button("Jobs").click();
      await page
        .getByRole("group", { name: "Job source" })
        .getByText("Python", { exact: true })
        .click();
      await page.getByLabel("Search Python runs").fill("Bell experiment");
      history = page.getByRole("region", { name: "Python runs" });
      const summary = history.locator(".fq-job-heading");
      await expect(
        summary.getByRole("heading", { name: "Bell experiment" }),
      ).toBeVisible();
      await expect(summary.locator(".fq-job-status")).toHaveText("Completed");
      await expect(
        summary.getByRole("button", { name: "Copy job ID" }),
      ).toBeVisible();
      await expect(history.locator(".fq-job-metrics")).toContainText(
        "Experiment files",
      );
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          value: {
            writeText: async (text) => {
              window.copiedRunId = text;
            },
          },
        });
      });
      await summary.getByRole("button", { name: "Copy job ID" }).click();
      expect(await page.evaluate(() => window.copiedRunId)).toBe(id);
      await expect(summary.getByText("Copied", { exact: true })).toBeVisible();
    }
    await expect(history.getByRole("link", { name: /bell-hub/ })).toBeVisible();
    await page.screenshot({ path: info.outputPath(hash + ".png") });
    await history.getByRole("button", { name: action, exact: true }).click();
    await expect(hub).toBeHidden();
    await expect(page).toHaveURL(new RegExp("#" + hash + "$"));
    if (hash === "jobs")
      await expect(
        page.getByRole("region", { name: "Job results" }),
      ).toContainText("bell-hub");
    else
      await expect(
        page.getByRole("group", {
          name: "Interactive hierarchical quantum circuit",
        }),
      ).toBeVisible();
    await button("Editor").click();
    await expect(draft).toHaveValue("# Keep my work");
  }
});
