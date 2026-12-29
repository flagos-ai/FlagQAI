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
  const switcher = button("GitHub account");
  await expect(switcher).toContainText("Connect GitHub");
  await page.setViewportSize({ width: 458, height: 800 });
  const toolbar = button("GitHub accounts");
  await expect(toolbar).toBeInViewport({ ratio: 1 });
  await expect(button("Workspace settings")).toBeInViewport({ ratio: 1 });
  await toolbar.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("Check GitHub CLI accounts").click();
  await page.getByRole("button", { name: /@bob · GitHub CLI/ }).click();
  await expect(switcher).toContainText("@bob");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(toolbar).toContainText("@bob");
  await agent.click();
  await expect(switcher).toHaveCount(0);
  await expect(toolbar).toHaveCount(0);
  await agent.click();
  await expect(toolbar).toContainText("@bob");
  await toolbar.click();
  await button("@alice · GitHub CLI").click();
  await expect(switcher).toContainText("@alice");
  await switcher.click();
  await button("@bob · GitHub CLI").click();
  await expect(toolbar).toContainText("@bob");
  await expect(switcher).toHaveAttribute("aria-expanded", "false");
  await switcher.click();
  await page.keyboard.press("Escape");
  await expect(switcher).toHaveAttribute("aria-expanded", "false");
  const choice = page.getByRole("combobox", { name: "PR account" });
  const editor = page.getByRole("textbox", {
    name: "Message FlagQAI",
    exact: true,
  });
  await editor.fill("Keep this draft");
  await switcher.click();
  await editor.click();
  await expect(switcher).toHaveAttribute("aria-expanded", "false");
  await switcher.click();
  await button("Add or manage accounts").click();
  await expect(
    page.getByRole("dialog").getByLabel("Filter by category"),
  ).toHaveValue("git");
  await expect(
    page
      .getByRole("dialog")
      .locator("strong")
      .filter({ hasText: "@bob · GitHub CLI" }),
  ).toBeVisible();
  await button("Close credentials").click();
  await expect(editor).toHaveValue("Keep this draft");
  await expect(switcher).toContainText("@bob");
  await editor.fill("/pr @alice Verify choice");
  await editor.press("Enter");
  await expect(choice).toHaveValue("gh:alice");
  expect(calls.filter((c) => c.action === "discover")).toHaveLength(1);
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "Verify choice",
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("Cancel").click();
  await expect(editor).toHaveValue("/pr @alice Verify choice");
  await editor.fill("");
  await switcher.click();
  await button("New draft PR").click();
  await expect(choice).toHaveValue("gh:bob");
  await page.getByLabel("Title", { exact: true }).fill("Synthetic test");
  await button("Review PR").click();
  const confirm = button("Confirm draft PR");
  await expect(confirm).toBeVisible();
  expect(calls.find((c) => c.action === "review").identity).toBe("gh:bob");
  expect(calls.some((c) => c.action === "create")).toBeFalsy();
  await confirm.click();
  await expect(page.getByRole("link", { name: /lab\/demo #47/ })).toBeVisible();
  expect(calls.at(-1)).toEqual({ action: "create", ticket: "fixture-review" });
});

test("credential center reuses gh logins, selects an SSH fingerprint and routes a reviewed push", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/projects", { data: { path: "." } })
  ).json();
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
  const fingerprint = "SHA256:" + "x".repeat(43);
  await page.route("**/api/github", (route) => {
    const data = route.request().postDataJSON();
    calls.push(data);
    const json = {
      context: {
        project: project.id,
        repo: "baai-lab/demo",
        branch: "feat/demo",
        sha: "a".repeat(40),
        author: "Author",
      },
      accounts: { accounts: [] },
      discover: {
        accounts: ["alice", "bob"].map((login) => ({
          login,
          name: "GitHub CLI",
          id: "gh:" + login,
        })),
      },
      keys: { keys: [fingerprint] },
      browse: {
        links: [
          {
            label: "Build · success",
            url: "https://github.com/baai-lab/demo/actions/runs/17",
          },
        ],
      },
      reviewPush: { ticket: "review", login: "bob" },
      push: { login: "bob" },
    }[data.action];
    return route.fulfill({ json });
  });
  await page.goto("/#model");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Workspace settings").click();
  await button("Credentials").click();
  await page
    .locator("summary")
    .filter({ hasText: "Accounts and routing" })
    .click();
  await button("Check GitHub CLI accounts").click();
  await button("List ssh-agent keys").click();
  await page
    .getByLabel("SSH key for Git push")
    .nth(1)
    .selectOption(fingerprint);
  await page.getByLabel("Repository pattern").fill("github.com/BAAI-*/**");
  await page.getByLabel("Rule account").selectOption("gh:bob");
  await button("Save rule").click();
  await expect(page.getByText(/baai-\*\/\* → @bob/)).toBeVisible();
  await button("Close credentials").click();
  await page.keyboard.press("Escape");
  const agent = button("FlagQAI Agent");
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  await button("Source control").click();
  await button("GitHub").click();
  await expect(
    page.getByRole("combobox", { name: "GitHub account" }),
  ).toHaveValue("gh:bob");
  await page.getByLabel("Binding scope").selectOption("branch");
  await button("Bind identity").click();
  await expect(button("Unbind")).toBeVisible();
  await button("CI").click();
  await expect(
    page.getByRole("link", { name: "Build · success" }),
  ).toBeVisible();
  await button("Review push").click();
  await expect(button("Confirm push")).toBeVisible();
  expect(calls.find((c) => c.action === "reviewPush")).toMatchObject({
    identity: "gh:bob",
    fingerprint,
  });
  expect(calls.some((c) => c.action === "push")).toBe(false);
  await button("Confirm push").click();
  await expect(page.getByText("Pushed as @bob")).toBeVisible();
  expect(calls.at(-1)).toEqual({ action: "push", ticket: "review" });
});

test("toolbar manages accounts without a repository while the composer stays clean", async ({
  page,
}) => {
  await page.goto("/#model");
  const agent = page.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  await expect(
    page.getByRole("textbox", { name: "Message FlagQAI", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "GitHub account", exact: true }),
  ).toHaveCount(0);
  const toolbar = page.getByRole("button", {
    name: "GitHub accounts",
    exact: true,
  });
  for (const width of [750, 370]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(toolbar).toHaveText("GitHub accounts");
    await expect(toolbar).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("button", { name: "Workspace settings" }),
    ).toBeInViewport({ ratio: 1 });
    expect(
      await toolbar
        .locator("span")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  }
  await toolbar.click();
  await expect(page.getByText(/Default GitHub account/)).toBeVisible();
  await page.getByRole("button", { name: "Add or manage accounts" }).click();
  await expect(
    page.getByRole("dialog").getByLabel("Filter by category"),
  ).toHaveValue("git");
  await page.getByRole("button", { name: "Close credentials" }).click();
  await agent.click();
  await expect(toolbar).toHaveCount(0);
});

test("browser default persists and a repository override can be cleared", async ({
  page,
  request,
}) => {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const toolbar = button("GitHub accounts");
  const accounts = ["alice", "bob"].map((login) => ({
    id: "gh:" + login,
    name: "GitHub CLI",
    login,
  }));
  const project = await (
    await request.post("/api/projects", { data: { path: "." } })
  ).json();
  const actions = [];
  await page.route("**/api/github", (route) => {
    const { action } = route.request().postDataJSON();
    actions.push(action);
    return route.fulfill({
      json: {
        accounts: { accounts: [] },
        discover: { accounts },
        context: {
          project: project.id,
          repo: "lab/demo",
          branch: "feature/ui",
          sha: "a".repeat(40),
          author: "Author",
        },
      }[action],
    });
  });
  const openAgent = async () => {
    const agent = button("FlagQAI Agent");
    if ((await agent.getAttribute("aria-expanded")) === "false")
      await agent.click();
  };
  await page.goto("/#model");
  await openAgent();
  await toolbar.click();
  await button("Check GitHub CLI accounts").click();
  await button("@alice · GitHub CLI").click();
  await expect(toolbar).toContainText("@alice");
  await page.reload();
  await openAgent();
  await expect(toolbar).toContainText("@alice");
  await toolbar.click();
  await expect(button("@alice · GitHub CLI")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("@bob · GitHub CLI").click();
  await expect(toolbar).toContainText("@bob");
  await page.evaluate(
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
  await page.reload();
  await openAgent();
  await expect(toolbar).toContainText("@bob");
  await toolbar.click();
  await button("@alice · GitHub CLI").click();
  await toolbar.click();
  await button("Set @alice as repository default").click();
  await page.reload();
  await openAgent();
  await expect(toolbar).toContainText("@alice");
  await toolbar.click();
  await button("Clear repository default · @alice").click();
  await expect(toolbar).toContainText("@bob");
  expect(
    actions.every((a) => ["accounts", "discover", "context"].includes(a)),
  ).toBe(true);
});

test("GitHub stays next to the Agent title and outside the workspace header", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const login = "engineering-workspace-administrator";
    const profile = {
      id: "gh:" + login,
      login,
      name: "GitHub CLI",
    };
    localStorage.setItem("fq.github.profiles.v1", JSON.stringify([profile]));
    localStorage.setItem("fq.github.default.v1", JSON.stringify(profile));
  });
  await page.goto("/#model");
  const header = page.locator(".fq-header");
  const agent = page.getByRole("button", {
    name: "FlagQAI Agent",
    exact: true,
  });
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  await expect(
    header.getByRole("button", { name: "GitHub accounts" }),
  ).toHaveCount(0);
  const identity = page.locator(".fq-agent-identity");
  await expect(
    identity.getByRole("button", { name: "GitHub accounts" }),
  ).toContainText("@engineering-workspace-administrator");
  for (const width of [
    1498, 1250, 1181, 1100, 1041, 960, 861, 800, 750, 720, 520, 458, 370,
  ]) {
    await page.setViewportSize({ width, height: 850 });
    if (width === 750) {
      const tools = page.locator(".fq-agent-header > button");
      await expect.poll(() => tools.evaluateAll(items =>
        new Set(items.filter(el => el.offsetWidth).map(el => el.offsetTop)).size
      )).toBe(1);
    }
    await expect
      .poll(
        () =>
          identity.evaluate((el) => {
            const title = el
              .querySelector(":scope > span")
              .getBoundingClientRect();
            const account = el.querySelector("button").getBoundingClientRect();
            const panel = el.parentElement.getBoundingClientRect();
            return (
              account.width >= 64 &&
              account.left >= title.right &&
              account.right <= panel.right &&
              account.top <= title.bottom &&
              account.bottom >= title.top
            );
          }),
        {
          message: "Account fits beside title at " + width + "px",
          timeout: 1800,
        },
      )
      .toBe(true);
    await expect
      .poll(
        () =>
          header.evaluate((root) => {
            const items = [
              ...root.querySelectorAll(
                ":scope > a, .fq-project-switch summary, .fq-header-tools button, .fq-header-tools summary, .fq-flagos",
              ),
            ]
              .map((el) => el.getBoundingClientRect())
              .filter(
                (r) =>
                  r.width &&
                  r.height &&
                  r.top < root.getBoundingClientRect().bottom,
              )
              .sort((a, b) => a.x - b.x);
            return items.every(
              (r, i) =>
                r.left >= 0 &&
                r.right <= innerWidth &&
                (!i || r.left >= items[i - 1].right - 0.5),
            );
          }),
        { message: "Header fits at " + width + "px", timeout: 1800 },
      )
      .toBe(true);
  }
});
