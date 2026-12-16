import { test } from "node:test";
import assert from "node:assert/strict";
import {
  route,
  pullIntent,
  bindingKeys,
} from "../src/state/github-identity.ts";
const users = ["one", "two", "three", "four", "five", "six"].map((login) => ({
  id: "gh:" + login,
  login,
  name: "GitHub CLI",
}));
test("same repository has isolated task, PR, session, branch and default identities", () => {
  const [task, pr, session, branch, repository, explicit] = users;
  const choices = { task, pr, session, branch, repository };
  assert.equal(route(users, choices, "SIX").account, explicit);
  for (const scope of ["task", "pr", "session", "branch", "repository"]) {
    assert.deepEqual(route(users, choices), {
      account: choices[scope],
      reason: scope,
    });
    delete choices[scope];
  }
  assert.equal(route(users, choices).account, undefined);
});
test("missing or conflicting logins never silently fall back", () => {
  const [task, repository] = users;
  assert.equal(route([repository], { task, repository }).account, undefined);
  assert.equal(route(users, { repository }, "unknown").account, undefined);
  assert.equal(
    route([...users, { ...task, id: "pat:A" }], { repository }, "one").account,
    undefined,
  );
});
test("binding keys isolate chats, projects and target repositories", () => {
  const r = { repo: "org/project", branch: "dev", project: "123" };
  const a = bindingKeys(r, "a", "7"),
    b = bindingKeys(r, "b", "7");
  assert.notEqual(a.task, b.task);
  assert.notEqual(a.session, b.session);
  assert.equal(a.branch, b.branch);
  assert.equal(a.pr, b.pr);
  assert.notEqual(a.pr, bindingKeys({ ...r, repo: "org/other" }, "a", "7").pr);
  assert.notEqual(
    a.branch,
    bindingKeys({ ...r, branch: "main" }, "a", "7").branch,
  );
});
test("recognize explicit user requests only, without guessing from PR prose", () => {
  assert.deepEqual(pullIntent("/pr @personal Fix layout"), {
    login: "personal",
    title: "Fix layout",
  });
  for (const input of [
    "用 personal 提这个 PR",
    "请用 @personal 创建一个 PR",
    "open a PR as personal",
  ])
    assert.equal(pullIntent(input)?.login, "personal");
  for (const input of [
    "解释一下这个 PR",
    "不要提PR",
    "review #12 by @someone",
    "print('open a PR')",
  ])
    assert.equal(pullIntent(input), undefined);
});
import { githubContext } from "../src/state/github-identity.ts";
test("only PR-related messages receive a constrained login hint", () => {
  assert.equal(githubContext("Compile this circuit", "alice"), "");
  assert.match(githubContext("修复 #42 的 CI", "alice"), /@alice/);
  assert.doesNotMatch(githubContext("Review this PR", "alice\nforge"), /forge/);
});
