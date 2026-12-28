import { useDarkTheme } from "./workspace-actions.mjs";
import { test, expect } from "@playwright/test";

test("compare two compilations and navigate matching gates without changing the model", async ({
  page,
}, testInfo) => {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", {
    name: "Quantum model code editor",
  });
  const source = (ops) =>
    'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[3];\ncreg c[3];\n' +
    ops +
    "\nmeasure q[0] -> c[0];\nmeasure q[1] -> c[1];\nmeasure q[2] -> c[2];\n";
  await page.goto("/#model");
  await button("OpenQASM").click();
  async function compile(code) {
    await editor.fill(code);
    await button("Synthesis").click();
    const result = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/compile",
    );
    await button("Compile model →").click();
    const response = await result;
    expect(response.ok(), await response.text()).toBeTruthy();
    await expect(page).toHaveURL(/#program$/);
  }
  await compile(source("h q[0];\nx q[1];\ncx q[0],q[1];"));
  await button("Editor").click();
  const code = source("h q[0];\ncx q[0],q[1];\nh q[2];\ncx q[1],q[2];");
  await compile(code);
  await page.getByLabel("Circuit detail", { exact: true }).selectOption("0");
  await button("Find gate").click();
  await button("H 2").click();
  await expect(button("Inspect H gate 1")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Next matching gate").click();
  await expect(button("Inspect H gate 3")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByLabel("Filter gates by qubit").selectOption("2");
  await expect(button("H 1")).toBeVisible();
  await expect(button("Next matching gate")).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("finder.png") });
  await button("Compiled").click();
  await expect(button("CX 1")).toBeVisible();
  await button("CX 1").click();
  await expect(button("Inspect CX gate 4")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Synthesis").click();
  await page
    .getByLabel("Compare with", { exact: false })
    .first()
    .selectOption({ index: 1 });
  const chart = page.getByRole("table", { name: "Compiled gate counts" });
  await expect(chart.getByRole("row").filter({ hasText: /^X/ })).toContainText(
    "−1 (100%)",
  );
  await expect(chart.getByRole("row").filter({ hasText: /^H/ })).toContainText(
    "+1 (100%)",
  );
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  await page.screenshot({ path: testInfo.outputPath("compare.png") });
  await useDarkTheme(page);
  await page.setViewportSize({ width: 1120, height: 670 });
  await expect(page.locator(".fq-workspace")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: testInfo.outputPath("dark.png") });
  await button("Find CX in compiled circuit").click();
  await expect(button("Compiled")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Inspect CX gate 2")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Next matching gate").click();
  await expect(button("Inspect CX gate 4")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Editor").click();
  await expect(editor).toHaveValue(code);
});
