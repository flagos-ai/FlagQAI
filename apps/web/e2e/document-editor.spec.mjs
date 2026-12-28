import { test, expect } from "@playwright/test";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
test("project documents use Monaco without quantum actions and retain conflicting drafts", async ({
  page,
}) => {
  const root = (await (await page.request.get("/api/projects")).json())
    .workspace_root;
  expect(dirname(realpathSync(root))).toBe(realpathSync(tmpdir()));
  expect(basename(root)).toMatch(/^flagqai-ui-test-/);
  const dir = mkdtempSync(join(root, "docs-"));
  const path = join(dir, "view.tsx");
  writeFileSync(path, 'const original = "hello";\n');
  writeFileSync(join(dir, "app.css"), "body { color: red; }\n");
  writeFileSync(join(dir, "main.py"), "print(1)");
  const project = await (
    await page.request.post("/api/projects", { data: { path: basename(dir) } })
  ).json();
  expect(project.files.map((f) => f.path)).toEqual(["main.py"]);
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
  const b = (name) => page.getByRole("button", { name, exact: true });
  const pane = page.locator(".fq-document-editor");
  const lines = pane.locator(".view-lines");
  await b("Open view.tsx").click();
  await expect(lines).toContainText("original");
  await expect(pane.getByText("TypeScript JSX", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      lines
        .locator(".view-line span[class^=mtk]")
        .evaluateAll(
          (nodes) =>
            new Set(nodes.map((el) => getComputedStyle(el).color)).size,
        ),
    )
    .toBeGreaterThan(1);
  await expect(b("Compile")).not.toBeVisible();
  const edit = async (value) => {
    await lines.locator(".view-line").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(value);
  };
  await edit("draft");
  await expect(lines).toContainText("draft");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(lines).toContainText("original");
  await edit("const saved = 3;");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFileSync(path, "utf8")).toBe("const saved = 3;");
  await edit("const protectedDraft = 4;");
  await page.keyboard.press("ControlOrMeta+p");
  await page.getByRole("combobox", { name: "Find file" }).fill("app.css");
  await page.keyboard.press("Enter");
  await expect(lines).toContainText("color");
  await b("Open main.py").click();
  await expect(
    page.getByLabel("Quantum model code editor", { exact: true }),
  ).toHaveValue("print(1)");
  await b("Switch to view.tsx").click();
  await expect(lines).toContainText("protectedDraft");
  await b("Close view.tsx").click();
  await expect(lines).toContainText("color");
  await b("Open view.tsx").click();
  await expect(lines).toContainText("protectedDraft");
  await page.reload();
  await expect(lines).toContainText("protectedDraft");
  writeFileSync(path, "const external = 5;");
  await expect(b("Keep draft")).toBeVisible();
  await expect(
    pane.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await b("Keep draft").click();
  await expect(lines).toContainText("protectedDraft");
  expect(readFileSync(path, "utf8")).toBe("const external = 5;");
  writeFileSync(path, "const newer = 6;");
  await b("Use disk version").click();
  await expect(lines).toContainText("newer");
  writeFileSync(path, "const clean = 7;");
  await expect(lines).toContainText("clean");
});

test("syntax highlighting works across document languages in a truncated tree", async ({
  page,
}) => {
  const root = (await (await page.request.get("/api/projects")).json())
    .workspace_root;
  expect(dirname(realpathSync(root))).toBe(realpathSync(tmpdir()));
  expect(basename(root)).toMatch(/^flagqai-ui-test-/);
  const dir = mkdtempSync(join(root, "languages-"));
  for (let i = 0; i < 135; i++)
    writeFileSync(join(dir, "z" + i + ".py"), "x=1");
  const samples = {
    "a.py": "def sample(): return 1\n" + "# 量子\n".repeat(4500),
    "b.qasm": "OPENQASM 2.0; // sample\n" + "// data\n".repeat(5000),
    "a.ts": "export const sample: string = 'text';",
    "b.jsx": "export const sample = <div>Hello</div>;",
    "c.css": ".sample { color: red; }",
    "d.html": "<div class='sample'>Hello</div>",
    "e.md": "# Heading\n\nsample **test**",
    "f.rs": 'pub fn sample() { println!("hello"); }',
    "g.go": 'func sample() string { return "hello" }',
    "h.c": "int sample(void) { return 0; }",
    "i.cpp": "class sample { public: int value = 2; };",
  };
  for (const [path, source] of Object.entries(samples))
    writeFileSync(join(dir, path), source);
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
  for (const path of Object.keys(samples)) {
    await page
      .getByRole("button", { name: "Open " + path, exact: true })
      .click();
    const pane = page.locator(".fq-document-editor");
    await expect(pane.locator(".fq-document-bar")).toContainText(path);
    await expect(pane.locator(".view-lines")).toContainText("sample");
    await expect
      .poll(
        () =>
          pane
            .locator(".view-line span[class^=mtk]")
            .evaluateAll(
              (nodes) =>
                new Set(nodes.map((el) => getComputedStyle(el).color)).size,
            ),
        { message: path, timeout: 3000 },
      )
      .toBeGreaterThan(1);
    if (/\.(py|qasm)$/.test(path)) {
      const comment = path.endsWith(".py") ? "# saved\n" : "// saved\n";
      await pane.locator(".view-line").first().click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.insertText(comment);
      await pane.getByRole("button", { name: "Save", exact: true }).click();
      await expect
        .poll(
          () =>
            readFileSync(join(dir, path), "utf8") === comment + samples[path],
        )
        .toBe(true);
    }
  }
});

test("large documents save beyond the old request limit, restore drafts and reject stale disk revisions", async ({
  page,
}) => {
  const root = (await (await page.request.get("/api/projects")).json())
    .workspace_root;
  expect(dirname(realpathSync(root))).toBe(realpathSync(tmpdir()));
  expect(basename(root)).toMatch(/^flagqai-ui-test-/);
  const dir = mkdtempSync(join(root, "large-docs-"));
  const file = join(dir, "screen.tsx");
  const original =
    'export const title = "标题";\n' +
    "// long line with non-ASCII content 量子计算\n".repeat(11000);
  writeFileSync(file, original);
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
  const b = (name) => page.getByRole("button", { name, exact: true });
  const pane = page.locator(".fq-document-editor");
  const lines = pane.locator(".view-lines");
  await page.goto("/#model");
  await b("Open screen.tsx").click();
  await expect(lines).toContainText("title");
  const prepend = async (text) => {
    await lines.locator(".view-line").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.insertText(text);
  };
  await prepend("// saved\n");
  await pane.getByRole("button", { name: "Save", exact: true }).click();
  const saved = "// saved\n" + original;
  await expect.poll(() => readFileSync(file, "utf8") === saved).toBe(true);
  await page.reload();
  await expect(lines).toContainText("saved");
  await prepend("// pending\n");
  await expect(lines).toContainText("pending");
  await page.reload();
  await expect(lines).toContainText("pending");
  writeFileSync(file, "// external\n" + saved);
  await expect(b("Keep draft")).toBeVisible();
  await expect(
    pane.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await b("Keep draft").click();
  await pane.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(() => readFileSync(file, "utf8") === "// pending\n" + saved)
    .toBe(true);
});

test("saving across the quantum size limit preserves the file in both directions", async ({
  page,
}) => {
  const root = (await (await page.request.get("/api/projects")).json())
    .workspace_root;
  expect(dirname(realpathSync(root))).toBe(realpathSync(tmpdir()));
  expect(basename(root)).toMatch(/^flagqai-ui-test-/);
  const dir = mkdtempSync(join(root, "docs-"));
  const path = join(dir, "grow.py");
  writeFileSync(path, "print(1)");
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
  const b = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const pane = page.locator(".fq-document-editor");
  await b("Open grow.py").click();
  await expect(editor).toHaveValue("print(1)");
  const source = "# " + "量".repeat(11000);
  await editor.fill(source);
  await b("Save").click();
  await expect.poll(() => readFileSync(path, "utf8") === source).toBe(true);
  await expect(pane.locator(".fq-document-bar")).toContainText("grow.py");
  await pane.locator(".view-line").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("print(2)");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFileSync(path, "utf8").length).toBe(8);
  await b("Close grow.py").click();
  await b("Open grow.py").click();
  await expect(editor).toHaveValue("print(2)");
});

test("mixed tabs save, split and recover after a fresh page", async ({
  page,
  context,
}) => {
  const root = (await (await page.request.get("/api/projects")).json())
    .workspace_root;
  expect(dirname(realpathSync(root))).toBe(realpathSync(tmpdir()));
  expect(basename(root)).toMatch(/^flagqai-ui-test-/);
  const dir = mkdtempSync(join(root, "docs-"));
  const path = join(dir, "view.tsx");
  writeFileSync(path, 'const original = "hello";\n');
  writeFileSync(join(dir, "app.css"), "body { color: red; }\n");
  writeFileSync(join(dir, "main.py"), "print(1)");
  const project = await (
    await page.request.post("/api/projects", { data: { path: basename(dir) } })
  ).json();
  expect(project.files.map((f) => f.path)).toEqual(["main.py"]);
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
  const b = (name) => page.getByRole("button", { name, exact: true });
  const pane = page.locator(".fq-document-editor");
  const lines = pane.locator(".view-lines");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await b("Open main.py").click();
  await expect(editor).toHaveValue("print(1)");
  await editor.fill("print(2)");
  await b("Open view.tsx").click();
  await lines.locator(".view-line").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("const mixed = 123;");
  await pane.getByRole("button", { name: "Save all" }).click();
  await expect
    .poll(() => readFileSync(path, "utf8"))
    .toBe("const mixed = 123;");
  await expect
    .poll(() => readFileSync(join(dir, "main.py"), "utf8"))
    .toBe("print(2)");
  await b("Switch to view.tsx").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move left" }).click();
  await expect(page.locator(".fq-project-tabs>div").first()).toContainText(
    "view.tsx",
  );
  await b("Switch to main.py").click();
  await b("Switch to view.tsx").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Split right" }).click();
  await expect(editor).toBeVisible();
  await expect(lines).toContainText("mixed");
  const resize = page.getByRole("separator", { name: "Resize split editors" });
  await resize.press("Shift+ArrowRight");
  const width = (await pane.boundingBox()).width;
  await lines.locator(".view-line").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("const unsaved = 9;");
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(500);
  await page.close();
  page = await context.newPage();
  await page.goto("/#model");
  await expect(
    page.getByLabel("Quantum model code editor", { exact: true }),
  ).toHaveValue("print(2)");
  const side = page.locator(".fq-document-editor");
  await expect(side.locator(".view-lines")).toContainText("unsaved");
  await expect
    .poll(async () => Math.abs((await side.boundingBox()).width - width))
    .toBeLessThan(3);
  await side.locator("textarea").first().focus();
  await page.keyboard.insertText("0");
  await expect(side.locator(".view-lines")).toContainText("90;");
  await page.keyboard.press("ControlOrMeta+k");
  await page
    .getByRole("combobox", { name: "Search commands" })
    .fill("Enable Auto Save");
  await page.keyboard.press("Enter");
  await page
    .getByLabel("Quantum model code editor", { exact: true })
    .fill("print(3)");
  await expect
    .poll(() => readFileSync(join(dir, "main.py"), "utf8"))
    .toBe("print(3)");
  expect(readFileSync(path, "utf8")).toBe("const mixed = 123;");
  await side.locator(".view-line").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("const auto = 12;");
  await expect.poll(() => readFileSync(path, "utf8")).toBe("const auto = 12;");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("const protectedDraft = 1;");
  writeFileSync(path, "const external = 2;");
  await expect(side.getByRole("button", { name: "Keep draft" })).toBeVisible();
  await expect(side.locator(".view-lines").first()).toContainText(
    "protectedDraft",
  );
  expect(readFileSync(path, "utf8")).toBe("const external = 2;");
  await side.getByRole("button", { name: "Keep draft" }).click();
  await page.keyboard.press("ControlOrMeta+Shift+s");
  await expect
    .poll(() => readFileSync(path, "utf8"))
    .toBe("const protectedDraft = 1;");
});
