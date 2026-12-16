import { githubRequest as call } from "../api/github";
import { useState, useEffect } from "react";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { useLocale } from "./Locale";
import {
  readGithubBindings as read,
  bindingKeys,
  profiles,
  profilesKey,
  route,
  type Bindings,
  type Identity,
  type Repo,
  type Scope,
} from "../state/github-identity.ts";
import "./credentials.css";

type Intent = { login?: string; title: string; pr?: string };
type Props = {
  session: string;
  project?: string;
  intent: Intent;
  close: () => void;
  onChange: (login: string) => void;
};
export function GitHubIdentity({
  session,
  project,
  intent,
  close,
  onChange,
}: Props) {
  const { chinese } = useLocale();
  const t = (en: string, zh: string) => (chinese ? zh : en);
  const scopes = {
    task: t("Next PR", "下一次 PR"),
    session: t("This chat", "当前会话"),
    branch: t("This branch", "当前分支"),
    project: t("This project", "当前项目"),
    organization: t("This organization", "当前组织"),
    global: t("GitHub.com default", "GitHub.com 全局默认"),
    repository: t("Repository default", "仓库默认"),
  };
  const [scope, setScope] = useState<Scope>("task");
  const [repo, setRepo] = useState<Repo>();
  const [accounts, setAccounts] = useState<Identity[]>([]);
  const [picked, pick] = useState<string>();
  const [bindings, bind] = useState<Bindings>({});
  const [title, setTitle] = useState(intent.title);
  const [body, setBody] = useState("");
  const [base, setBase] = useState("main");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [review, setReview] = useState<{ ticket: string; login: string }>();
  const [created, done] = useState<number>();
  const [storeWarning, warn] = useState(false);
  const [loaded, load] = useState(false);
  const [checked, check] = useState(false);
  const keys = repo && bindingKeys(repo, session, intent.pr);
  const registered = profiles();
  const choices = [
    ...accounts,
    ...registered.filter(
      (a) =>
        a.id.startsWith("ssh:") ||
        (!checked &&
          a.id.startsWith("gh:") &&
          !accounts.some((b) => a.id === b.id)),
    ),
  ];
  const automatic = route(choices, bindings, intent.login);
  const selected =
    picked === undefined
      ? automatic.account
      : choices.find((a) => a.id === picked);
  const profile = registered.find(
    (a) => a.id === selected?.id && a.login === selected.login,
  );
  const sshOnly = selected?.id.startsWith("ssh:");
  const mismatch = !!(
    intent.login &&
    selected &&
    intent.login.toLowerCase() !== selected.login.toLowerCase()
  );
  const [push, setPush] = useState<{ ticket: string; login: string }>();
  const [pushed, setPushed] = useState("");
  const [links, setLinks] = useState<{ label: string; url: string }[]>([]);
  const errors: Record<string, string> = {
    origin: t(
      "Use a GitHub.com origin without embedded credentials.",
      "请使用不含凭证的 GitHub.com origin 地址。",
    ),
    branch: t(
      "Check out a branch with a commit first.",
      "请先切换到有提交的分支。",
    ),
    auth: t(
      "Check this login and its repository permissions.",
      "请检查所选账号的登录状态和仓库权限。",
    ),
    mismatch: t(
      "GitHub returned a different identity. Stopped.",
      "实际登录身份不符，操作已停止。",
    ),
    unpublished: t(
      "Push this exact commit first.",
      "请先将当前提交推送到同名分支。",
    ),
    changed: t(
      "Project changed. Reopen the review.",
      "项目已变化，请重新打开确认窗口。",
    ),
    expired: t("Review expired. Verify again.", "确认已过期，请重新核验。"),
    github: t(
      "Check repository access and the published branch.",
      "请检查仓库权限及远程分支。",
    ),
    ssh: t(
      "Check the SSH agent, key and trusted GitHub host key.",
      "请检查 SSH 代理、公钥及 GitHub 主机信任。",
    ),
    push: t(
      "Check the remote branch before retrying. No force push was attempted.",
      "请先检查远程分支状态。未尝试强制推送。",
    ),
    uncertain: t(
      "Check GitHub before retrying. The PR may already exist.",
      "请先到 GitHub 检查，PR 可能已经创建。",
    ),
    invalid: t("Check the title and target branch.", "请检查标题及目标分支。"),
  };
  const report = (e: unknown) =>
    fail(
      errors[(e as Error).message] ||
        t(
          "Cannot complete this operation. Check the project, GitHub CLI and local service.",
          "无法完成操作，请检查项目、GitHub CLI 和本地服务。",
        ),
    );
  useEffect(() => {
    let current = true;
    if (project)
      call<Repo>("context", { project })
        .then((result) => {
          if (current) {
            setRepo(result);
            bind(read(bindingKeys(result, session, intent.pr), result.repo));
          }
        })
        .catch((e) => {
          if (current) report(e);
        });
    call<{ accounts: Identity[] }>("accounts")
      .then((result) => {
        if (current) setAccounts(result.accounts);
      })
      .catch(() => {
        if (current) warn(true);
      })
      .finally(() => {
        if (current) load(true);
      });
    return () => {
      current = false;
    };
  }, [project, session]);
  async function discover() {
    setLinks([]);
    setPushed("");
    wait(true);
    fail("");
    try {
      const result = await call<{ accounts: Identity[] }>("discover");
      setAccounts((old) => [
        ...old.filter((a) => !a.id.startsWith("gh:")),
        ...result.accounts,
      ]);
      check(true);
      localStorage.setItem(
        profilesKey,
        JSON.stringify([
          ...registered.filter((a) => !a.id.startsWith("gh:")),
          ...result.accounts.map((a) => ({
            ...registered.find((b) => a.id === b.id),
            ...a,
          })),
        ]),
      );
      if (!result.accounts.length)
        fail(
          t(
            "No authenticated GitHub CLI accounts.",
            "未检测到已登录的 GitHub CLI 账号。",
          ),
        );
    } catch (e) {
      report(e);
    } finally {
      wait(false);
    }
  }
  function remember(remove = false) {
    setLinks([]);
    setPushed("");
    if (!keys || !keys[scope] || (!selected && !remove)) return;
    try {
      const store = scope === "task" ? sessionStorage : localStorage;
      if (remove) store.removeItem(keys[scope]);
      else
        store.setItem(
          keys[scope],
          JSON.stringify({
            id: selected!.id,
            login: selected!.login,
            name: selected!.name,
          }),
        );
      const updated = read(keys, repo!.repo);
      bind(updated);
      pick(undefined);
      fail("");
      onChange(route(choices, updated).account?.login ?? "");
    } catch (e) {
      report(e);
    }
  }
  async function remote(action: string) {
    if (!repo || !selected || busy || mismatch) return;
    wait(true);
    fail("");
    setPushed("");
    setLinks([]);
    try {
      if (action === "push") {
        const result = await call<{ login: string }>("push", {
          ticket: push!.ticket,
        });
        setPushed(result.login);
        setPush(undefined);
      } else if (action === "reviewPush") {
        setPush(
          await call<{ login: string; ticket: string }>(action, {
            project,
            context: repo,
            identity: selected.id,
            fingerprint: profile?.fingerprint || undefined,
          }),
        );
      } else {
        const result = await call<{ links: { label: string; url: string }[] }>(
          "browse",
          { project, context: repo, identity: selected.id, kind: action },
        );
        setLinks(result.links);
        if (!result.links.length) fail(t("No entries.", "暂无记录。"));
      }
    } catch (e) {
      setPush(undefined);
      report(e);
    } finally {
      wait(false);
    }
  }
  async function submit() {
    if (!repo || !selected || !keys || busy) return;
    wait(true);
    fail("");
    try {
      if (!review) {
        const plan = await call<{ ticket: string; login: string }>("review", {
          project,
          context: repo,
          identity: selected.id,
          base,
          title,
          body,
        });
        setReview(plan);
      } else {
        const result = await call<{ number: number }>("create", {
          ticket: review.ticket,
        });
        done(result.number);
        try {
          localStorage.setItem(
            bindingKeys(repo, session, String(result.number)).pr,
            JSON.stringify(selected),
          );
          sessionStorage.removeItem(keys.task);
          onChange("");
        } catch {
          fail(
            t(
              "Created, but the browser could not save the binding.",
              "已创建，但浏览器无法记录身份。",
            ),
          );
        }
      }
    } catch (e) {
      setReview(undefined);
      report(e);
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      className="fq-pref-dialog fq-credentials"
      label={t("GitHub identity", "GitHub 身份")}
      layout="flush"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <header>
        <h2>{t("GitHub identity", "GitHub 身份")}</h2>
        <CloseButton
          label={t("Close", "关闭")}
          onClick={() => {
            if (!busy) close();
          }}
        />
      </header>
      <div className="fq-pref-body">
        <fieldset disabled={busy}>
          {error && <p role="alert">{error}</p>}
          {created ? (
            <a
              target="_blank"
              rel="noreferrer"
              href={"https://github.com/" + repo!.repo + "/pull/" + created}
            >
              {repo!.repo} #{created} · @{review?.login}
            </a>
          ) : (
            <>
              {repo ? (
                <section>
                  <strong>{repo.repo}</strong>
                  <p>
                    {repo.branch} · {repo.sha.slice(0, 10)}
                  </p>
                  <p>
                    {t("Last commit author", "最近一次提交作者")} ·{" "}
                    {repo.author}
                  </p>
                  {repo.configuredAuthor && (
                    <p>
                      {t("Git configuration", "Git 提交配置")} ·{" "}
                      {repo.configuredAuthor}
                    </p>
                  )}
                </section>
              ) : (
                <p>
                  {project
                    ? t(
                        "Requires a local GitHub project.",
                        "需要本地 GitHub 项目。",
                      )
                    : t(
                        "Open a local GitHub project to bind an identity or create a PR.",
                        "打开本地 GitHub 项目后可绑定身份或创建 PR。",
                      )}
                </p>
              )}
              {push ? (
                <section>
                  <strong>
                    {t("Push to GitHub as", "推送到 GitHub，使用账号")} @
                    {push.login}
                  </strong>
                  <p>
                    {repo?.repo} · {repo?.sha.slice(0, 10)} → refs/heads/
                    {repo?.branch}
                  </p>
                  <p>{profile?.fingerprint || selected?.name}</p>
                  <footer>
                    <button onClick={() => setPush(undefined)}>
                      {t("Back", "返回")}
                    </button>
                    <button className="primary" onClick={() => remote("push")}>
                      {t("Confirm push", "确认推送")}
                    </button>
                  </footer>
                </section>
              ) : review ? (
                <>
                  <strong>
                    {t("Create draft PR as", "创建草稿 PR，使用账号")} @
                    {review.login}
                  </strong>
                  <p>
                    {repo?.branch} → {base}
                  </p>
                  <strong>{title}</strong>
                  <p style={{ whiteSpace: "pre-wrap" }}>{body}</p>
                  <p>
                    {t(
                      "This publishes the title and description to GitHub. No Git push or account switch.",
                      "将标题和说明发布到 GitHub。不推送代码或切换全局账号。",
                    )}
                  </p>
                  <footer>
                    <button onClick={() => setReview(undefined)}>
                      {t("Back", "返回")}
                    </button>
                    <button className="primary" onClick={submit}>
                      {t("Confirm draft PR", "确认创建草稿 PR")}
                    </button>
                  </footer>
                </>
              ) : (
                <>
                  <button disabled={!loaded} onClick={discover}>
                    {t(
                      "Check GitHub CLI accounts",
                      "检测 GitHub CLI 已登录账号",
                    )}
                  </button>
                  <p>
                    {t(
                      "Checks GitHub.com on request. You can also add GitHub PATs in Credentials → System keychain.",
                      "点击检测会访问 GitHub.com。也可以在「凭证管理 → 系统钥匙串」添加 GitHub PAT。",
                    )}
                  </p>
                  {storeWarning && (
                    <p>
                      {t("System keychain unavailable.", "系统钥匙串不可用。")}
                    </p>
                  )}
                  {intent.login && (
                    <p>
                      {t("Requested", "指令指定")} · @{intent.login}
                    </p>
                  )}
                  <label>
                    {t("PR account", "PR 账号")}
                    <select
                      value={selected?.id ?? ""}
                      onChange={(e) => {
                        pick(e.target.value);
                        setLinks([]);
                        setPushed("");
                        fail("");
                      }}
                    >
                      <option value="">
                        {t("Choose an account", "请选择账号")}
                      </option>
                      {choices.map((a) => (
                        <option key={a.id} value={a.id}>
                          @{a.login} ·{" "}
                          {registered.find((b) => b.id === a.id)?.alias}{" "}
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {picked === undefined && automatic.reason !== "choose" && (
                    <p>
                      {automatic.reason === "explicit"
                        ? t("This request", "本次指令")
                        : automatic.reason === "pr"
                          ? "PR #" + intent.pr
                          : automatic.reason === "pattern"
                            ? t("Repository rule", "仓库规则")
                            : scopes[automatic.reason as Scope]}{" "}
                      ·{" "}
                      {selected
                        ? "@" + selected.login
                        : t(
                            "Unavailable or ambiguous. Choose explicitly.",
                            "身份不可用或存在歧义，请手动选择。",
                          )}
                    </p>
                  )}
                  {intent.login &&
                    selected &&
                    intent.login.toLowerCase() !==
                      selected.login.toLowerCase() && (
                      <p role="alert">
                        {t(
                          "The selected login differs from the request.",
                          "当前账号与指令不一致，请重新选择。",
                        )}
                      </p>
                    )}
                  {repo && (
                    <>
                      <label>
                        {t("Binding scope", "绑定范围")}
                        <select
                          value={scope}
                          onChange={(e) => setScope(e.target.value as Scope)}
                        >
                          {(Object.keys(scopes) as Scope[]).map((s) => (
                            <option key={s} value={s} disabled={!keys?.[s]}>
                              {scopes[s]}
                              {bindings[s] ? " · @" + bindings[s]!.login : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      <footer>
                        {bindings[scope] && (
                          <button onClick={() => remember(true)}>
                            {t("Unbind", "解除绑定")}
                          </button>
                        )}
                        <button
                          disabled={
                            !selected ||
                            !keys?.[scope] ||
                            !!(
                              intent.login &&
                              intent.login.toLowerCase() !==
                                selected.login.toLowerCase()
                            )
                          }
                          onClick={() => remember()}
                        >
                          {t("Bind identity", "绑定身份")}
                        </button>
                      </footer>
                      {selected && !mismatch && (
                        <section>
                          <strong>GitHub · @{selected.login}</strong>
                          <p>{profile?.fingerprint || selected.name}</p>
                          <button
                            disabled={sshOnly && !profile?.fingerprint}
                            onClick={() => remote("reviewPush")}
                          >
                            {t("Review push", "核验推送")}
                          </button>
                          {pushed === selected.login && (
                            <p>
                              {t("Pushed as", "推送成功")} @{pushed}
                            </p>
                          )}
                          {!sshOnly && (
                            <div className="options">
                              {["PR", "CI", "Issues", "Releases"].map(
                                (kind) => (
                                  <button
                                    key={kind}
                                    onClick={() => remote(kind)}
                                  >
                                    {kind}
                                  </button>
                                ),
                              )}
                            </div>
                          )}
                          {links.map((link) => (
                            <a
                              key={link.url}
                              href={link.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {link.label}
                            </a>
                          ))}
                        </section>
                      )}
                      {sshOnly ? (
                        <p>
                          {t(
                            "Select gh or PAT for API access.",
                            "请使用 gh 或 PAT 访问 API。",
                          )}
                        </p>
                      ) : (
                        <details open={!!intent.title || !!intent.login}>
                          <summary>{t("New draft PR", "新建草稿 PR")}</summary>
                          <p>
                            {t(
                              "Same repository, already pushed branches only. Verify before publishing.",
                              "仅支持同仓库已推送的分支。发布前将核对账号和提交。",
                            )}
                          </p>
                          <label>
                            {t("Target branch", "目标分支")}
                            <input
                              value={base}
                              onChange={(e) => setBase(e.target.value)}
                            />
                          </label>
                          <label>
                            {t("Title", "标题")}
                            <input
                              maxLength={256}
                              value={title}
                              onChange={(e) => setTitle(e.target.value)}
                            />
                          </label>
                          <label>
                            {t("Description", "说明")}
                            <textarea
                              rows={4}
                              maxLength={60000}
                              value={body}
                              onChange={(e) => setBody(e.target.value)}
                            />
                          </label>
                          <button
                            className="primary"
                            disabled={
                              !selected ||
                              !title.trim() ||
                              !base ||
                              base === repo.branch ||
                              !!(
                                intent.login &&
                                intent.login.toLowerCase() !==
                                  selected.login.toLowerCase()
                              )
                            }
                            onClick={submit}
                          >
                            {t("Verify account and branch", "核验账号和分支")}
                          </button>
                        </details>
                      )}
                    </>
                  )}
                  <p>
                    {t(
                      "Shortcut: /pr @login title. Bindings select an identity and never grant shell permissions.",
                      "快捷指令 /pr @账号 标题。绑定只用于身份选择，不授予命令行权限。",
                    )}
                  </p>
                </>
              )}
            </>
          )}
        </fieldset>
      </div>
    </Modal>
  );
}
