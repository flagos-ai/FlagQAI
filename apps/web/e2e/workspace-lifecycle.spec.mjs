import { test, expect } from "@playwright/test";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
} from "node:fs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
async function panel(page) {
  await page.goto("/#model");
  const agent = button(page, "FlagQAI Agent");
  if ((await agent.getAttribute("aria-expanded")) !== "true")
    await agent.click();
}

test("wake resumes at the last event and closing a window keeps the turn running", async ({
  page,
  context,
}) => {
  const streams = [],
    writes = [];
  context.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/sessions\/[^/]+\/events$/.test(path)) streams.push(request);
    if (request.method() === "POST" && /\/(messages|cancel)$/.test(path))
      writes.push(path);
  });
  await panel(page);
  await button(page, "Connect Agent").click();
  await expect(
    page.getByRole("status", { name: "Connected", exact: true }),
  ).toBeVisible();
  await page.locator("#fq-agent-request").fill("Keep this draft");
  const before = streams.length;
  await page.evaluate(() => {
    document.dispatchEvent(new Event("resume"));
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
  });
  await expect.poll(() => streams.length).toBe(before + 1);
  expect(streams.at(-1).url()).toBe(streams[0].url());
  expect(Number(streams.at(-1).headers()["last-event-id"])).toBeGreaterThan(0);
  await expect(page.locator("#fq-agent-request")).toHaveValue(
    "Keep this draft",
  );
  // The old reader can remain connected when connectivity returns.
  await expect(page.getByRole("status", { name: "Connected", exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect.poll(() => streams.length).toBe(before + 2);
  await expect(page.getByRole("status", { name: "Connected", exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => streams.length, {timeout:4000}).toBe(before + 3);
  expect(streams.at(-1).url()).toBe(streams[0].url());
  expect(Number(streams.at(-1).headers()["last-event-id"])).toBeGreaterThan(0);
  await expect(page.locator("#fq-agent-request")).toHaveValue("Keep this draft");
  expect(writes).toEqual([]);
  await page.locator("#fq-agent-request").fill("Usage fixture");
  await button(page, "Send message").click();
  await expect(button(page, "Conversation options")).toHaveText("Compacting");
  await page.close();
  const reopened = await context.newPage();
  await panel(reopened);
  await expect(button(reopened, "Conversation options")).toHaveText("9%");
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatch(/\/messages$/);
});

test("frozen document survives renderer loss without modifying the project", async ({
  page,
  context,
}) => {
  const root = (await (await page.request.get("/api/projects")).json())
    .workspace_root;
  expect(dirname(realpathSync(root))).toBe(realpathSync(tmpdir()));
  expect(basename(root)).toMatch(/^flagqai-ui-test-/);
  const dir = mkdtempSync(join(root, "sleep-"));
  const path = join(dir, "draft.ts");
  writeFileSync(path, "const original = 1;");
  const project = await (
    await page.request.post("/api/projects", {
      data: { path: basename(dir) },
    })
  ).json();
  await page.addInitScript((project) => {
    localStorage.setItem(
      "fq-react-workspace-v1",
      JSON.stringify({
        name: "scratch",
        language: "python",
        source: "",
        project,
      }),
    );
  }, project);
  await page.goto("/#model");
  await button(page, "Open draft.ts").click();
  const lines = page.locator(".fq-document-editor .view-lines");
  await expect(lines).toContainText("original");
  await lines.locator(".view-line").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("const unsaved = 2;");
  await expect(lines).toContainText("unsaved");
  const source = await page.evaluate((id) => {
    document.dispatchEvent(new Event("freeze"));
    return JSON.parse(localStorage.getItem("fq-text-" + id)).tabs[0].source;
  }, project.id);
  expect(source).toBe("const unsaved = 2;");
  const cdp = await context.newCDPSession(page);
  const crashed = page.waitForEvent("crash");
  void cdp.send("Page.crash").catch(() => {});
  await crashed;
  const reopened = await context.newPage();
  await reopened.goto("/#model");
  await expect(
    reopened.locator(".fq-document-editor .view-lines"),
  ).toContainText("unsaved");
  expect(readFileSync(path, "utf8")).toBe("const original = 1;");
  const closeAllowed = () =>
    reopened.evaluate(() =>
      window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  expect(await closeAllowed()).toBe(true);
  await reopened.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("fq-text-"))
        throw new DOMException("Full", "QuotaExceededError");
      return set.call(this, key, value);
    };
  });
  await reopened.locator(".fq-document-editor .view-line").first().click();
  await reopened.keyboard.press("ControlOrMeta+a");
  await reopened.keyboard.insertText("const unprotected = 3;");
  await expect(
    reopened.locator(".fq-document-editor .view-lines"),
  ).toContainText("unprotected");
  expect(await closeAllowed()).toBe(false);
  expect(readFileSync(path, "utf8")).toBe("const original = 1;");
});

test("a stream without a session snapshot reconnects without resending", async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.fetch;
    window.attempts = 0;
    window.submissions = 0;
    window.fetch = (resource, init) => {
      const url = resource instanceof Request ? resource.url : String(resource);
      if (url.endsWith("/messages")) window.submissions++;
      if (url.endsWith("/events") && ++window.attempts === 1) {
        return Promise.resolve(new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(": heartbeat\n\n"));
          },
        }), { headers: { "Content-Type": "text/event-stream" } }));
      }
      return original(resource, init);
    };
  });
  await panel(page);
  await button(page, "Connect Agent").click();
  await expect.poll(() => page.evaluate(() => window.attempts)).toBe(1);
  const connected = page.getByRole("status", { name: "Connected", exact: true });
  await expect(connected).toBeHidden();
  await expect(connected).toBeVisible({ timeout: 18000 });
  expect(await page.evaluate(() => [window.attempts, window.submissions])).toEqual([2, 0]);
});
