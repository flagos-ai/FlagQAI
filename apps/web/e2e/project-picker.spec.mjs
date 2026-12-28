import { useDarkTheme } from "./workspace-actions.mjs";
import { expect, test } from "@playwright/test";

test("browse, create and correct project paths without changing the active project on cancel", async ({
  page,
}, info) => {
  await page.goto("/#model");
  const b = (name) => page.getByRole("button", { name, exact: true });
  await b("Open project").click();
  const dialog = page.getByRole("dialog", { name: "Open local project" });
  const path = dialog.getByLabel("Project directory");
  const folder = "picker-" + Date.now();
  await expect(path).toBeFocused();
  await expect(dialog.getByText("Loading folders…")).toHaveCount(0);
  await dialog.screenshot({ path: info.outputPath("open.png") });
  await path.fill("../outside");
  await expect(b("Open folder")).toBeDisabled();
  await path.fill(folder);
  await path.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Folder not found");
  await b("Create instead").click();
  await expect(path).toHaveValue(folder);
  await b("Create folder").click();
  await expect(dialog).toHaveCount(0);
  await b("New file").click();
  const file = page.getByLabel("New project file", { exact: true });
  await file.fill("invalid.txt");
  await expect(b("Create project file")).toBeDisabled();
  await page.route(
    "**/api/projects/*/file",
    (route) =>
      route.fulfill({ status: 503, json: { error: "Temporary save error" } }),
    { times: 1 },
  );
  await file.fill("src/main.py");
  await file.press("Enter");
  await expect(
    page.getByRole("alert").filter({ hasText: "Temporary save error" }),
  ).toBeVisible();
  await expect(file).toHaveValue("src/main.py");
  await file.fill("src/helper.py");
  await expect(page.getByText("Temporary save error")).toHaveCount(0);
  await file.fill("src/main.py");
  await file.press("Enter");
  await expect(b("Switch to src/main.py")).toBeVisible();
  await expect(b("Open src/main.py")).toBeVisible();
  await b("New file").click();
  await file.fill("src/main.py");
  await expect(b("Create project file")).toBeDisabled();
  await expect(page.getByText(/This file already exists/)).toBeVisible();
  await file.press("Escape");
  await b("Switch project").click();
  await b("Open another project…").click();
  await b("Create new").click();
  await path.fill(folder);
  await expect(dialog.getByRole("alert")).toContainText("already exists");
  await expect(b("Create folder")).toBeDisabled();
  await b("Open existing").click();
  await path.fill(folder.slice(0, -1));
  await path.press("ArrowDown");
  await path.press("ArrowRight");
  await expect(dialog.getByRole("option", { name: "src" })).toBeVisible();
  await b("Parent folder").click();
  await expect(
    dialog.getByRole("option", { name: new RegExp(folder) }),
  ).toBeVisible();
  await path.press("Escape");
  await useDarkTheme(page);
  await b("Switch project").click();
  await b("Open another project…").click();
  await expect(
    dialog.getByRole("option", { name: new RegExp(folder) }),
  ).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("dark.png") });
  await page.setViewportSize({ width: 390, height: 700 });
  await expect(dialog).toBeVisible({ timeout: 3000 });
  await dialog.screenshot({
    path: info.outputPath("narrow.png"),
    timeout: 5000,
  });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.setViewportSize({ width: 1300, height: 820 });
  await path.press("Escape");
  await expect(b("Switch project")).toBeFocused();
  await expect(b("Switch to src/main.py")).toBeVisible();
});

test("select, descend and browse with the system chooser", async ({
  page,
}, info) => {
  await page.route("**/api/projects/folders?*", (route) => {
    const root =
      new URL(route.request().url()).searchParams.get("path") === ".";
    return route.fulfill({
      json: {
        nativePicker: true,
        truncated: false,
        folders: root
          ? ["apps", "capabilities", "docs", "packages", "tests"]
          : ["web"],
      },
    });
  });
  const responses = [
    { path: null },
    { outside: true },
    { path: "apps" },
    { path: "docs" },
  ];
  await page.route("**/api/projects/pick-folder", (route) =>
    route.fulfill({ json: responses.shift() }),
  );
  await page.goto("/#model");
  const b = (name) => page.getByRole("button", { name, exact: true });
  await b("Open project").click();
  const dialog = page.getByRole("dialog", { name: "Open local project" });
  const apps = dialog.getByRole("option", { name: "apps" });
  const browse = b("Browse…");
  await apps.click();
  await expect(apps).toHaveAttribute("aria-selected", "true");
  await expect(b("Open folder")).toHaveAttribute("title", /\/apps$/);
  await expect(dialog.locator("footer small, footer bdi")).toHaveCount(0);
  await page.mouse.move(0, 0);
  await dialog.screenshot({ path: info.outputPath("browse.png") });
  await browse.click();
  await expect(browse).toBeEnabled();
  await expect(apps).toHaveAttribute("aria-selected", "true");
  await browse.click();
  await expect(dialog.getByRole("alert")).toContainText(
    "inside this workspace",
  );
  await browse.click();
  await expect(dialog.getByRole("option", { name: "web" })).toBeVisible();
  await b("Parent folder").click();
  await apps.dblclick();
  await expect(b("Browse web")).toBeVisible();
  await b("Parent folder").click();
  await b("Browse apps").click();
  await expect(b("Browse web")).toBeVisible();
  await b("Create new").click();
  const path = dialog.getByLabel("Project directory");
  await path.fill("sample");
  await browse.click();
  await expect(b("Create folder")).toHaveAttribute("title", /\/docs\/sample$/);
  await expect(path).toHaveValue("sample");
  await b("Cancel").click();
});

test("Browse stays available without native picker support", async ({
  page,
}) => {
  await page.route("**/api/projects/folders?*", (route) => {
    const root =
      new URL(route.request().url()).searchParams.get("path") === ".";
    return route.fulfill({
      json: { folders: root ? ["apps"] : ["web"], truncated: false },
    });
  });
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Open project").click();
  await button("Browse…").click();
  await page.getByRole("option", { name: "apps" }).click();
  await button("Select folder").click();
  await expect(button("Open folder")).toHaveAttribute("title", /\/apps$/);
  await button("Create new").click();
  const input = page.getByLabel("Project directory");
  await input.fill("new-project");
  await button("Browse…").click();
  await page.getByRole("option", { name: "web" }).click();
  await button("Cancel").click();
  await expect(input).toHaveValue("new-project");
  await expect(button("Create folder")).toHaveAttribute(
    "title",
    /\/apps\/new-project$/,
  );
});
