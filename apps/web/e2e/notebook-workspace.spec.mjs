import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { chooseNotebook } from "./notebook-picker.mjs";

const caseNotebooks = new WeakMap();
test.beforeEach(async ({ page }) => {
  const ids = new Set();
  caseNotebooks.set(page, ids);
  page.on("request", (request) => {
    const identity = new URL(request.url()).pathname.match(
      /^\/api\/notebook-sessions\/([a-f0-9]{32})(?:\/|$)/,
    );
    if (identity) ids.add(identity[1]);
  });
});
test.afterEach(async ({ page }) => {
  await Promise.allSettled(
    [...caseNotebooks.get(page)].map((id) =>
      page.request.post("/api/notebook-sessions/" + id + "/restart", {
        data: { action: "restart" },
      }),
    ),
  );
});

test("IPython cell workspace retains state, receipts, edits and output", async ({
  page,
}) => {
  await page.goto("/#model");
  const model = page.locator(
    'textarea[aria-label="Quantum model code editor"]',
  );
  await model.fill("# untouched model draft\nprint('keep me')");
  async function open() {
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: "Examples", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Search models" })
      .fill("superposition");
    await page
      .getByRole("region", { name: "FlagQuantum synthesis files" })
      .getByRole("button", {
        name: "community/basic_examples/superposition/walkthrough.ipynb",
        exact: true,
      })
      .click();
  }
  await open();
  const workspace = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  await expect(
    workspace.getByRole("button", { name: "Run all", exact: true }),
  ).toBeEnabled();
  while ((await workspace.locator(".fq-notebook-edit-cell").count()) > 1) {
    await workspace
      .getByRole("button", { name: /Delete cell/ })
      .last()
      .click();
  }
  await workspace
    .getByRole("button", { name: "+ Code cell", exact: true })
    .click();
  await workspace
    .getByRole("button", { name: "Edit markdown cell 1", exact: true })
    .click();
  await workspace.getByRole("textbox").first().fill("# draft markdown");
  await workspace
    .getByRole("textbox")
    .last()
    .fill("value = 41\nprint('cell one ready')");
  let lost = false;
  await page.route("**/api/notebook-sessions/*/execute", async (route) => {
    if (!lost) {
      lost = true;
      await route.fetch();
      await route.abort("connectionfailed");
    } else await route.continue();
  });
  await workspace
    .getByRole("button", { name: "Run cell 2", exact: true })
    .click();
  await expect(workspace).toContainText("cell one ready", { timeout: 45000 });
  await expect(workspace).toContainText(/completed/i, { timeout: 45000 });
  await workspace
    .getByRole("button", { name: "+ Code cell", exact: true })
    .click();
  await workspace
    .getByRole("textbox")
    .last()
    .fill(
      "value += 1\nprint(value)\nfrom IPython.display import display\ndisplay({'answer': value})\nimport matplotlib.pyplot as plt\nplt.plot([0, 1], [value, value + 1])\nplt.show()",
    );
  await workspace
    .getByRole("button", { name: "Run cell 3", exact: true })
    .click();
  const output = workspace.getByLabel("Output cell 3", { exact: true });
  await expect(output).toContainText("42", { timeout: 45000 });
  await expect(output.getByRole("img", { name: "Cell output" })).toBeVisible();
  await workspace
    .getByRole("textbox")
    .last()
    .fill("print('unsaved cell draft')");
  await expect(workspace).toContainText(/Code changed\s*Previous output/);
  await page.reload();
  await expect(model).toHaveValue("# untouched model draft\nprint('keep me')");
  await open();
  await expect(workspace.getByRole("textbox").last()).toHaveValue(
    "print('unsaved cell draft')",
  );
  await expect(workspace).toContainText("Execution history · 2");
  await workspace
    .getByRole("button", { name: "Restart kernel", exact: true })
    .click();
  await expect(workspace).toContainText("Kernel stopped");
  await workspace.getByRole("textbox").last().fill("print(value)");
  await workspace
    .getByRole("button", { name: "Run cell 3", exact: true })
    .click();
  await expect(
    workspace.getByLabel("Output cell 3", { exact: true }),
  ).toContainText("NameError", { timeout: 45000 });
  await workspace.getByText("More", { exact: true }).click();
  const download = page.waitForEvent("download");
  await workspace
    .getByRole("button", { name: "Download .ipynb", exact: true })
    .click();
  const downloaded = await download;
  expect(downloaded.suggestedFilename()).toBe("research.ipynb");
  const exported = JSON.parse(await readFile(await downloaded.path(), "utf8"));
  expect(exported.nbformat).toBe(4);
  expect(exported.cells[2].source).toBe("print(value)");
  expect(exported.cells[2].outputs[0].ename).toBe("NameError");
  await page.screenshot({
    path: "test-results/notebook-cell-workspace.png",
    fullPage: true,
  });
  // A second window saves a newer revision. Refresh must not silently adopt
  // that revision as the base for the first window's local draft.
  await page.evaluate(async () => {
    const key = Object.keys(localStorage).find((name) =>
      name.startsWith("fq-notebook-workspace-v1:"),
    );
    const { id } = JSON.parse(localStorage.getItem(key));
    const saved = await (await fetch("/api/notebook-sessions/" + id)).json();
    saved.cells[0].source = "# saved in another window";
    const response = await fetch("/api/notebook-sessions/" + id + "/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: saved.revision, cells: saved.cells }),
    });
    if (!response.ok) throw Error("Second window save failed");
  });
  await page.reload();
  await open();
  await expect(
    workspace.getByRole("button", { name: "Save notebook", exact: true }),
  ).toBeEnabled();
  await workspace
    .getByRole("button", { name: "Save notebook", exact: true })
    .click();
  await expect(workspace.getByRole("alert")).toContainText(
    "changed in another window",
  );
  await expect(
    workspace.getByRole("heading", { name: "draft markdown", exact: true }),
  ).toBeVisible();
  const conflictDraft = page.waitForEvent("download");
  await workspace
    .getByRole("button", { name: "Download local draft and load saved cells" })
    .click();
  const preserved = JSON.parse(
    await readFile(await (await conflictDraft).path(), "utf8"),
  );
  expect(preserved.cells[0].source).toBe("# draft markdown");
  await expect(
    workspace.getByRole("heading", {
      name: "saved in another window",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("group", { name: "Source language" })
    .getByRole("button", { name: "Python", exact: true })
    .click();
  await expect(model).toHaveValue("# untouched model draft\nprint('keep me')");
});

test("Notebook tab uses the main editor and keeps all drafts when switching modes", async ({
  page,
}) => {
  await page.goto("/#model");
  const modes = page.getByRole("group", { name: "Source language" });
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  await editor.fill("# Python draft remains intact");
  await modes.getByRole("button", { name: "OpenQASM", exact: true }).click();
  await editor.fill("// OpenQASM draft remains intact");
  await modes.getByRole("button", { name: "Notebook", exact: true }).click();
  const notebook = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  await expect(notebook).toBeVisible();
  await expect(editor).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Run Python", exact: true }),
  ).not.toBeVisible();
  await expect(
    notebook.getByRole("button", { name: "Run all", exact: true }),
  ).toBeEnabled();
  await notebook
    .getByRole("textbox")
    .first()
    .fill("# independent notebook draft");
  const selected = await page
    .getByRole("button", { name: "Notebook example", exact: true })
    .getAttribute("data-notebook-id");
  await modes.getByRole("button", { name: "Python", exact: true }).click();
  await expect(editor).toHaveValue("# Python draft remains intact");
  await modes.getByRole("button", { name: "OpenQASM", exact: true }).click();
  await expect(editor).toHaveValue("// OpenQASM draft remains intact");
  await modes.getByRole("button", { name: "Notebook", exact: true }).click();
  await expect(notebook.getByRole("textbox").first()).toHaveValue(
    "# independent notebook draft",
  );
  const picker = page.getByRole("button", {
    name: "Notebook example",
    exact: true,
  });
  await picker.click();
  const alternate = await page
    .getByRole("listbox", { name: "Notebooks", exact: true })
    .locator('[role="option"][aria-selected="false"][aria-disabled="false"]')
    .first()
    .getAttribute("data-notebook-id");
  await page
    .getByRole("combobox", { name: "Search notebooks" })
    .press("Escape");
  await chooseNotebook(page, alternate);
  await expect(
    notebook.getByRole("button", { name: "Run all", exact: true }),
  ).toBeEnabled();
  await notebook.getByRole("textbox").first().fill("# another notebook draft");
  await chooseNotebook(page, selected);
  await expect(notebook.getByRole("textbox").first()).toHaveValue(
    "# independent notebook draft",
  );
  await page.reload();
  await expect(
    modes.getByRole("button", { name: "Notebook", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(notebook.getByRole("textbox").first()).toHaveValue(
    "# independent notebook draft",
  );
  await expect(
    page.getByRole("button", { name: "Notebook example", exact: true }),
  ).toHaveAttribute("data-notebook-id", selected);
  await expect(notebook).toContainText("Not run");
  await page.screenshot({
    path: "test-results/notebook-main-editor.png",
    fullPage: true,
  });
});

test("Notebook renders readable Markdown and editable highlighted Python", async ({
  page,
}, testInfo) => {
  await page.goto("/#model");
  await page
    .getByRole("group", { name: "Source language" })
    .getByRole("button", { name: "Notebook", exact: true })
    .click();
  const notebook = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  await expect(
    notebook.getByRole("button", { name: "Run all", exact: true }),
  ).toBeEnabled();
  const markdown = notebook.getByRole("region", {
    name: "markdown cell 1",
    exact: true,
  });
  await expect(
    markdown.getByRole("heading", {
      name: "Superposition in native FlagQuantum",
      exact: true,
    }),
  ).toBeVisible();
  await expect(markdown.getByRole("textbox")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("modern-notebook.png") });
  await markdown
    .getByRole("button", { name: "Edit markdown cell 1", exact: true })
    .click();
  const text = markdown.getByRole("textbox");
  await text.fill(
    "# Research notebook\n\nA **verified result** with *careful analysis*.\n\n- Local execution\n- Saved evidence",
  );
  await expect(markdown.getByRole("heading")).toHaveCount(0);
  await text.press("ControlOrMeta+End");
  await markdown.getByRole("button", { name: "Bold", exact: true }).click();
  await expect(text).toHaveValue(/Saved evidence\*\*text\*\*$/);
  await text.press("Shift+Enter");
  await expect(markdown.getByRole("textbox")).toHaveCount(0);
  await expect(
    markdown.getByRole("heading", { name: "Research notebook" }),
  ).toBeVisible();
  await expect(markdown.locator("strong").first()).toHaveText(
    "verified result",
  );
  await expect(markdown.locator("em")).toHaveText("careful analysis");
  await expect(markdown.getByRole("listitem")).toHaveCount(2);
  await markdown
    .getByLabel("Markdown cell 1 preview", { exact: true })
    .dblclick();
  await expect(text).toHaveValue(/A \*\*verified result\*\*/);
  await markdown
    .getByRole("button", { name: "Render markdown cell 1" })
    .click();
  const code = notebook.getByLabel("Edit code cell 3", { exact: true });
  await code.fill(
    "import flagquantum as fq\n\ndef experiment():\n    return 42\n\nprint('ready') # local result",
  );
  const cell = notebook.getByRole("region", {
    name: "code cell 3",
    exact: true,
  });
  await expect(cell.locator(".fq-token-keyword").first()).toHaveText("import");
  await expect(cell.locator(".fq-token-string")).toHaveText("'ready'");
  await expect(cell.locator(".fq-token-number")).toHaveText("42");
  await expect(cell.locator(".fq-notebook-line-numbers span")).toHaveCount(6);
  expect(
    await cell
      .locator(".fq-token-keyword")
      .first()
      .evaluate((element) => getComputedStyle(element).color),
  ).not.toBe(
    await cell
      .locator(".fq-token-string")
      .evaluate((element) => getComputedStyle(element).color),
  );
  await code.press("ControlOrMeta+A");
  await code.press("ArrowLeft");
  await code.press("Tab");
  await expect(code).toHaveValue(/^    import/);
  await code.press("Shift+Tab");
  await expect(code).toHaveValue(/^import/);
  await code.press("ControlOrMeta+/");
  await expect(code).toHaveValue(/^# import/);
  await code.press("ControlOrMeta+/");
  await expect(code).toHaveValue(/^import/);
  const highlightedSource = await code.inputValue();
  await code.fill(
    Array.from(
      { length: 35 },
      (_, i) => `print("row ${i} ${"long output ".repeat(30)}")`,
    ).join("\n"),
  );
  await code.evaluate((element) => {
    element.scrollTop = 120;
    element.scrollLeft = 160;
    element.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
  await expect
    .poll(async () =>
      cell
        .locator("pre > code")
        .evaluate((element) => getComputedStyle(element).transform),
    )
    .toBe("matrix(1, 0, 0, 1, -160, -120)");
  await expect
    .poll(async () =>
      cell
        .locator(".fq-notebook-line-numbers > div")
        .evaluate((element) => getComputedStyle(element).transform),
    )
    .toBe("matrix(1, 0, 0, 1, 0, -120)");
  const geometry = await cell.locator("textarea").evaluate((element) => {
    const input = getComputedStyle(element),
      paint = getComputedStyle(element.previousElementSibling);
    return [
      input.fontFamily === paint.fontFamily,
      input.fontSize === paint.fontSize,
      input.lineHeight === paint.lineHeight,
      input.padding === paint.padding,
    ];
  });
  expect(geometry).toEqual([true, true, true, true]);
  await code.fill(highlightedSource);
  await code.press("ControlOrMeta+A");
  await code.press("ArrowLeft");
  // Editing and formatting must not start the kernel or create executions.
  await expect(notebook).not.toContainText("Execution history");
  await page.screenshot({
    path: "test-results/notebook-polished-editor.png",
    fullPage: true,
  });
});

test("Notebook imports independently, preserves metadata and supports reversible cell editing", async ({
  page,
}) => {
  await page.goto("/#model");
  const model = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  await model.fill("# original script draft");
  await page.getByRole("button", { name: "Notebook", exact: true }).click();
  const workspace = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  await expect(
    workspace.getByRole("button", { name: "Save notebook", exact: true }),
  ).toBeEnabled();
  const original = await workspace.getByRole("textbox").first().inputValue();
  await workspace.getByText("More", { exact: true }).click();
  const document = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { research: { seed: 42 } },
    cells: [
      {
        id: "notes",
        cell_type: "markdown",
        source: "# Imported study",
        metadata: { tags: ["keep"] },
        attachments: { "figure.png": { "image/png": "abc" } },
      },
      {
        id: "calculation",
        cell_type: "code",
        source: ["number = 41\n", "print(number)"],
        metadata: {},
        execution_count: 7,
        outputs: [{ output_type: "stream", name: "stdout", text: ["41\n"] }],
      },
      {
        id: "next",
        cell_type: "code",
        source: "print(number + 1)",
        metadata: {},
        execution_count: null,
        outputs: [],
      },
    ],
  };
  const file = {
    name: "study.ipynb",
    mimeType: "application/x-ipynb+json",
    buffer: Buffer.from(JSON.stringify(document)),
  };
  await workspace.getByLabel("Import notebook file").setInputFiles(file);
  await expect(
    workspace.getByRole("heading", { name: "study.ipynb" }),
  ).toBeVisible();
  await expect(workspace).toContainText(/Imported output\s*Not verified here/);
  const cells = workspace.locator(".fq-notebook-edit-cell");
  const count = await cells.count();
  await workspace.getByLabel("Cell 2 actions", { exact: true }).click();
  await workspace
    .getByRole("button", { name: "Duplicate cell", exact: true })
    .click();
  await expect(cells).toHaveCount(count + 1);
  await workspace.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(cells).toHaveCount(count);
  await workspace.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(cells).toHaveCount(count + 1);
  await workspace.getByRole("button", { name: "Undo", exact: true }).click();
  const code = workspace.getByRole("textbox", {
    name: "Edit code cell 2",
    exact: true,
  });
  await code.focus();
  await code.press("ControlOrMeta+a");
  await code.press("ArrowLeft");
  await code.press("ControlOrMeta+Shift+-");
  await expect(cells).toHaveCount(count + 1);
  await workspace.getByLabel("Cell 2 actions", { exact: true }).click();
  await workspace
    .getByRole("button", { name: "Merge with next", exact: true })
    .click();
  await expect(cells).toHaveCount(count);
  await code.press("ControlOrMeta+z");
  await expect(cells).toHaveCount(count + 1);
  await workspace.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(cells).toHaveCount(count);
  await workspace
    .getByRole("button", { name: "Save notebook", exact: true })
    .click();
  await workspace.getByText("More", { exact: true }).click();
  const download = page.waitForEvent("download");
  await workspace
    .getByRole("button", { name: "Download .ipynb", exact: true })
    .click();
  const exported = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  expect(exported.metadata).toEqual(document.metadata);
  expect(exported.cells[0].attachments).toEqual(document.cells[0].attachments);
  expect(exported.cells[0].metadata).toEqual(document.cells[0].metadata);
  expect(exported.cells[1].outputs).toEqual(document.cells[1].outputs);
  expect(exported.cells[1].source).toBe("number = 41\nprint(number)");
  await page.reload();
  await expect(
    workspace.getByRole("heading", { name: "study.ipynb" }),
  ).toBeVisible();
  await expect(workspace.getByRole("textbox").first()).toHaveValue(
    "number = 41\nprint(number)",
  );
  await expect(workspace).not.toContainText("Execution history");
  await page.getByRole("button", { name: "Python", exact: true }).click();
  await expect(model).toHaveValue("# original script draft");
  await page.getByRole("button", { name: "Notebook", exact: true }).click();
  // Switching back to the official notebook preserves its independent draft.
  await chooseNotebook(page, "community/basic_examples/superposition");
  await expect(workspace.getByRole("textbox").first()).toHaveValue(original);
});

test("Notebook kernel completion, parameter help and partial runs preserve execution order", async ({
  page,
}) => {
  await page.goto("/#model");
  await page.getByRole("button", { name: "Notebook", exact: true }).click();
  const workspace = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  await expect(
    workspace.getByRole("button", { name: "Save notebook", exact: true }),
  ).toBeEnabled();
  await workspace.getByText("More", { exact: true }).click();
  const document = {
    nbformat: 4,
    metadata: {},
    cells: [
      {
        cell_type: "code",
        source:
          'research_value = 41\ndef research_function(alpha, beta=3):\n    """Parameter documentation."""\n    return alpha + beta',
        metadata: {},
      },
      { cell_type: "code", source: "research_value += 1", metadata: {} },
      { cell_type: "code", source: "print(research_value)", metadata: {} },
    ],
  };
  await workspace.getByLabel("Import notebook file").setInputFiles({
    name: "kernel-study.ipynb",
    mimeType: "application/x-ipynb+json",
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await expect(
    workspace.getByRole("heading", { name: "kernel-study.ipynb" }),
  ).toBeVisible();
  await workspace.getByLabel("Cell 2 actions", { exact: true }).click();
  await workspace
    .getByRole("button", { name: "Run through this cell", exact: true })
    .click();
  await expect(workspace).toContainText(/completed/i, { timeout: 45000 });
  await expect(workspace).not.toContainText("running");
  const code = workspace.getByRole("textbox", {
    name: "Edit code cell 3",
    exact: true,
  });
  await code.fill("# 中文 🧪\nresearch_v");
  await code.press("Control+Space");
  await expect(
    workspace.getByRole("option", { name: "research_value", exact: true }),
  ).toBeVisible();
  await code.press("Tab");
  await expect(code).toHaveValue("# 中文 🧪\nresearch_value");
  await code.fill("research_function(");
  await code.press("Control+Shift+Space");
  await expect(
    workspace
      .getByRole("status")
      .filter({ hasText: "Parameter documentation" }),
  ).toBeVisible();
  await code.press("Escape");
  await code.fill("print(research_value)");
  await workspace.getByLabel("Cell 3 actions", { exact: true }).click();
  await workspace
    .getByRole("button", { name: "Run from this cell", exact: true })
    .click();
  await expect(
    workspace.getByLabel("Output cell 3", { exact: true }),
  ).toContainText("42", { timeout: 45000 });
  await expect(workspace).toContainText("Execution history · 2");
  const toolbar = workspace.locator(".fq-notebook-cell-toolbar").first();
  const runBounds = await toolbar
    .getByRole("button", { name: "Run cell 1", exact: true })
    .boundingBox();
  const menuBounds = await toolbar
    .getByLabel("Cell 1 actions", { exact: true })
    .boundingBox();
  expect(
    Math.abs(
      runBounds.y + runBounds.height / 2 - menuBounds.y - menuBounds.height / 2,
    ),
  ).toBeLessThan(2);
  await page.screenshot({
    path: "test-results/notebook-daily-workflow.png",
    fullPage: true,
  });
});

test("cooling notebook imports its complete bundled companion project", async ({
  page,
}) => {
  await page.goto("/#model");
  const model = page.locator(
    'textarea[aria-label="Quantum model code editor"]',
  );
  await model.fill("# preserved script draft");
  await page.getByRole("button", { name: "Models", exact: true }).click();
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Search models" })
    .fill("cooling_systems_optimization/overview/walkthrough.ipynb");
  await page
    .getByRole("region", { name: "FlagQuantum synthesis files" })
    .getByRole("button", {
      name: "applications/automotive/cooling_systems_optimization/overview/walkthrough.ipynb",
      exact: true,
    })
    .click();
  const workspace = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  await expect(
    workspace.getByRole("button", { name: "Run all", exact: true }),
  ).toBeEnabled();
  const cells = workspace.locator(".fq-notebook-edit-cell");
  let imported = false;
  for (let index = 0; index < (await cells.count()); index++) {
    const cell = cells.nth(index);
    const editor = cell.getByRole("textbox");
    if (
      (await editor.count()) &&
      (await editor.inputValue()).includes("import full_model")
    ) {
      const source = await editor.inputValue();
      await cell
        .getByRole("button", { name: /^Run cell \d+$/, exact: true })
        .click();
      await expect(cell).toContainText(/completed/i, { timeout: 45000 });
      await expect(editor).toHaveValue(source);
      imported = true;
      break;
    }
  }
  expect(imported).toBe(true);
  await expect(model).toHaveValue("# preserved script draft");
  await page.screenshot({
    path: "test-results/notebook-cooling-imports.png",
    fullPage: true,
  });
});

test("notebook output images fit without cropping or distorting", async ({
  page,
}) => {
  await page.goto("/#model");
  await page.getByRole("button", { name: "Models", exact: true }).click();
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Search models" })
    .fill("superposition");
  await page
    .getByRole("region", { name: "FlagQuantum synthesis files" })
    .getByRole("button", {
      name: "community/basic_examples/superposition/walkthrough.ipynb",
      exact: true,
    })
    .click();
  const workspace = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  await workspace
    .getByRole("button", { name: "+ Code cell", exact: true })
    .click();
  const cell = workspace.locator(".fq-notebook-edit-cell").last();
  await cell
    .getByRole("textbox")
    .fill(
      "from PIL import Image\nfrom IPython.display import display\ndisplay(Image.new('RGB', (2400, 1400), 'white'))\ndisplay(Image.new('RGB', (800, 2400), 'white'))",
    );
  await cell.getByRole("button", { name: /^Run cell \d+$/ }).click();
  const images = cell.getByRole("img", { name: "Cell output" });
  await expect(images).toHaveCount(2, { timeout: 45000 });
  for (const viewport of [
    { width: 1920, height: 1000 },
    { width: 1440, height: 1000 },
    { width: 1000, height: 700 },
  ]) {
    await page.setViewportSize(viewport);
    const commands = workspace.getByRole("toolbar", {
      name: "Notebook commands",
      exact: true,
    });
    expect(
      await commands.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    const layout = await workspace
      .locator(".fq-notebook-topbar")
      .evaluate((bar) => {
        const header = bar.querySelector("header").getBoundingClientRect();
        const commands = bar
          .querySelector('[role="toolbar"]')
          .getBoundingClientRect();
        const rect = bar.getBoundingClientRect();
        return {
          width: rect.width,
          height: rect.height,
          centerDifference: Math.abs(
            (header.top + header.bottom) / 2 -
              (commands.top + commands.bottom) / 2,
          ),
          fits: bar.scrollWidth <= bar.clientWidth + 1,
        };
      });
    expect(layout.fits).toBe(true);
    if (viewport.width === 1920) {
      expect(layout.centerDifference).toBeLessThan(2);
      expect(layout.height).toBeLessThanOrEqual(64);
      await page.screenshot({
        path: "test-results/notebook-compact-header.png",
      });
    }
    for (let i = 0; i < 2; i++) {
      const box = await images.nth(i).evaluate((image) => {
        const rect = image.getBoundingClientRect();
        const parent = image.parentElement;
        return {
          width: rect.width,
          height: rect.height,
          ratio: image.naturalWidth / image.naturalHeight,
          available:
            parent.clientWidth -
            parseFloat(getComputedStyle(parent).paddingLeft) -
            parseFloat(getComputedStyle(parent).paddingRight),
        };
      });
      expect(box.width).toBeLessThanOrEqual(box.available + 1);
      expect(box.height).toBeLessThanOrEqual(
        Math.min(380, viewport.height / 2) + 1,
      );
      expect(Math.abs(box.width / box.height - box.ratio)).toBeLessThan(0.01);
    }
  }
  await page.screenshot({
    path: "test-results/notebook-output-fit.png",
    fullPage: true,
  });
});

test("original credit-card notebook runs with verified external data and preserves script draft", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto("/#model");
  const model = page.locator(
    'textarea[aria-label="Quantum model code editor"]',
  );
  await model.fill("# preserve my unrelated Python draft");
  await page.getByRole("button", { name: "Models", exact: true }).click();
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  const path =
    "applications/finance/credit_card_fraud/overview/walkthrough.ipynb";
  await page.getByRole("textbox", { name: "Search models" }).fill(path);
  await page
    .getByRole("region", { name: "FlagQuantum synthesis files" })
    .getByRole("button", { name: path, exact: true })
    .click();
  const workspace = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  const receipt = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/api\/notebook-sessions\/[a-f0-9]+\/execute$/.test(response.url()),
  );
  await workspace.getByRole("button", { name: "Run all", exact: true }).click();
  const response = await receipt;
  expect(response.ok()).toBeTruthy();
  const original = await response.json();
  let observed;
  await expect
    .poll(
      async () => {
        observed = await (
          await page.request.get("/api/notebook-sessions/" + original.id)
        ).json();
        return observed.runs[0]?.status;
      },
      { timeout: 60000 },
    )
    .not.toMatch(/^(queued|running)$/);
  expect(observed.runs[0].status, JSON.stringify(observed.runs[0])).toBe(
    "completed",
  );
  expect(observed.cells.map((cell) => cell.source)).toEqual(
    original.cells.map((cell) => cell.source),
  );
  expect(
    observed.runs[0].cells.every((cell) => cell.status === "completed"),
  ).toBe(true);
  expect(JSON.stringify(observed.runs[0])).toContain("948");
  await expect(model).toHaveValue("# preserve my unrelated Python draft");
});

test("mixed project keeps edited sources and shows the latest result after each rerun", async ({
  page,
}) => {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const create = async (name) => {
    await button("New file").click();
    await page.getByLabel("New project file", { exact: true }).fill(name);
    await button("Create project file").click();
    await expect(button("Switch to " + name)).toBeVisible();
  };
  await page.goto("/#model");
  await page
    .locator(".fq-project-explorer")
    .getByRole("button", { name: "Open project", exact: true })
    .click();
  await button("Create new").click();
  await page
    .getByLabel("Project directory", { exact: true })
    .fill("mixed-workflow");
  await button("Create folder").click();
  await create("main.py");
  for (const n of [1, 2]) {
    await editor.fill("print('value', 40 + " + n + ")");
    await page
      .getByRole("button", { name: /^(Run Python|Save & run)$/ })
      .click();
    await expect(
      page.getByRole("region", { name: "Python output", exact: true }),
    ).toContainText("value " + (40 + n));
  }
  await create("main.qasm");
  const circuit = (gate) =>
    'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[1];\ncreg c[1];\n' +
    gate +
    " q[0];\nmeasure q[0] -> c[0];\n";
  let previous;
  for (const gate of ["x", "h"]) {
    await editor.fill(circuit(gate));
    await button("Synthesis").click();
    await button("Compile model →").click();
    await expect(page).toHaveURL(/#program$/);
    await button("Run setup").click();
    const id = await page
      .locator(".ex-snapshot-name")
      .getAttribute("data-circuit-id");
    expect(id).toBeTruthy();
    expect(id).not.toBe(previous);
    previous = id;
    await button("Run simulation").click();
    await expect(button("Review & rerun")).toBeVisible();
    await button("Code").click();
    await expect(page.locator(".fq-job-code")).toContainText(gate + " q[0]");
    await button("Editor").click();
    await expect(editor).toHaveValue(circuit(gate));
  }
  await button("Notebook").click();
  const notebook = page.getByRole("region", { name: "Notebook workspace" });
  await expect(button("Run all")).toBeEnabled();
  await button("+ Code cell").click();
  const cell = notebook.locator(".fq-notebook-edit-cell").last();
  for (const n of [1, 2]) {
    await cell.getByRole("textbox").fill("print('cell', 20 + " + n + ")");
    await cell.getByRole("button", { name: /^Run cell / }).click();
    await expect(cell.locator(".fq-notebook-cell-output")).toContainText(
      "cell " + (20 + n),
    );
  }
  await button("OpenQASM").click();
  await expect(editor).toHaveValue(circuit("h"));
  await button("Switch to main.py").click();
  await expect(editor).toHaveValue("print('value', 40 + 2)");
  await button("Notebook").click();
  await expect(cell.locator(".fq-notebook-cell-output")).toContainText(
    "cell 22",
  );
  await create("next.py");
  await expect(editor).toBeVisible();
  await expect(editor).toHaveValue("");
  await button("Notebook").click();
  await expect(cell.getByRole("textbox")).toHaveValue("print('cell', 20 + 2)");
  await expect(cell.locator(".fq-notebook-cell-output")).toContainText(
    "cell 22",
  );
});
