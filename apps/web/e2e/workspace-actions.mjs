export async function openWorkspaceAction(page, name) {
  await page
    .getByRole("button", { name: "Workspace settings", exact: true })
    .click();
  const settings = page.getByRole("dialog", { name: "Workspace settings" });
  await settings.getByRole("button", { name, exact: true }).click();
}

export async function useDarkTheme(page) {
  await openWorkspaceAction(page, "Dark");
  await page
    .getByRole("button", { name: "Close settings", exact: true })
    .click();
}
