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

import { matchRule, normalizeRule } from "../src/state/github-identity.ts";
test("owner prefixes are anchored, exact repositories win, and rules never leave github.com", () => {
  const rules = {
    "github.com/baai-*/**": users[0],
    "github.com/baai-lab/*": users[1],
    "github.com/baai-lab/x": users[2],
  };
  assert.equal(matchRule("BAAI-lab/x", rules), users[2]);
  assert.equal(matchRule("baai-lab/y", rules), users[1]);
  assert.equal(matchRule("baai-dev/y", rules), users[0]);
  assert.equal(matchRule("not-baai-dev/x", rules), undefined);
  for (const p of [
    "evilgithub.com/flagos-ai/*",
    "gitlab.com/user/*",
    "github.com/../x",
    "github.com/o/..",
    "github.com/o/r/other",
  ])
    assert.throws(() => normalizeRule(p));
});
test("scoped defaults cannot override specific unavailable identities", () => {
  const [project, repository, pattern, organization, global] = users;
  const saved = { project, repository, pattern, organization, global };
  for (const [scope, account] of Object.entries({ ...saved })) {
    assert.equal(route(users, saved).account, account);
    assert.equal(
      route(
        users.filter((a) => a !== account),
        saved,
      ).account,
      undefined,
    );
    delete saved[scope];
  }
});

test("one available account is implicit only without a conflicting route", () => {
  const [a, b] = users;
  assert.equal(route([a], {}).account, a);
  assert.equal(route([a], { repository: b }).account, undefined);
  assert.equal(route([a], {}, "two").account, undefined);
  assert.equal(route([a, b], {}).account, undefined);
});

import { accountForAlias } from "../src/state/github-identity.ts";
test("Chinese PR requests require an unambiguous available account alias", () => {
  const intent = pullIntent("用工作账号提交 PR");
  assert.equal(intent.alias, "工作");
  const aliases = [{ ...users[1], alias: "工作" }];
  assert.equal(accountForAlias(intent.alias, aliases, users), users[1]);
  assert.equal(accountForAlias(intent.alias, aliases, [users[0]]), undefined);
  aliases.push({ ...users[2], alias: "工作账号" });
  assert.equal(accountForAlias(intent.alias, aliases, users), undefined);
  assert.equal(pullIntent("不要用工作账号提交 PR"), undefined);
  assert.match(githubContext("修复当前项目的 CI", "one"), /@one/);
});
