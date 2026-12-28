import { test, expect } from "@playwright/test";
test("SSH node CRUD is durable and does not switch execution", async ({
  page,
}) => {
  await page.goto("/#model");
  const get = async () =>
    (await page.request.get("/api/compute-environment")).json();
  const before = await get();
  const open = () =>
    page.getByRole("button", { name: "Choose compute environment" }).click();
  const dialog = page.getByRole("dialog", { name: "Compute environment" });
  const button = (name) => dialog.getByRole("button", { name });
  await open();
  await button("Add SSH node").click();
  await dialog.getByLabel("Node name").fill("Test cluster");
  await dialog
    .getByLabel("SSH command or host")
    .fill("ssh -p 2323 -i ~/.ssh/test alice@cluster.invalid");
  await button("Save node").click();
  await expect(button("Test cluster")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Use environment")).toHaveCount(0);
  await page.reload();
  await open();
  await button("Test cluster").click();
  await expect(dialog.getByLabel("SSH port")).toHaveValue("2323");
  await expect(dialog.getByLabel("Identity file")).toHaveValue("~/.ssh/test");
  await dialog.getByLabel("Node name").fill("Updated cluster");
  await button("Save node").click();
  await expect(button("Updated cluster")).toBeVisible();
  await button("Delete").click();
  await page.getByRole("button", { name: "Remove node", exact: true }).click();
  await expect(button("Updated cluster")).toHaveCount(0);
  expect(await get()).toEqual(before);
});
