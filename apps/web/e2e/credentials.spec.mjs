import { test, expect } from "@playwright/test";
test.use({ locale: "en-US" });
test("custom credential templates omit secrets and closing settings locks the vault", async ({
  page,
}) => {
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const label = (name) => page.getByLabel(name, { exact: true });
  const open = async () => {
    await button("Workspace settings").click();
    await button("Credentials").click();
    await button("Browser vault").click();
  };
  const password = "sample vault password";
  await button("Dismiss welcome").click();
  await open();
  await label("Vault password").fill(password);
  await label("Confirm password").fill(password);
  await button("Create vault").click();
  await button("+ Add credential").click();
  await label("Account name").fill("Test account");
  await label("Platform").fill("Demo Lab");
  await label("Value *").fill("synthetic credential");
  await label("Save field definitions as a template (no values)").check();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(page.getByText("Test account", { exact: true })).toBeVisible();
  await button("Close credentials").click();
  await page.reload();
  await open();
  await label("Vault password").fill(password);
  await button("Unlock").click();
  await button("+ Add credential").click();
  await page
    .getByRole("combobox", { name: "Platform template" })
    .selectOption({ label: "Demo Lab · Saved" });
  await expect(label("Value *")).toHaveValue("");
  await button("Cancel").click();
  await button("Edit").click();
  await expect(label("Value *")).toHaveAttribute("type", "password");
  await expect(label("Value *")).toHaveValue("");
  await expect(label("Value *")).toBeDisabled();
  await button("Replace").click();
  await expect(label("Value *")).toBeEnabled();
  await button("Cancel").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Delete credential", exact: true })
    .click();
  await expect(page.getByText("Test account", { exact: true })).toHaveCount(0);
});
test("platform list opens without a password, supports session fallback and discards it on reload", async ({
  page,
}) => {
  await page.route("**/api/credentials", (r) =>
    r.fulfill({ status: 503, json: { error: "Unavailable" } }),
  );
  await page.goto("/#model");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const open = async () => {
    await btn("Workspace settings").click();
    await btn("Credentials").click();
  };
  await btn("Dismiss welcome").click();
  await open();
  await expect(btn("Add QUAFU")).toBeDisabled();
  await expect(page.getByLabel("Vault password")).toHaveCount(0);
  await btn("This tab only").click();
  await btn("Add QUAFU").click();
  await page
    .getByLabel("API Key", { exact: true })
    .fill("sample-session-value");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(btn("Edit")).toBeVisible();
  await page.reload();
  await open();
  await btn("This tab only").click();
  await expect(btn("Add QUAFU")).toBeEnabled();
  await expect(btn("Edit")).toHaveCount(0);
});
