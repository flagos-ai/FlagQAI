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

test("text file lifecycle and mixed regex replacement with undo", async ({
  page,
}) => {
  const root = (await (await page.request.get("/api/projects")).json())
    .workspace_root;
  expect(dirname(realpathSync(root))).toBe(realpathSync(tmpdir()));
  expect(basename(root)).toMatch(/^flagqai-ui-test-/);
  const dir = mkdtempSync(join(root, "search-"));
  const file = join(dir, "view.ts");
  writeFileSync(file, "const item12 = 1;");
  writeFileSync(join(dir, "main.py"), "item23 = 1");
  const project = await (
    await page.request.post("/api/projects", { data: { path: basename(dir) } })
  ).json();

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

  const pane = page.locator(".fq-document-editor");
  await b("New file").click();
  await page.getByLabel("New project file", { exact: true }).fill("notes.md");
  await b("Create project file").click();
  await expect(pane.locator(".fq-document-bar")).toContainText("notes.md");
  await b("Open notes.md").press("ControlOrMeta+z");
  await expect(b("Open notes.md")).toHaveCount(0);
  await b("Deleted files").click();
  await b("Restore").click();
  await b("Open notes.md").click();
  await expect(pane.locator(".fq-document-bar")).toContainText("notes.md");
  await expect(b("File actions for notes.md")).toBeEnabled();
  await b("Open notes.md").press("F2");
  await page.getByLabel("Rename file").fill("guide.md");
  await page.getByLabel("Rename file").press("Enter");
  await expect(pane.locator(".fq-document-bar")).toContainText("guide.md");
  await b("Open guide.md").press("ControlOrMeta+z");
  await expect(b("Open notes.md")).toBeVisible();
  await b("Open notes.md").press("Delete");
  await b("Move to trash").click();
  await expect(b("Open notes.md")).toHaveCount(0);
  await b("Deleted files").click();
  await b("Restore").click();
  await expect(b("Open notes.md")).toBeVisible();
  await b("Open view.ts").press("ControlOrMeta+c");
  await b("Open view.ts").press("ControlOrMeta+v");
  await expect(b("Open view_copy.ts")).toBeVisible();
  await b("Open view_copy.ts").press("ControlOrMeta+z");
  await expect(b("Open view_copy.ts")).toHaveCount(0);
  await b("Open main.py").click();
  await expect(editor).toHaveValue("item23 = 1");
  await b("Open view.ts").click();
  await expect(pane.locator(".view-lines")).toContainText("item12");
  await pane.locator(".view-line").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("const item12 = 42;");
  await page.keyboard.press("ControlOrMeta+Shift+f");
  await b("Regular expression").click();
  await page.getByLabel("Search workspace", { exact: true }).fill("item(\\d+)");
  const search = page.locator(".fq-search-pane");
  await expect(search.getByRole("status")).toContainText("2 matches");
  await b("Replace").click();
  await page.getByLabel("Replace with").fill("new$1");
  await b("Preview replacements").click();
  await b("Apply to 2 drafts").click();
  await expect(pane.locator(".view-lines")).toContainText("new12");
  await b("Undo replacement").click();
  await expect(pane.locator(".view-lines")).toContainText("item12");
  await search.locator('[title="main.py:1"]').click();
  await expect(editor).toHaveValue("item23 = 1");
  await search.locator('[title="view.ts:1"]').click();
  await expect(pane.locator(".view-lines")).toContainText("item12");
  await expect(pane.locator(".view-lines")).toContainText("42");
  expect(readFileSync(file, "utf8")).toBe("const item12 = 1;");
  await b("Preview replacements").click();
  await expect(b("Apply to 2 drafts")).toBeEnabled();
  writeFileSync(file, "// external edit");
  await b("Apply to 2 drafts").click();
  await expect(search.getByRole("alert")).toContainText("Files changed");
  await expect(pane.locator(".view-lines")).toContainText("item12");
  expect(readFileSync(file, "utf8")).toBe("// external edit");
  expect(readFileSync(join(dir, "main.py"), "utf8")).toBe("item23 = 1");
});
