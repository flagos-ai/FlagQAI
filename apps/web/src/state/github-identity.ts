export type Identity = { id: string; login: string; name: string };
export type Repo = {
  repo: string;
  project: string;
  branch: string;
  sha: string;
  author: string;
};
export type Scope = "task" | "session" | "branch" | "repository";
export type Bindings = Partial<Record<Scope | "pr", Identity>>;
export function bindingKeys(r: Repo, session: string, pr?: string) {
  const key = (...parts: string[]) =>
    "fq.github.v1." + JSON.stringify([r.repo, ...parts]);
  return {
    task: key("task", r.project, session, r.branch),
    session: session ? key("session", session) : "",
    branch: key("branch", r.branch),
    repository: key("repository"),
    pr: pr ? key("pr", pr) : "",
  };
}
export function route(choices: Identity[], saved: Bindings, explicit?: string) {
  if (explicit) {
    const matches = choices.filter(
      (a) => a.login.toLowerCase() === explicit.toLowerCase(),
    );
    return {
      account: matches.length === 1 ? matches[0] : undefined,
      reason: "explicit",
    };
  }
  for (const reason of [
    "task",
    "pr",
    "session",
    "branch",
    "repository",
  ] as const) {
    const preferred = saved[reason];
    if (preferred)
      return {
        account: choices.find(
          (a) =>
            a.id === preferred.id &&
            a.login.toLowerCase() === preferred.login.toLowerCase(),
        ),
        reason,
      };
  }
  return { account: undefined, reason: "choose" };
}
export function pullIntent(input: string) {
  const text = input.trim();
  const command = /^\/pr(?:\s+@([a-zA-Z0-9-]+))?(?:\s+(.+))?$/i.exec(text);
  if (command) return { login: command[1], title: command[2] ?? "" };
  if (
    !/^(?:请|帮我|请帮我)?(?:用\s*@?[\w-]+\s*(?:账号)?\s*)?(?:提(?:交)?|创建|发起|开)(?:一?个|这个|一下)?\s*(?:PR|拉取请求)[。！!\s]*$/i.test(
      text,
    ) &&
    !/^(?:please )?(?:create|open|submit) (?:a |the )?(?:pr|pull request)(?: (?:using|as) @?[\w-]+)?[.!]?$/i.test(
      text,
    )
  )
    return;
  return {
    login: /(?:用\s*|(?:using|as)\s+)@?([\w-]+)/i.exec(text)?.[1],
    title: "",
  };
}

export function readGithubBindings(keys: ReturnType<typeof bindingKeys>) {
  const result: Bindings = {};
  for (const scope of Object.keys(keys) as (keyof Bindings)[]) {
    if (!keys[scope]) continue;
    const raw = (scope === "task" ? sessionStorage : localStorage).getItem(
      keys[scope],
    );
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        typeof parsed?.id !== "string" ||
        typeof parsed?.login !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(parsed.login)
      )
        throw Error("invalid");
      result[scope] = parsed;
    }
  }
  return result;
}

export function githubContext(draft: string, login: string) {
  if (!/(?:\b(?:pr|github)\b|pull request|拉取请求|#[1-9]\d*)/i.test(draft))
    return "";
  const chosen = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(login)
    ? "Preferred GitHub login for this workspace request: @" + login + "."
    : "No GitHub identity confirmed.";
  return (
    chosen +
    " This is routing context only. Prepare changes locally. Do not publish, switch accounts or use ambient credentials. Use the GitHub identity dialog for PR confirmation."
  );
}
