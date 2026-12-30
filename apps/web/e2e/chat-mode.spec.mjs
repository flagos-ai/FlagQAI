import { test, expect } from "@playwright/test";
test("switch modes, gate execution and use a plan without sending it", async ({
  page,
}) => {
  const controls = {
    mode: {
      available: true,
      current: "workspace-write",
      options: [{ id: "read-only" }, { id: "workspace-write" }],
    },
    plan: { available: true, active: false, pending: null },
  };
  const sent = [];
  const id = "mode-test";
  await page.route("**/v1/sessions", (r) =>
    r.request().method() === "POST"
      ? r.fulfill({
          status: 201,
          json: {
            session: {
              ...r.request().postDataJSON(),
              backendId: "dsh",
              id,
              status: "idle",
              sessionId: "test",
            },
          },
        })
      : r.continue(),
  );
  // Playwright route.fulfill closes SSE immediately, so keep the test
  // stream alive across mode changes and push projections into it.
  await page.addInitScript(
    ({ id, controls }) => {
      const original = window.fetch;
      window.fetch = (resource, init) => {
        const url =
          resource instanceof Request ? resource.url : String(resource);
        if (!url.includes("/sessions/" + id + "/events"))
          return original(resource, init);
        let seq = 0;
        const body = new ReadableStream({
          start(controller) {
            const emit = (event) =>
              controller.enqueue(
                new TextEncoder().encode(
                  "event: agent-event\ndata: " +
                    JSON.stringify({
                      session: id,
                      id: ++seq,
                      event,
                      meta: {},
                    }) +
                    "\n\n",
                ),
              );
            window.projectMessages = (sent, context) => {
              const rows = sent.flatMap((m, i) => [
                { kind: "user", id: 2 * i + 1, seq: 2 * i + 1, text: m.text },
                {
                  kind: "assistant",
                  id: 2 * i + 2,
                  seq: 2 * i + 2,
                  text: "1. Inspect files\n2. Add tests",
                },
              ]);
              emit({
                type: "session.view",
                reset: true,
                working: false,
                context,
                rows,
                order: rows.map((r) => r.id),
              });
            };
            emit({ type: "session.controls", controls });
            window.projectMessages([]);
          },
        });
        return Promise.resolve(
          new Response(body, {
            headers: { "Content-Type": "text/event-stream" },
          }),
        );
      };
    },
    { id, controls },
  );
  await page.route("**/v1/sessions/mode-test/**", async (r) => {
    const suffix = new URL(r.request().url()).pathname.split("/").at(-1);
    const data = r.request().postDataJSON();
    if (suffix === "compact") {
      await page.evaluate(() =>
        window.projectMessages([], {
          compactSupported: true,
          compaction: { phase: "summary" },
        }),
      );
      return r.fulfill({ json: { outcome: "requested" } });
    }
    if (suffix === "messages") {
      sent.push(data);
      await page.evaluate((messages) => window.projectMessages(messages), sent);
      return r.fulfill({ status: 202, json: { receipt: { accepted: true } } });
    }
    if (suffix === "plan") {
      controls.plan.active = data.active;
      controls.mode.current = data.active ? "read-only" : "workspace-write";
    }
    if (suffix === "controls" && data) controls.mode.current = data.id;
    if (suffix === "controls" || suffix === "plan")
      return r.fulfill({ json: controls });
    return r.fulfill({
      status: 404,
      json: { error: { message: "not supported" } },
    });
  });
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const toggle = button("FlagQAI Agent");
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  await button("Connect Agent").click();
  const mode = page.getByRole("combobox", { name: "Chat mode" });
  const selectMode = async (value) => {
    await button("Conversation options").click();
    await mode.selectOption(value);
    await expect(mode).toHaveValue(value);
    await page.keyboard.press("Escape");
    await expect(mode).toHaveCount(0);
  };
  const input = page.locator("#fq-agent-request");
  await expect(mode).toHaveCount(0);
  const meter = button("Conversation options");
  await expect(meter).toHaveText("—");
  const report = (usedTokens, source) =>
    page.evaluate(
      ([usedTokens, source]) =>
        window.projectMessages([], {
          compactSupported: true,
          occupancy: { usedTokens, contextWindow: 128000, source },
          autoPolicy: { enabled: true, thresholdRatio: 0.8 },
        }),
      [usedTokens, source],
    );
  await report(115200, "backend");
  await expect(meter).toHaveText("90%");
  await expect(meter).toHaveAttribute("data-high", "true");
  await meter.click();
  await expect(
    page.getByRole("progressbar", { name: "Context window usage" }),
  ).toHaveAttribute("aria-valuenow", "90");
  await expect(page.getByText("115,200 / 128,000 tokens")).toBeVisible();
  await expect(button("Configure automatic compaction")).toContainText("80%");
  const popup = page.getByRole("dialog", { name: "Conversation options" });
  await expect(popup).toBeInViewport({ ratio: 1 });
  await expect(popup.getByText("Workspace", { exact: true })).toHaveCount(0);
  await expect(popup.getByText("Copy draft")).toHaveCount(0);
  await button("Compact context").click();
  await expect(meter).toHaveText("Compacting");
  await expect(button("Send message")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".fq-agent-compact-notice")).toHaveCount(0);
  await report(20480, "backend");
  await meter.click();
  const bounds = await popup.boundingBox();
  const composer = await page.locator(".fq-agent-input").boundingBox();
  expect(bounds.y + bounds.height).toBeLessThan(composer.y);
  expect(Math.abs(bounds.x - composer.x)).toBeLessThan(3);
  await input.click();
  await expect(popup).toHaveCount(0);
  await report(32000, "sample");
  await expect(meter).toHaveText("≈25%");
  await page.screenshot({ path: test.info().outputPath("agent-ready.png") });
  await button("Conversation options").click();
  await expect(mode).toHaveValue("agent");
  await page.keyboard.press("Escape");
  await expect(meter).toBeFocused();
  await meter.click();
  await meter.click();
  await expect(popup).toHaveCount(0);
  await meter.click();
  await expect(button("Configure automatic compaction")).toBeVisible();
  await page.keyboard.press("Escape");
  await input.fill("Please explain parity.");
  const originalSize = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 650 });
  await meter.click();
  await expect(popup).toBeInViewport({ ratio: 1 });
  await expect(button("Copy agent request")).toBeEnabled();
  await expect(button("Clear draft")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("Please explain parity.");
  await page.setViewportSize(originalSize);
  await selectMode("ask");
  await expect(button("Circuit experiment")).toHaveCount(0);
  await expect(input).toHaveValue("Please explain parity.");
  await button("Send message").click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].text).toContain('"chatMode":"ask"');
  expect(sent[0].text).not.toContain("--port");
  await selectMode("plan");
  await input.fill("Prepare the steps");
  await button("Send message").click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].text).toContain('"chatMode":"plan"');
  await button("Edit plan →").click();
  await expect(page.locator(".fq-access-notice")).toHaveCount(0);
  await expect(input).toHaveValue(/Implement the plan/);
  await expect(button("Circuit experiment")).toBeVisible();
  await expect(input).toHaveValue(/1. Inspect files\n2. Add tests/);
  await input.fill((await input.inputValue()).replace("Add tests", "Run tests"));
  expect(sent.length).toBe(2);
  await selectMode("ask");
  controls.mode.current = "workspace-write";
  await button("Send message").click();
  await expect(page.getByText(/session mode changed/)).toBeVisible();
  await expect(input).toHaveValue(/Implement the plan/);
  expect(sent.length).toBe(2);
});
