import { test, expect } from "@playwright/test";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  writeFileSync,
  readFileSync,
} from "node:fs";

test("Search across collapsed folders, preview by scope, protect drafts and undo", async ({
  page,
}) => {
  const root = (await (await page.request.get("/api/projects")).json())
    .workspace_root;
  expect(dirname(realpathSync(root))).toBe(realpathSync(tmpdir()));
  expect(basename(root)).toMatch(/^flagqai-ui-test-/);
  const dir = mkdtempSync(join(root, "search-"));
  mkdirSync(join(dir, "src"));
  for (let i = 0; i < 180; i++) writeFileSync(join(dir, i + ".py"), "x=1");
  const path = join(dir, "src/one.py");
  writeFileSync(path, "# line\nfoo12 = foo13\n");
  writeFileSync(join(dir, "src/two.py"), "foo14 = 2\n");
  writeFileSync(join(dir, "src/skip.py"), "foo15 = 3\n");
  const project = await (
    await page.request.post("/api/projects", { data: { path: basename(dir) } })
  ).json();
  expect(project.truncated).toBe(true);
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        "fq-react-workspace-v1",
        JSON.stringify({
          name: "scratch",
          language: "python",
          source: "",
          project,
        }),
      ),
    project,
  );
  await page.goto("/#model");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const b = (name) => page.getByRole("button", { name, exact: true });
  await editor.press("Control+Shift+f");
  const pane = page.locator(".fq-sidebar .fq-search-pane");
  await expect(pane).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const query = page.getByLabel("Search workspace", { exact: true });
  await b("File filters").click();
  await page.getByLabel("Files to include").fill("**/*.py");
  await page.getByLabel("Files to exclude").fill("**/skip.py");
  await b("Regular expression").click();
  await query.fill("foo(");
  await expect(pane.getByRole("alert")).toBeVisible();
  await query.fill("foo(\\d+)");
  await expect(pane.getByRole("status")).toContainText("3 matches");
  await pane.locator(".fq-search-hit").first().click();
  await expect(editor).toHaveValue("# line\nfoo12 = foo13\n");
  await expect
    .poll(() =>
      editor.evaluate((el) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
    )
    .toBe("foo12");
  await editor.fill("# unsaved\nfoo12 = foo13\n");
  await expect(pane.getByRole("status")).toContainText("3 matches");
  await b("Replace").click();
  await page.getByLabel("Replace with").fill("bar$1");
  await b("Replace src/one.py:2:1").click();
  await expect(pane.locator(".fq-code-diff")).toContainText("bar12 = foo13");
  await b("Back").click();
  await b("Replace in src/one.py").click();
  await expect(pane.locator(".fq-code-diff")).toContainText("bar12 = bar13");
  await b("Back").click();
  await b("Preview replacements").click();
  await expect(pane.locator(".fq-code-diff")).toHaveCount(2);
  await b("Apply to 2 drafts").click();
  await expect(editor).toHaveValue("# unsaved\nbar12 = bar13\n");
  await b("Undo replacement").click();
  await expect(editor).toHaveValue("# unsaved\nfoo12 = foo13\n");
  expect(readFileSync(path, "utf8")).toBe("# line\nfoo12 = foo13\n");
  await query.fill("x=1");
  await b("Cancel").click();
  await expect(pane.getByRole("status")).toContainText("Cancelled");
  await query.fill("foo15");
  await page.getByLabel("Files to exclude").fill("");
  await b("Preview replacements").click();
  writeFileSync(join(dir, "src/skip.py"), "new=3");
  await b("Apply to 1 drafts").click();
  await expect(pane.getByRole("alert")).toContainText("Files changed");
});

test("a compact search result returns to the editor", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 720 });
  await page.goto("/#model");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("value = 3");
  await editor.press("Control+Shift+f");
  await page.getByLabel("Search workspace", { exact: true }).fill("value");
  await page.locator(".fq-search-hit").first().click();
  await expect(editor).toBeVisible();
  await expect
    .poll(() =>
      editor.evaluate((el) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
    )
    .toBe("value");
});
