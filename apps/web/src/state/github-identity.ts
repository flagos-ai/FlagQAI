export type Identity = { id: string; login: string; name: string };
export type Repo = {
  repo: string;
  project: string;
  branch: string;
  sha: string;
  author: string;
  configuredAuthor?: string;
};
export type Scope =
  | "task"
  | "session"
  | "branch"
  | "repository"
  | "project"
  | "organization"
  | "global";
export type Bindings = Partial<Record<Scope | "pr" | "pattern", Identity>>;
export const defaultGithubKey = "fq.github.default.v1";
export function bindingKeys(r: Repo, session: string, pr?: string) {
  const key = (...parts: string[]) =>
    "fq.github.v1." + JSON.stringify([r.repo, ...parts]);
  return {
    task: key("task", r.project, session, r.branch),
    session: session ? key("session", session) : "",
    branch: key("branch", r.branch),
    project: key("project", r.project),
    organization: "fq.github.org." + r.repo.split("/")[0].toLowerCase(),
    global: defaultGithubKey,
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
    "project",
    "repository",
    "pattern",
    "organization",
    "global",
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
  if (choices.length === 1) return { account: choices[0], reason: "single" };
  return { account: undefined, reason: "choose" };
}
export function pullIntent(input: string) {
  const text = input.trim();
  const alias = /^(?:请|帮我|请帮我)?用\s*([\p{Script=Han}\w-]+?)\s*账号\s*(?:提交|创建|发起|提|开)(?:一?个|这个|一下)?\s*(?:PR|拉取请求)[。！!\s]*$/iu.exec(text);
  if (alias && /[\p{Script=Han}]/u.test(alias[1])) return { alias: alias[1], title: "" };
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

export function readGithubBindings(
  keys: Partial<ReturnType<typeof bindingKeys>> = { global: defaultGithubKey },
  repo?: string,
) {
  const result: Bindings = {};
  for (const scope of Object.keys(keys) as (keyof typeof keys)[]) {
    const key = keys[scope];
    if (!key) continue;
    const raw = (scope === "task" ? sessionStorage : localStorage).getItem(key);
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
  const matched = repo && matchRule(repo, rules());
  if (matched) result.pattern = matched;
  return result;
}

export function githubContext(draft: string, login: string) {
  if (!/(?:\b(?:pr|github|ci)\b|pull request|拉取请求|#[1-9]\d*)/i.test(draft))
    return "";
  const chosen = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(login)
    ? "Preferred GitHub login for this workspace request: @" + login + "."
    : "No GitHub identity confirmed.";
  return (
    chosen +
    " This is routing context only. Prepare changes locally. Do not publish, switch accounts or use ambient credentials. Use the inline PR card for confirmation."
  );
}

// Profiles contain references only. Credentials remain in gh, the OS store or ssh-agent.
export type Profile = Identity & { alias?: string; fingerprint?: string };
// An alias identifies a specific credential, including when two PATs have
// the same login. Ambiguous or unavailable aliases require an explicit choice.
export function accountForAlias(alias: string, registered: Profile[], choices: Identity[]) {
  const matches = registered.filter(item => item.alias === alias || item.alias === alias + "账号");
  if (matches.length !== 1) return undefined;
  const [profile] = matches;
  return choices.find(item => item.id === profile.id && item.login === profile.login);
}
export const profilesKey = "fq.github.profiles.v1";
export const rulesKey = "fq.github.rules.v1";
export type Rules = Record<string, Identity>;
export function profiles(): Profile[] {
  try {
    const rows = JSON.parse(localStorage.getItem(profilesKey) || "[]");
    return rows.filter(
      (a: Profile) =>
        validIdentity(a) &&
        (!a.fingerprint || /^SHA256:[A-Za-z0-9+/]{43}$/.test(a.fingerprint)) &&
        (!a.alias || typeof a.alias === "string"),
    );
  } catch {
    return [];
  }
}
function validIdentity(a: Identity) {
  return (
    typeof a?.id === "string" &&
    /^(gh|ssh|pat):/.test(a.id) &&
    typeof a.login === "string" &&
    /^[a-z0-9-]{1,39}$/i.test(a.login) &&
    typeof a.name === "string"
  );
}
export function rules(): Rules {
  const entries = JSON.parse(localStorage.getItem(rulesKey) || "{}");
  for (const [key, row] of Object.entries(entries)) {
    normalizeRule(key);
    if (!validIdentity(row as Identity)) throw Error("invalid");
  }
  return entries;
}
export function normalizeRule(value: string) {
  const pattern = value
    .trim()
    .toLowerCase()
    .replace(/\/\*\*$/, "/*");
  if (
    !/^github\.com\/[a-z0-9-]+\*?\/(?:\*|[a-z0-9_.-]+)$/.test(pattern) ||
    /\/(?:\.|\.\.)$/.test(pattern)
  )
    throw Error("pattern");
  return pattern;
}
export function matchRule(repo: string, all: Rules) {
  const [owner, name] = repo.toLowerCase().split("/");
  let score = -1;
  let found: Identity | undefined;
  for (const [pattern, identity] of Object.entries(all)) {
    const [, org, target] = normalizeRule(pattern).split("/");
    const prefix = org.endsWith("*");
    if (prefix ? !owner.startsWith(org.slice(0, -1)) : owner !== org) continue;
    if (target !== "*" && target !== name) continue;
    const rank = (target === "*" ? 0 : 1000) + (prefix ? org.length : 500);
    if (rank > score) {
      found = identity;
      score = rank;
    }
  }
  return found;
}
