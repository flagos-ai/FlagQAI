import { test, expect } from "@playwright/test";
for (const backend of ["dsh", "codex"])
  test(
    "Remote Agent reviews and checks via " + backend,
    async ({ page }, testInfo) => {
      const original = "print('old')\n",
        next = "print('new')\n";
      let source = original,
        revision = 1,
        runs = 0,
        writes = 0;
      const submitted = [];
      let readOnly = false;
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
      await page.route("**/api/remote-files", async (route) => {
        const req = route.request().postDataJSON();
        if (req.action === "open")
          return route.fulfill({
            json: {
              session: "bound",
              root: "/work/bell",
              name: "Cluster",
              entries: [{ name: "app.py", directory: false }],
            },
          });
        expect(req.session).toBe("bound");
        expect(req.path).toBe("app.py");
        if (req.action === "read")
          return route.fulfill({ json: { source, version: String(revision) } });
        expect(req.version).toBe(String(revision));
        if (req.action === "save") {
          writes++;
          source = req.source;
          return route.fulfill({ json: { version: String(++revision) } });
        }
        expect(req.action).toBe("run");
        expect(req.argv).toEqual(["python3", "app.py"]);
        runs++;
        return route.fulfill({
          json: { exit: 0, output: "new\n", stopped: null },
        });
      });
      await page.goto("/#model");
      await page.getByRole("button", { name: "Open remote folder" }).click();
      const editor = page.locator(".fq-workspace:has(.ssh-active), dialog.fq-remote[open]");
      await editor.getByRole("button", { name: "Open folder" }).click();
      await editor.getByRole("button", { name: "app.py" }).click();
      await editor.getByRole("button", { name: "Ask Agent" }).click();
      await page.getByRole("button", { name: "File review", exact: true }).click();
      await expect(page.locator(".fq-agent-right .fq-remote-agent")).toBeVisible();
      const dialog = page.getByRole("region", { name: "Remote Agent" });
      const b = (name) => dialog.getByRole("button", { name, exact: true });
      await page.route("**/v1/sessions", (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const req = route.request().postDataJSON();
        expect(req.backendId).toBe(backend);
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
        const first = [
          { type: "turn.start", turn: 1 },
          {
            type: "user.message",
            source: "user",
            id: submitted.at(-1).clientMessageId,
          },
        ];
        const content =
          submitted.length === 1
            ? {
                summary: "Update the message and verify the script.",
                replacement: next,
                argv: ["python3", "app.py"],
              }
            : { summary: "The check passed." };
        const events = [
          ...(backend === "dsh" ? first.reverse() : first),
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
                  id: i + 1,
                  session: "review",
                  meta: {},
                  event,
                }) +
                "\n\n",
            )
            .join(""),
        });
      });
      if (backend === "codex") await b("Codex").click();
      await dialog.getByLabel("Remote task").fill("Update message then verify");
      await b("Send for review").click();
      const apply = b("Apply & save remotely"),
        run = b("Approve & run on Cluster");
      await expect(apply).toBeVisible({ timeout: 5000 });
      expect(submitted[0].text).toContain("print('old')");
      expect(writes).toBe(0);
      expect(runs).toBe(0);
      await expect(run).toBeDisabled();
      await dialog.screenshot({
        path: testInfo.outputPath("remote-review.png"),
      });
      await apply.click();
      await expect(run).toBeEnabled();
      expect(source).toBe(next);
      expect(runs).toBe(0);
      await run.click();
      await expect(dialog.locator("pre")).toContainText("new");
      expect(runs).toBe(1);
      expect(submitted.length).toBe(1);
      await b("Send output & files for analysis").click();
      await expect(dialog.getByText("The check passed.")).toBeVisible({
        timeout: 5000,
      });
      expect(submitted[1].text).toContain('"exit":0');
      await b("Undo last write").click();
      await expect.poll(() => source).toBe(original);
      submitted.length = 0;
      await b("Send for review").click();
      await expect(apply).toBeVisible();
      source = "# external update";
      revision++;
      await editor.getByRole("button", {name:"Reload", exact:true}).click();
      await expect(apply).toHaveCount(0);
      expect(writes).toBe(2);
    },
  );
