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
            window.projectMessages = (sent) => {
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
  const mode = (name) =>
    page
      .getByRole("group", { name: "Chat mode" })
      .getByRole("button", { name, exact: true });
  const input = page.locator("#fq-agent-request");
  await expect(mode("Agent")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: test.info().outputPath("agent-ready.png") });
  await button("Conversation options").click();
  await expect(button("Configure automatic compaction")).toBeVisible();
  await page.keyboard.press("Escape");
  await input.fill("Please explain parity.");
  await mode("Ask").click();
  await expect(mode("Ask")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Circuit experiment")).toHaveCount(0);
  await expect(input).toHaveValue("Please explain parity.");
  await button("Send message").click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].text).toContain('"chatMode":"ask"');
  expect(sent[0].text).not.toContain("--port");
  await mode("Plan").click();
  await expect(mode("Plan")).toHaveAttribute("aria-pressed", "true");
  await input.fill("Prepare the steps");
  await button("Send message").click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].text).toContain('"chatMode":"plan"');
  await button("Use plan →").click();
  await expect(mode("Agent")).toHaveAttribute("aria-pressed", "true");
  await expect(input).toHaveValue(/Implement the plan/);
  await expect(button("Circuit experiment")).toBeVisible();
  expect(sent.length).toBe(2);
  await mode("Ask").click();
  await expect(mode("Ask")).toHaveAttribute("aria-pressed", "true");
  controls.mode.current = "workspace-write";
  await button("Send message").click();
  await expect(page.getByText(/session mode changed/)).toBeVisible();
  await expect(input).toHaveValue(/Implement the plan/);
  expect(sent.length).toBe(2);
});
