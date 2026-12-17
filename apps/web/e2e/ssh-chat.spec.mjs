import { test, expect } from "@playwright/test";
for (const backend of ["dsh", "codex"])
  test(
    "SSH chat explores, reviews, executes and repairs via " + backend,
    async ({ page }, testInfo) => {
      const original = "print('old')\n",
        next = "print('new')\n";
      let source = original,
        revision = 1,
        runs = 0,
        writes = 0;
      const submitted = [];
      let readOnly = false,
        opens = 0,
        cursor = 0;
      await page.route("**/api/compute-environment/nodes", (route) =>
        route.fulfill({
          json: {
            active_node: null,
            nodes: [
              {
                id: "node",
                name: "Cluster",
                config: {
                  transport: "ssh",
                  ssh_target: "user@cluster.invalid",
                },
              },
            ],
          },
        }),
      );

      let active;
      const actions = [];
      const responses = [
        { summary: "Locate tests", search: "check" },
        { summary: "Inspect source", read: ["app.py"] },
        {
          summary: "Prepare fix",
          edits: [
            { path: "app.py", source: next },
            { path: "test.py", source: "pass", create: true },
          ],
        },
        { summary: "Verify", argv: ["python3", "test.py"] },
        { summary: "Investigate failure", read: ["app.py"] },
        { summary: "Repair", edits: [{ path: "app.py", source: "print(42)" }] },
        { summary: "Fixed on node" },
      ];
      await page.route("**/api/remote-files", (route) => {
        const r = route.request().postDataJSON();
        actions.push(r.action);
        const json = (data) => route.fulfill({ json: data });
        const entries = [{ name: "app.py", directory: false }];
        if (r.action === "open")
          return json({
            entries,
            root: "/work/chat",
            session: "bound",
            name: "Cluster",
          });
        expect(r.session).toBe("bound");
        if (r.action === "list") return json({ entries });
        if (r.action === "search")
          return json({ matches: ["app.py"], partial: false });
        if (r.action === "read")
          return json({ source, version: String(revision) });
        if (r.action === "save") {
          expect(r.version).toBe(String(revision));
          source = r.source;
          writes++;
          return json({ version: String(++revision) });
        }
        if (r.action === "create") {
          expect(r.path).toBe("test.py");
          writes++;
          return json({ version: "created" });
        }
        expect(r.action).toBe("exec");
        expect(r.argv).toEqual(["python3", "test.py"]);
        runs++;
        return json({ output: "failure line 2", exit: 1, stopped: null });
      });
      // Hold the first canonical message until we see the partial response.
      await page.addInitScript(() => {
        const original = window.fetch;
        window.fetch = async (...args) => {
          const response = await original(...args);
          if (window.finishPreview || !response.url.includes("/review/events")) return response;
          window.fetch = original;
          const data = await response.text();
          const boundary = data.lastIndexOf(
            "event: agent-event",
            data.indexOf("assistant.message"),
          );
          const encoder = new TextEncoder();
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(encoder.encode(data.slice(0, boundary)));
                window.finishPreview = () => {
                  controller.enqueue(encoder.encode(data.slice(boundary)));
                  controller.close();
                };
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          );
        };
      });
      await page.goto("/#model");
      const button = (name) => page.getByRole("button", { name, exact: true });
      await button("Open remote folder").click();
      await button("Open folder").click();
      const panel = page.locator(".fq-ssh-chat");
      await expect(panel).toBeVisible();
      await panel
        .getByLabel("SSH Agent", { exact: true })
        .selectOption(backend);
      await page.route("**/v1/sessions/review/model", (route) =>
        route.fulfill({ json: { session: active } }),
      );
      await page.route("**/v1/sessions", (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const req = route.request().postDataJSON();
        expect(req.backendId).toBe(backend);
        opens++;
        active = { ...req, id: "review" };
        readOnly = false;
        return route.fulfill({
          status: 201,
          json: { session: { ...req, id: "review" } },
        });
      });
      await page.route("**/v1/sessions/review", (route) =>
        route.fulfill({ status: 204 }),
      );
      await page.route("**/v1/sessions/review/controls", (route) => {
        expect(route.request().postDataJSON().id).toBe("read-only");
        readOnly = true;
        return route.fulfill({ json: { mode: { current: "read-only" } } });
      });
      await page.route("**/v1/sessions/review/messages", (route) => {
        expect(readOnly).toBe(true);
        submitted.push(route.request().postDataJSON());
        return route.fulfill({
          status: 202,
          json: { receipt: { accepted: true } },
        });
      });
      await page.route("**/v1/sessions/review/events", (route) => {
        expect(Number(route.request().headers()["last-event-id"])).toBe(cursor);
        const first = [
          { type: "turn.start", turn: 1 },
          {
            type: "user.message",
            source: "user",
            id: submitted.at(-1).clientMessageId,
          },
        ];

        const content = responses[submitted.length - 1];
        const events = [
          ...(backend === "dsh" ? first.reverse() : first),
          {
            type: "assistant.delta",
            index: 0,
            turn: 1,
            delta: {
              kind: "text",
              text: '{"summary":"Live preview","argv":["secret"]}',
            },
          },
          {
            type: "assistant.message",
            canonical: true,
            turn: 1,
            blocks: [{ type: "text", text: JSON.stringify(content) }],
          },
          { type: "turn.end", turn: 1, reason: { kind: "completed" } },
        ];
        return route.fulfill({
          contentType: "text/event-stream",
          body: events
            .map(
              (event, i) =>
                "event: agent-event\ndata: " +
                JSON.stringify({
                  id: ++cursor,
                  session: "review",
                  meta: {},
                  event,
                }) +
                "\n\n",
            )
            .join(""),
        });
      });

      await panel.getByLabel("SSH message").fill("fix and verify");
      await panel.getByRole("button", { name: "Send message" }).click();
      await expect(panel.getByText("Live preview")).toBeVisible();
      await expect(panel).not.toContainText("secret");
      expect(actions).not.toContain("list");
      await page.evaluate(() => window.finishPreview());
      const apply = button("Apply changes");
      await expect(apply).toBeVisible();
      expect(writes).toBe(0);
      expect(actions).toContain("search");
      expect(submitted[2].text).toContain("print('old')");
      await apply.click();
      await expect(button("Run on node")).toBeVisible();
      expect(writes).toBe(2);
      expect(runs).toBe(0);
      await button("Run on node").click();
      await expect(apply).toBeVisible();
      expect(submitted[4].text).toContain("failure line 2");
      expect(runs).toBe(1);
      await apply.click();
      await expect(panel.getByText("Fixed on node")).toBeVisible();
      expect(opens).toBe(1);
      expect(submitted).toHaveLength(7);
      expect(source).toBe("print(42)");
      await panel.getByRole("button", { name: "New chat" }).click();
      await panel.getByRole("button", { name: "Chat history" }).click();
      await panel.getByRole("button", { name: "fix and verify" }).click();
      await expect(panel.getByText("Fixed on node")).toBeVisible();
    },
  );
