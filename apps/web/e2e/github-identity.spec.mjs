import { test, expect } from "@playwright/test";
test.use({ locale: "en-US" });
test("two GitHub logins require a choice and the selected account is confirmed before a draft PR", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/projects", { data: { path: "." } })
  ).json();
  expect(project.id).toBeTruthy();
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        "fq-react-workspace-v1",
        JSON.stringify({
          project,
          source: "x = 1",
          language: "python",
          name: "Scratch",
        }),
      ),
    project,
  );
  const calls = [];
  await page.route("**/api/github", (route) => {
    const data = route.request().postDataJSON();
    calls.push(data);
    const json = {
      context: {
        project: project.id,
        repo: "lab/demo",
        branch: "feature/ui",
        sha: "a".repeat(40),
        author: "Commit Author",
      },
      accounts: { accounts: [] },
      discover: {
        accounts: ["alice", "bob"].map((login) => ({
          login,
          name: "GitHub CLI",
          id: "gh:" + login,
        })),
      },
      review: { ticket: "fixture-review", login: "bob" },
      create: {
        number: 47,
        login: "bob",
        identity: "gh:bob",
        repo: "lab/demo",
      },
    }[data.action];
    return route.fulfill({ json });
  });
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const agent = button("FlagQAI Agent");
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  await button("GitHub identity").click();
  await button("Check GitHub CLI accounts").click();
  const choice = page.getByRole("combobox", { name: "PR account" });
  await expect(choice).toHaveValue("");
  await choice.selectOption("gh:bob");
  await page
    .getByRole("combobox", { name: "Binding scope" })
    .selectOption("branch");
  await button("Bind identity").click();
  await page.keyboard.press("Escape");
  await button("GitHub identity").click();
  await expect(choice).toHaveValue("gh:bob");
  await page.keyboard.press("Escape");
  const editor = page.getByRole("textbox", {
    name: "Message FlagQAI",
    exact: true,
  });
  await editor.fill("/pr @alice Verify choice");
  await editor.press("Enter");
  await button("Check GitHub CLI accounts").click();
  await expect(choice).toHaveValue("gh:alice");
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "Verify choice",
  );
  await page.keyboard.press("Escape");
  await editor.fill("");
  await button("GitHub identity").click();
  await expect(choice).toHaveValue("gh:bob");
  await page.getByText("New draft PR", { exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("Synthetic test");
  await button("Verify account and branch").click();
  const confirm = button("Confirm draft PR");
  await expect(confirm).toBeVisible();
  expect(calls.find((c) => c.action === "review").identity).toBe("gh:bob");
  expect(calls.some((c) => c.action === "create")).toBeFalsy();
  await confirm.click();
  await expect(page.getByRole("link", { name: /lab\/demo #47/ })).toBeVisible();
  expect(calls.at(-1)).toEqual({ action: "create", ticket: "fixture-review" });
});
