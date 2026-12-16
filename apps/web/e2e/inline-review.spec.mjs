import { test, expect } from "@playwright/test";
test("inline changes stay within selection and respect per-block review", async ({
  page,
}) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  let installed = false;
  await page.route("**/v1/backends", (route) =>
    route.fulfill({
      json: {
        backends: [
          {
            id: "dsh",
            label: "DSH",
            detection: { installed, auth: "ready" },
          },
        ],
      },
    }),
  );
  await inlineResponse(page, "x = 10\n# keep\ny = 20");
  await page.goto("/#model");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const prefix = "# preamble\n".repeat(55),
    selection = "x = 1\n# keep\ny = 2",
    suffix = "\nprint(x+y)";
  await editor.fill(prefix + selection + suffix);
  const preview = async () => {
    await editor.evaluate(
      (el, [a, b]) => {
        el.focus();
        el.setSelectionRange(a, b);
      },
      [prefix.length, prefix.length + selection.length],
    );
    await editor.press("Control+i");
    await expect(editor).toBeVisible();
    await page.getByLabel("Edit instructions").fill("scale");
    if (!installed) {
      await expect(btn("Preview")).toBeDisabled();
      installed = true;
      await btn("Check again").click();
      await expect(page.getByLabel("Edit instructions")).toHaveValue("scale");
    }
    await btn("Preview").click();
    await expect(page.locator(".dr-block")).toHaveCount(2);
  };
  await preview();
  await btn("Next change").click();
  await btn("Accept").first().click();
  await btn("Reject").last().click();
  await expect(btn("Apply all")).toHaveCount(0);
  await btn("Apply to draft").click();
  await expect(editor).toHaveValue(prefix + "x = 10\n# keep\ny = 2" + suffix);
  await expect(page.locator(".fq-agent-changed-line")).toHaveAttribute(
    "data-editor-line",
    "56",
  );
  await expect
    .poll(() => editor.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
  await editor.fill(prefix + selection + suffix);
  await preview();
  await btn("Apply all").click();
  await expect(editor).toHaveValue(prefix + "x = 10\n# keep\ny = 20" + suffix);
  await btn("Changes 1/2 ↓").click();
  await expect(btn("Changes 2/2 ↓")).toBeVisible();
});

async function inlineResponse(page, code) {
  let id;
  await page.route("**/v1/sessions", (r) =>
    r.request().method() === "POST"
      ? r.fulfill({ status: 201, json: { session: { id: "inline-test" } } })
      : r.continue(),
  );
  await page.route("**/v1/sessions/inline-test", (r) =>
    r.fulfill({ status: 204 }),
  );
  await page.route("**/v1/sessions/inline-test/messages", (r) => {
    id = r.request().postDataJSON().clientMessageId;
    return r.fulfill({ status: 202, json: { receipt: { accepted: true } } });
  });
  await page.route("**/v1/sessions/inline-test/events", (r) => {
    const events = [
      { type: "turn.start" },
      { type: "user.message", source: "user", id },
      {
        type: "assistant.message",
        canonical: true,
        blocks: [
          {
            type: "text",
            text:
              "```python\n" +
              (typeof code === "function" ? code() : code) +
              "\n```",
          },
        ],
      },
      { type: "turn.end", reason: { kind: "completed" } },
    ];
    return r.fulfill({
      contentType: "text/event-stream",
      body: events
        .map(
          (e, i) =>
            "event: agent-event\ndata: " +
            JSON.stringify({
              id: i + 1,
              session: "inline-test",
              meta: {},
              event: { turn: 1, ...e },
            }) +
            "\n\n",
        )
        .join(""),
    });
  });
}
for (const monaco of [false, true])
  test(
    "AI Tab suggestion in " + (monaco ? "Monaco" : "basic editor"),
    async ({ page }) => {
      await inlineResponse(page, " 42");
      const btn = (name) => page.getByRole("button", { name, exact: true });
      await page.goto("/#model");
      const editor = page.getByLabel("Quantum model code editor", {
        exact: true,
      });
      await editor.fill("answer ");
      await btn("Editor tools").click();
      await btn("Editor settings").click();
      await page.getByLabel("AI Tab", { exact: true }).selectOption("dsh");
      await btn("Apply").click();
      if (monaco) {
        await btn("Editor tools").click();
        await btn("Use Monaco Editor").click();
        await page.locator(".fq-monaco .view-lines").click();
        await page.keyboard.press("Control+End");
      } else {
        await editor.focus();
        await editor.press("End");
      }
      await page.keyboard.type("=");
      await expect(
        page
          .locator(monaco ? ".fq-monaco .ghost-text-decoration" : ".fq-ghost")
          .first(),
      ).toBeVisible({ timeout: 6000 });
      await page.keyboard.press("Tab");
      if (monaco) {
        await btn("Editor tools").click();
        await btn("Use basic editor").click();
      }
      await expect(editor).toHaveValue("answer = 42");
    },
  );

test("AI Tab accepts one word at a time and keeps the remaining lines", async ({
  page,
}) => {
  await inlineResponse(page, " result + other\nprint(result)");
  await page.addInitScript(() =>
    localStorage.setItem(
      "fq-editor-options-v1",
      JSON.stringify({ aiBackend: "dsh" }),
    ),
  );
  await page.goto("/#model");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("answer =");
  await expect(page.locator(".fq-ghost-lines")).toHaveText("print(result)");
  await editor.press("Control+ArrowRight");
  await expect(editor).toHaveValue("answer = result");
  await expect(page.locator(".fq-ghost")).toContainText("+ other");
  await editor.press("Tab");
  await expect(editor).toHaveValue("answer = result + other\nprint(result)");
  await editor.fill("new =");
  await expect(page.locator(".fq-ghost")).toBeVisible();
  await editor.press("Escape");
  await expect(page.locator(".fq-ghost")).toHaveCount(0);
  await expect(editor).toHaveValue("new =");
});
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  realpath,
} from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
test("Auto repair retries isolated Python and only applies after review", async ({
  page,
}) => {
  const isolated = process.env.FQ_TEST_ISOLATED === "1";
  const root = await realpath(await mkdtemp(join(tmpdir(), "fq-check-")));
  let attempts = 0;
  await inlineResponse(page, () =>
    ++attempts === 1 ? "print(missing)" : "print(42)",
  );
  const child = spawn(
    "python3",
    [
      "-B",
      fileURLToPath(
        new URL(
          "../../../packages/quantum-workspace/serve.py",
          import.meta.url,
        ),
      ),
    ],
    {
      env: {
        ...process.env,
        FQ_PORT: "0",
        FQ_AGENT_CWD: root,
        FQ_STUDY_NODE: process.execPath,
        FQ_DATABASE_PATH: join(root, "state", "jobs.db"),
        FQ_COMPUTE_TRANSPORT: "local",

        FQ_MACOS_PYTHON_ISOLATION: isolated ? "1" : "0",
      },
    },
  );
  child.stderr.resume();
  try {
    const base = (await once(child.stdout, "data"))[0]
      .toString()
      .trim()
      .split(" ")
      .at(-1);

    await page.route("**/api/python/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      await route.fulfill({
        response: await page.request.fetch(base + path, {
          method: route.request().method(),
          data: route.request().postDataJSON() ?? undefined,
        }),
      });
    });
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await page.goto("/#model");
    const editor = page.getByLabel("Quantum model code editor", {
      exact: true,
    });
    await editor.fill("print(1/0)");
    await btn("Run Python").click();
    await btn("Auto repair").click();
    await expect(page.getByLabel("Edit instructions")).toHaveValue(
      /ZeroDivisionError/,
    );
    await btn("Repair and run").click();
    if (!isolated) {
      await expect(page.locator(".fq-inline-edit")).toContainText(
        "Automatic repair requires the isolated local macOS runner.",
      );
      expect(attempts).toBe(1);
      await expect(editor).toHaveValue("print(1/0)");
      await expect(btn("Apply all")).toHaveCount(0);
      return;
    }
    await expect(page.locator(".fq-inline-edit")).toContainText(
      "Full fix passed",
      { timeout: 10000 },
    );
    expect(attempts).toBe(2);
    await expect(editor).toHaveValue("print(1/0)");
    await btn("Apply all").click();
    await expect(editor).toHaveValue("print(42)");
  } finally {
    child.kill("SIGTERM");
    await rm(root, { recursive: true, force: true });
  }
});

test("synthesis optimizer validates an Agent patch before copying it", async ({
  page,
}, info) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.route("**/v1/backends", (r) =>
    r.fulfill({
      json: {
        backends: [
          {
            id: "dsh",
            label: "DSH",
            detection: { installed: true, auth: "ready" },
          },
        ],
      },
    }),
  );
  const signature = "def main(x: int, y: int) -> int:\n    return ";
  let count = 0;
  await inlineResponse(
    page,
    () => signature + (++count === 1 ? "x + y" : "x * x + y"),
  );
  await page.goto("/#synthesis");
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  await btn("Optimize").click();
  if (await btn("Build baseline").isVisible())
    await btn("Build baseline").click();
  await btn("Advanced +").click();
  await expect(btn("Suggest & verify")).toBeEnabled({ timeout: 40000 });
  await btn("Edit candidate").click();
  await page.getByLabel("Candidate source").fill(signature + "x + 1");
  await expect(page.getByLabel("Candidate source")).toBeVisible();
  await btn("Verify candidate").click();
  await expect(page.locator(".fq-opt")).toContainText("Mismatch at");
  await expect(btn("Accept as copy")).toHaveCount(0);
  await btn("Reject").click();
  await page.getByLabel("Max rounds").selectOption("2");
  const held = "**/v1/sessions/inline-test/messages";
  let release;
  const paused = new Promise((resolve) => {
    release = resolve;
  });
  const hold = async (r) => {
    await paused;
    await r.abort().catch(() => {});
  };
  await page.route(held, hold);
  const message = page.waitForRequest(held);
  await btn("Suggest & verify").click();
  await message;
  await btn("Stop").click();
  release();
  await page.unroute(held, hold);
  await expect(btn("Stop")).toHaveCount(0);
  await expect(btn("Accept as copy")).toHaveCount(0);
  let feedback = "";
  page.on("request", (r) => {
    if (r.url().endsWith("/inline-test/messages"))
      feedback = r.postDataJSON().text;
  });
  await btn("Suggest & verify").click();
  await expect(btn("Accept as copy")).toBeEnabled({ timeout: 40000 });
  await expect(page.locator(".fq-opt")).toContainText(
    "UInt input pairs checked · 8",
  );
  expect(feedback).toContain("x + y");
  expect(feedback).toMatch(/gates.{1,5}12/);
  await expect(page.locator(".fq-rounds button")).toHaveCount(2);
  await expect(page.locator(".fq-rounds button").first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".fq-opt-summary")).toContainText("18 → 12");
  await expect(page.locator(".fq-opt")).toContainText(
    "Uniform input verified for both circuits",
  );
  await page.screenshot({ path: info.outputPath("optimize.png") });
  await page.locator(".fq-rounds button").last().click();
  await expect(page.locator(".fq-opt-summary")).toContainText(
    "Resource usage unchanged",
  );
  await page.locator(".fq-rounds button").first().click();
  await btn("Accept as copy").click();
  await expect(page.locator(".fq-synth-name")).toContainText("optimized");
  await expect(page.locator(".fq-studio-code .view-lines")).toContainText(
    "x + y",
  );
});

test("synthesis optimizer searches compiler settings and keeps the chosen recipe", async ({
  page,
}, info) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.goto("/#synthesis");
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  await btn("Optimize").click();
  if (await btn("Build baseline").isVisible())
    await btn("Build baseline").click();
  await btn("Advanced +").click();
  await page
    .getByLabel("Compiler search")
    .selectOption("all", { timeout: 35000 });
  await btn("Edit candidate").click();
  await page
    .getByLabel("Candidate source")
    .fill("def main(x: int, y: int) -> int:\n    return x + y");
  await btn("Verify candidate").click();
  await expect(btn("Accept as copy")).toBeEnabled({ timeout: 100000 });
  const rows = page.locator(".fq-rounds button");
  const excluded = await page.locator(".fq-opt details p").allTextContents();
  expect(await rows.count(), excluded.join(" · ")).toBe(8);
  await page.getByLabel("Minimize").selectOption("pairs");
  await page.getByLabel("Vertical axis").selectOption("pairs");
  await btn("Frontier only").click();
  await btn("Frontier only").click();
  await page
    .locator(".fq-opt")
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: info.outputPath("joint.png") });
  await rows.nth(1).click();
  await expect(page.locator(".fq-opt-summary")).toContainText("Depth");
  await btn("Accept as copy").click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("fq-synth-programs-v1"))[0]?.settings
            .objective,
      ),
    )
    .toBe("depth");
});

test("synthesis optimizer quick search survives reload and restores both versions", async ({
  page,
}, info) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.route("**/v1/backends", (r) =>
    r.fulfill({
      json: {
        backends: [
          {
            id: "dsh",
            label: "DSH",
            detection: { installed: true, auth: "ready" },
          },
        ],
      },
    }),
  );
  let calls = 0;
  await inlineResponse(page, () => {
    calls++;
    return "def main(x: int, y: int) -> int:\n    return x + y";
  });
  await page.goto("/#synthesis");
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  await btn("Optimize").click();
  await btn("Quick Optimize").click();
  await expect(btn("Accept as copy")).toBeEnabled({ timeout: 50000 });
  expect(calls).toBe(1);
  await expect(page.locator(".fq-rounds button")).toHaveCount(2);
  await page.reload();
  await btn("Optimize").click();
  await page
    .locator(".fq-opt")
    .getByRole("button", { name: "History", exact: true })
    .click();
  await expect(page.locator(".fq-opt-archive .fq-rounds button")).toHaveCount(
    2,
  );
  await page.locator(".fq-opt-archive .fq-rounds button").last().click();
  await page.screenshot({ path: info.outputPath("history.png") });
  await btn("Restore selected").click();
  await expect(page.locator(".fq-synth-name")).toContainText("restored #2");
  await expect(page.locator(".fq-studio-code .view-lines")).toContainText(
    "x + y",
  );
  await page.reload();
  await expect(page.locator(".fq-synth-name")).toContainText("restored #2");
  await btn("Optimize").click();
  await expect(page.locator(".fq-opt-summary")).toContainText("12");
  await page
    .locator(".fq-opt")
    .getByRole("button", { name: "History", exact: true })
    .click();
  await btn("Restore baseline").click();
  await expect(page.locator(".fq-synth-name")).toContainText("restored base");
  await expect(page.locator(".fq-studio-code .view-lines")).toContainText(
    "square",
  );
  const drafts = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("fq-synth-programs-v1")),
  );
  expect(
    drafts.some(
      (d) => d.name.includes("restored #2") && d.settings.objective === "depth",
    ),
  ).toBe(true);
  expect(calls).toBe(1);
});

test("synthesis optimizer stops on a plateau and changes its strategy", async ({
  page,
}) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.route("**/v1/backends", (r) =>
    r.fulfill({
      json: {
        backends: [
          {
            id: "dsh",
            label: "DSH",
            detection: { installed: true, auth: "ready" },
          },
        ],
      },
    }),
  );
  const turns = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/inline-test/messages"))
      turns.push(req.postDataJSON().text);
  });
  const expressions = ["x * x + y", "(x * x) + y"];
  await inlineResponse(
    page,
    () => "def main(x: int, y: int) -> int:\n    return " + expressions.shift(),
  );
  await page.goto("/#synthesis");
  await btn("Programs").click();
  await page
    .locator(".fq-synth-config")
    .getByRole("button", { name: /Polynomial/ })
    .click();
  await btn("Optimize").click();
  if (await btn("Build baseline").isVisible())
    await btn("Build baseline").click();
  await btn("Advanced +").click();
  await page.getByLabel("Max rounds").selectOption("5");
  await btn("Suggest & verify").click();
  await expect(page.locator(".fq-opt")).toContainText(
    "No gain for two rounds",
    { timeout: 55000 },
  );
  expect(turns).toHaveLength(2);
  expect(turns[1]).toContain("Change the algebraic decomposition");
  await page
    .locator(".fq-opt")
    .getByRole("button", { name: "History", exact: true })
    .click();
  await expect(page.locator(".fq-opt-archive nav")).toContainText(
    "No gain for two rounds",
  );
  await expect(page.locator(".fq-opt-archive .fq-rounds button")).toHaveCount(
    2,
  );
});
