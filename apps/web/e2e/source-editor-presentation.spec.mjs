import { test, expect } from "@playwright/test";

test("source editor presentation preserves drafts, geometry and manual output size", async ({
  page,
}) => {
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const languages = page.getByRole("group", { name: "Source language" });
  const panel = page.locator('.fq-model-center[data-notebook="false"]');
  const commands = page.getByRole("toolbar", { name: "Model commands" });
  const resize = page.getByRole("separator", {
    name: "Resize model errors panel",
    exact: true,
  });
  const drafts = {
    Python: Array.from(
      { length: 60 },
      (_, i) => `print(${i}, '${"research ".repeat(24)}')`,
    ).join("\n"),
    OpenQASM:
      'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[2];\nh q[0];\ncx q[0],q[1];\n',
  };
  for (const [language, source] of Object.entries(drafts)) {
    await languages
      .getByRole("button", { name: language, exact: true })
      .click();
    await editor.fill(source);
    await editor.press("Control+Home");
    await expect(
      commands.getByRole("button", {
        name: language === "Python" ? "Run Python" : "Compile",
        exact: true,
      }),
    ).toBeVisible();
    const readGeometry = () =>
      panel.evaluate((element) => {
        const box = (selector) =>
          element.querySelector(selector).getBoundingClientRect();
        const toolbar = box(".fq-model-toolbar");
        const tabs = box(".fq-language-tabs");
        const commands = box(".fq-model-commands");
        const layers = [
          element.querySelector(".fq-editor > textarea"),
          element.querySelector(".fq-editor > .fq-highlight"),
        ].map((layer) => {
          const css = getComputedStyle(layer);
          return {
            padding: css.padding,
            font: css.font,
            lineHeight: css.lineHeight,
          };
        });
        return {
          overflow: [
            element,
            element.querySelector(".fq-model-toolbar"),
            element.querySelector(".fq-editor-status"),
            element.querySelector(".fq-model-document"),
            element.querySelector(".fq-model-commands"),
            element.querySelector(".fq-errors .fq-pane-title"),
          ].some((item) => item.scrollWidth > item.clientWidth + 2),
          toolbarHeight: toolbar.height,
          statusBelowEditor:
            box(".fq-editor-status").top >= box(".fq-editor").bottom - 1,
          sameRow:
            Math.abs(
              (tabs.top + tabs.bottom) / 2 -
                (commands.top + commands.bottom) / 2,
            ) < 2,
          layers,
        };
      });
    for (const viewport of [
      { width: 1920, height: 1000 },
      { width: 1440, height: 900 },
      { width: 1000, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(undefined)),
          ),
        );
      });
      let geometry;
      await expect
        .poll(async () => (geometry = await readGeometry()).overflow, {
          timeout: 5000,
        })
        .toBe(false);
      expect(geometry.statusBelowEditor).toBe(true);
      expect(geometry.layers[0]).toEqual(geometry.layers[1]);
      if (viewport.width === 1920) {
        expect(geometry.sameRow).toBe(true);
        expect(geometry.toolbarHeight).toBeLessThanOrEqual(56);
      }
      await expect(
        commands.getByRole("button", {
          name: "Reference in chat ↗",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        commands.getByRole("button", { name: "Save", exact: true }),
      ).toBeVisible();
      await page.screenshot({
        path: `test-results/source-${language.toLowerCase()}-${viewport.width}.png`,
      });
    }
    await resize.focus();
    const initial = Number(await resize.getAttribute("aria-valuenow"));
    await resize.press("ArrowUp");
    await expect(resize).toHaveAttribute("aria-valuenow", String(initial + 12));
    await page.reload();
    await expect(resize).toHaveAttribute("aria-valuenow", String(initial + 12));
    await expect(editor).toHaveValue(source);
    await commands
      .getByRole("button", { name: "Configuration", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Collapse configuration", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Collapse configuration", exact: true })
      .click();
    await expect(editor).toHaveValue(source);
  }
  for (const [language, source] of Object.entries(drafts)) {
    await languages
      .getByRole("button", { name: language, exact: true })
      .click();
    await expect(editor).toHaveValue(source);
  }
});

test("Python editor retains multiline docstring colors across edits and reload", async ({
  page,
}) => {
  await page.goto("/#model");
  await page
    .getByRole("group", { name: "Source language" })
    .getByRole("button", { name: "Python", exact: true })
    .click();
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const source =
    '"""Shor readout\n\nfor N = 15: int(bits, 2), gcd(a, N), "quoted" # prose\n"""\nprint(15)\n';
  const prose = page.locator('.fq-highlight [data-editor-line="3"]');
  await editor.fill(source);
  await expect(prose.locator(".fq-token-string")).toHaveText(
    'for N = 15: int(bits, 2), gcd(a, N), "quoted" # prose',
  );
  await expect(
    prose.locator(".fq-token-keyword, .fq-token-number, .fq-token-function"),
  ).toHaveCount(0);
  await expect(
    page.locator('.fq-highlight [data-editor-line="5"] .fq-token-function'),
  ).toHaveText("print");
  await page.reload();
  await expect(editor).toHaveValue(source);
  await expect(prose.locator(".fq-token-string")).toHaveCount(1);
  await editor.fill('"""Editing\nfor N = 15\n');
  await expect(
    page.locator('.fq-highlight [data-editor-line="2"] .fq-token-string'),
  ).toHaveText("for N = 15");
  await editor.fill(source);
  await page.screenshot({
    path: "test-results/python-multiline-docstring.png",
  });
});

test("Notebook docstring prose stays string-colored without executing cells", async ({
  page,
}) => {
  await page.goto("/#model");
  await page
    .getByRole("group", { name: "Source language" })
    .getByRole("button", { name: "Notebook", exact: true })
    .click();
  const notebook = page.getByRole("region", {
    name: "Notebook workspace",
    exact: true,
  });
  const cell = notebook
    .getByRole("region", { name: /^code cell \d+$/ })
    .first();
  const code = cell.getByRole("textbox");
  const source = '"""Readout\nfor N = 15: int(bits, 2) # prose\n"""\nprint(15)';
  await code.fill(source);
  await expect(
    cell.locator(".fq-token-string").filter({ hasText: "for N = 15" }),
  ).toHaveText('"""Readout\nfor N = 15: int(bits, 2) # prose\n"""');
  await expect(
    cell.locator(".fq-token-keyword, .fq-token-comment"),
  ).toHaveCount(0);
  await expect(cell.locator(".fq-token-number")).toHaveText("15");
  await page.reload();
  await expect(code).toHaveValue(source);
  await expect(
    cell.locator(".fq-token-string").filter({ hasText: "for N = 15" }),
  ).toHaveCount(1);
});

test("daylight syntax stays distinct and legible on white", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  await editor.fill(
    'def describe(x):\n    # example\n    return str(x + 42) + " units"',
  );
  const colors = await page
    .locator(".fq-highlight")
    .evaluate((el) =>
      ["plain", "function", "keyword", "comment", "number", "string"].map(
        (kind) => getComputedStyle(el.querySelector(".fq-token-" + kind)).color,
      ),
    );
  expect(new Set(colors).size).toBe(colors.length);
  for (const color of colors) {
    const [r, g, b] = color.match(/\d+/g).map((value) => {
      const c = Number(value) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    const contrast = 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
    expect(contrast, color).toBeGreaterThanOrEqual(6);
  }
});

test("editor modes keep the same tab and shared action positions", async ({
  page,
}) => {
  await page.goto("/#model");
  const bar = page.locator(".fq-source-bar");
  const tabs = bar.getByRole("group", { name: "Source language" });
  for (const width of [1440, 1024, 870]) {
    await page.setViewportSize({ width, height: 800 });
    let anchors;
    let commands;
    for (const mode of ["Python", "OpenQASM", "Notebook"]) {
      const tab = tabs.getByRole("button", { name: mode, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      const layout = await bar.evaluate((el) => {
        const positions = (selector) =>
          Array.from(el.querySelectorAll(selector), (item) => {
            const { x, y } = item.getBoundingClientRect();
            return [Math.round(x), Math.round(y)];
          });
        return {
          anchors: [
            el.offsetHeight,
            ...positions(
              ".fq-language-tabs button, :scope > .fq-control-icon, .fq-editor-tools",
            ),
          ],
          commands: positions(".fq-model-commands button"),
          fits: el.scrollWidth <= el.clientWidth + 1,
        };
      });
      expect(layout.fits).toBe(true);
      anchors ??= layout.anchors;
      expect(layout.anchors).toEqual(anchors);
      if (mode !== "Notebook") {
        commands ??= layout.commands;
        expect(layout.commands).toEqual(commands);
      }
    }
  }
});

test("editor tools keep undo and download reachable without extra toolbar buttons", async ({page}) => {
  await page.setViewportSize({width: 390, height: 580});
  await page.goto("/#model");
  const editor = page.getByRole("textbox", {name: "Quantum model code editor"});
  const before = await editor.inputValue();
  const button = name => page.getByRole("button", {name, exact: true});
  const tools = button("Editor tools");
  await editor.fill("# new draft");
  await expect(button("Undo")).toBeHidden();
  await expect(button("Download model")).toBeHidden();
  await tools.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(button("Undo")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor).toHaveValue(before);
  await expect(tools).toBeFocused();
  await tools.click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button("Download model").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.py$/);
  await expect(tools).toBeFocused();
});

test("backward selections and diagnostic markers follow the code grid after scrolling", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("fq-editor-options-v1", JSON.stringify({
      font: "Menlo", size: 18, height: 28, indent: 2,
    }));
  });
  await page.goto("/#model");
  const field = page.getByLabel("Quantum model code editor", { exact: true });
  const prefix = "# line\n".repeat(99);
  const source = prefix + "print(]\n# next\n" + "# line\n".repeat(905);
  await field.fill(source);
  const marker = page.locator(".fq-line-error").filter({ hasText: /^100$/ });
  await expect(marker).toHaveAccessibleName(/^Line 100 · /);
  const error = page.locator('[data-editor-line="100"] .code-error');
  await expect(error).toHaveText("]");
  await expect(error).toHaveCSS("text-decoration-style", "wavy");
  await field.evaluate((el, start) => {
    el.focus();
    el.setSelectionRange(start + 10, start + 10);
    el.scrollTop = 96 * 28;
  }, prefix.length);
  for (let i = 0; i < 4; i++) await field.press("Shift+ArrowLeft");
  await expect(page.locator(".fq-caret-position")).toContainText("Ln 100, Col 7");
  await expect(page.locator(".fq-line-numbers [data-current]")).toHaveText("100");
  await expect(marker).toHaveCSS("height", "28px");
  await expect(marker).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => {
    const a = await marker.boundingBox(), b = await error.boundingBox();
    return Math.abs(a.y + a.height / 2 - b.y - b.height / 2);
  }).toBeLessThan(3);
  await expect(page.locator(".fq-editor")).not.toHaveCSS("background-image", "none");
  await marker.click();
  await expect(field).toBeFocused();
  expect(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe("]");
  await expect(field).toHaveValue(source);
});
