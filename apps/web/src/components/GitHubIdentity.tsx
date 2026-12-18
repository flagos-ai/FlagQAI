import { createPortal } from "react-dom";
import { githubRequest as call } from "../api/github";
import { useState, useEffect, useRef, useId } from "react";
import { Credentials } from "./Credentials";
import { UIIcon } from "./UIIcon";
import { CloseButton } from "./CloseButton";
import { useLocale } from "./Locale";
import {
  readGithubBindings as read,
  bindingKeys,
  accountForAlias,
  defaultGithubKey,
  profiles,
  profilesKey,
  route,
  type Bindings,
  type Identity,
  type Repo,
  type Scope,
} from "../state/github-identity.ts";
import "./credentials.css";

type Intent = { login?: string; alias?: string; title: string };
type Props = {
  project: string;
  toolbarHost?: HTMLDivElement | null;
  session?: string;
  pr?: string;
  intent?: Intent;
  source?: boolean;
  onBusy?: (busy: boolean) => void;
  close?: (created: boolean) => void;
  start?: () => void;
  onChange?: (login: string) => void;
  onRepository?: (repo?: Repo) => void;
};
export function GitHubIdentity({
  toolbarHost,
  session = "",
  project,
  intent,
  pr,
  source,
  onBusy,
  close,
  start,
  onChange,
  onRepository,
}: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [manage, setManage] = useState(false);
  const [version, refresh] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [expanded, expand] = useState(false);
  const { chinese } = useLocale();
  const t = (en: string, zh: string) => (chinese ? zh : en);
  const scopes = {
    branch: t("This branch", "当前分支"),
    project: t("This project", "当前项目"),
    organization: t("This organization", "当前组织"),
    global: t("GitHub.com default", "GitHub.com 全局默认"),
    repository: t("Repository default", "仓库默认"),
  };
  const [scope, setScope] =
    useState<Exclude<Scope, "task" | "session">>("repository");
  const [repo, setRepo] = useState<Repo>();
  const [accounts, setAccounts] = useState<Identity[]>([]);
  const [picked, pick] = useState<string>();
  const [bindings, bind] = useState<Bindings>({});
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [base, setBase] = useState("main");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [review, setReview] = useState<{ ticket: string; login: string }>();
  const [created, done] = useState<number>();
  const [storeWarning, warn] = useState(false);
  const [loaded, load] = useState(false);
  const [checked, check] = useState(false);
  const keys = repo && bindingKeys(repo, session, pr);
  if (source && keys) keys.task = "";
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
  const alias = intent?.alias;
  const requested = alias ? accountForAlias(alias, registered, choices) : undefined;
  const automatic = alias
    ? { account: requested }
    : route(choices, bindings, intent?.login);
  // A single detected login is not an explicit browser default.
  const defaults = choices.filter((a) => !a.id.startsWith("ssh:"));
  const selected = !repo
    ? bindings.global
      ? route(defaults, bindings).account
      : undefined
    : picked === undefined
      ? automatic.account
      : choices.find((a) => a.id === picked);
  const profile = registered.find(
    (a) => a.id === selected?.id && a.login === selected.login,
  );
  const sshOnly = selected?.id.startsWith("ssh:");
  const mismatch = !!(alias && selected?.id !== requested?.id) || !!(
    intent?.login &&
    selected &&
    intent?.login.toLowerCase() !== selected.login.toLowerCase()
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
    onRepository?.(repo);
  }, [repo, onRepository]);
  useEffect(() => {
    if (!source && !intent)
      onChange?.(
        loaded && !unavailable ? (automatic.account?.login ?? "") : "",
      );
  }, [automatic.account?.login, loaded, source, onChange, intent, unavailable]);
  useEffect(() => {
    onBusy?.(busy);
  }, [busy, onBusy]);
  useEffect(() => {
    setTitle(intent?.title ?? "");
    setBody("");
    setBase("main");
    setReview(undefined);
    done(undefined);
    pick(undefined);
    fail("");
  }, [intent]);
  useEffect(() => {
    const update = () => refresh((v) => v + 1);
    window.addEventListener("fq-github-routes", update);
    return () => window.removeEventListener("fq-github-routes", update);
  }, []);
  useEffect(() => {
    let current = true;
    if (!project || manage || review || push) return;
    load(false);
    call<Repo>("context", { project })
      .then(async (result) => {
        if (!current) return;
        setRepo(result);
        setUnavailable(false);
        try {
          const result = await call<{ accounts: Identity[] }>("accounts");
          if (current) {
            setAccounts(result.accounts);
            warn(false);
          }
        } catch {
          if (current) {
            setAccounts([]);
            warn(true);
          }
        }
        if (current) {
          check(false);
          load(true);
        }
      })
      .catch(() => {
        if (current) {
          setRepo(undefined);
          setUnavailable(true);
        }
      });
    return () => {
      current = false;
    };
  }, [project, version, manage, !!intent]);
  useEffect(() => {
    try {
      bind(read(keys, repo?.repo));
    } catch (e) {
      report(e);
    }
  }, [repo, session, pr, version]);
  // Look up PAT metadata only when the user opens the menu or has a saved PAT.
  const needsAccounts = expanded || !!bindings.global?.id.startsWith("pat:");
  useEffect(() => {
    if (repo || manage || !needsAccounts || (project && !unavailable)) return;
    let current = true;
    call<{ accounts: Identity[] }>("accounts")
      .then(({ accounts }) => {
        if (current)
          setAccounts((old) => [
            ...old.filter((a) => a.id.startsWith("gh:")),
            ...accounts,
          ]);
      })
      .catch(() => {
        if (current)
          setAccounts((old) => old.filter((a) => a.id.startsWith("gh:")));
      });
    return () => {
      current = false;
    };
  }, [repo, manage, needsAccounts, project, unavailable, version]);
  function dismiss() {
    menu.current?.hidePopover();
    trigger.current?.focus();
  }
  function chooseDefault(account?: Identity) {
    try {
      if (account) {
        const { id, login, name } = account;
        localStorage.setItem(
          defaultGithubKey,
          JSON.stringify({ id, login, name }),
        );
      } else localStorage.removeItem(defaultGithubKey);
      bind(read());
      fail("");
      dismiss();
      window.dispatchEvent(new Event("fq-github-routes"));
    } catch (e) {
      report(e);
    }
  }
  function choose(account?: Identity, scope: "task" | "session" = "task") {
    if (!keys) return;
    try {
      sessionStorage.removeItem(keys.task);
      if (account) {
        const { id, name, login } = account;
        (scope === "task" ? sessionStorage : localStorage).setItem(
          keys[scope],
          JSON.stringify({ id, name, login }),
        );
      } else if (scope === "session") localStorage.removeItem(keys.session);
      bind(read(keys, repo!.repo));
      fail("");
      dismiss();
    } catch (e) {
      report(e);
    }
  }
  function position() {
    const box = trigger.current?.getBoundingClientRect(),
      panel = menu.current;
    if (!box || !panel) return;
    const above = box.top > window.innerHeight - box.bottom;
    panel.style.left =
      Math.max(
        8,
        Math.min(box.left, window.innerWidth - panel.offsetWidth - 8),
      ) + "px";
    panel.style.top = above ? "auto" : box.bottom + 5 + "px";
    panel.style.bottom = above
      ? window.innerHeight - box.top + 5 + "px"
      : "auto";
    panel.style.maxHeight =
      Math.min(360, (above ? box.top : window.innerHeight - box.bottom) - 14) +
      "px";
  }
  useEffect(() => {
    if (!expanded) return;
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [expanded]);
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
      if (source) window.dispatchEvent(new Event("fq-github-routes"));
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
  function remember(remove = false, target = scope) {
    setLinks([]);
    setPushed("");
    if (!keys || !keys[target] || (!selected && !remove)) return;
    try {
      const store = localStorage;
      if (remove) store.removeItem(keys[target]);
      else
        store.setItem(
          keys[target],
          JSON.stringify({
            id: selected!.id,
            login: selected!.login,
            name: selected!.name,
          }),
        );
      if (!source && !intent) {
        if (!remove && bindings.task?.id === selected?.id)
          sessionStorage.removeItem(keys.task);
        dismiss();
      }
      const updated = read(keys, repo!.repo);
      bind(updated);
      pick(undefined);
      fail("");
      window.dispatchEvent(new Event("fq-github-routes"));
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
    if (!repo || !selected || !keys || busy || mismatch || sshOnly) return;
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
          bind(read(keys, repo.repo));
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
  const management = manage && (
    <Credentials
      github
      close={() => setManage(false)}
      back={() => setManage(false)}
    />
  );
  // Both triggers share one menu, including its in-flight checks and chat bindings.
  const switchable = repo && !intent && loaded;
  const checking = !!project && !repo && !unavailable;
  const hasMenu = switchable || (!repo && !intent && !source);
  const toolbarButton = (
    <button
      type="button"
      className="fq-theme-button fq-github-toolbar"
      aria-label={t("GitHub accounts", "GitHub 账号管理")}
      title={
        switchable ? repo.repo : t("Manage GitHub accounts", "管理 GitHub 账号")
      }
      popoverTarget={hasMenu ? id : undefined}
      aria-expanded={hasMenu ? expanded : undefined}
      onClick={(event) => {
        if (hasMenu) trigger.current = event.currentTarget;
        else setManage(true);
      }}
    >
      <span>
        {hasMenu && !checking && selected ? (
          <>
            <b>GitHub · </b>@{selected.login}
          </>
        ) : (
          <>
            GitHub<b>{t(" accounts", " 账号")}</b>
          </>
        )}
      </span>
      {hasMenu && <UIIcon name="chevron" size={14} />}
    </button>
  );
  const toolbar = toolbarHost ? createPortal(toolbarButton, toolbarHost) : null;
  const label = (a: Identity) =>
    [registered.find((b) => b.id === a.id)?.alias, "@" + a.login, a.name]
      .filter(Boolean)
      .join(" · ");
  const accountButtons = (rows: Identity[], select: (a: Identity) => void) =>
    rows.map((a) => (
      <button
        key={a.id}
        aria-pressed={a.id === selected?.id}
        onClick={() => select(a)}
      >
        <span>
          {a.id === selected?.id && <UIIcon name="check" size={14} />}
        </span>
        {label(a)}
      </button>
    ));
  const manageAccounts = (
    <button
      onClick={() => {
        dismiss();
        setManage(true);
      }}
    >
      {t("Add or manage accounts", "添加或管理账号")}
    </button>
  );
  const menuProps = {
    ref: menu,
    id,
    popover: "auto" as const,
    className: "fq-gh-menu",
    onToggle: (event: React.ToggleEvent<HTMLDivElement>) => {
      const open = event.currentTarget.matches(":popover-open");
      expand(open);
      if (open) position();
    },
  };
  if (!repo) {
    if (!intent && !source)
      return (
        <>
          {toolbar}
          <div {...menuProps}>
            {checking ? (
              <small>{t("Checking repository…", "正在检查仓库…")}</small>
            ) : (
              <>
                <small>
                  {t(
                    "Default GitHub account · This browser",
                    "默认 GitHub 账号 · 当前浏览器",
                  )}
                </small>
                {accountButtons(defaults, chooseDefault)}
                {bindings.global && (
                  <button onClick={() => chooseDefault()}>
                    {t("Clear default account", "清除默认账号")}
                  </button>
                )}
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <hr />
            <button disabled={busy} onClick={discover}>
              {t("Check GitHub CLI accounts", "检测 GitHub CLI 已登录账号")}
            </button>
            {manageAccounts}
          </div>
          {management}
        </>
      );
    return (
      <div className="fq-gh-hint" role="status">
        {toolbar}
        {management}
        {unavailable
          ? t(
              "Open a GitHub repository with a committed branch.",
              "请打开含已提交分支的 GitHub 仓库。",
            )
          : t("Checking repository…", "正在检查仓库…")}
        {close && (
          <CloseButton
            label={t("Cancel", "取消")}
            onClick={() => close(false)}
          />
        )}
      </div>
    );
  }
  const connect = (
    <button onClick={() => setManage(true)}>
      {t("Manage accounts", "管理账号")}
    </button>
  );
  const detect = (
    <button disabled={busy || !loaded} onClick={discover}>
      {t("Check GitHub CLI accounts", "检测 GitHub CLI 已登录账号")}
    </button>
  );
  if (!source && !intent) {
    if (!loaded && !manage) return toolbar;
    return (
      <>
        {toolbar}
        <button
          type="button"
          className="fq-github-button"
          onClick={(event) => {
            trigger.current = event.currentTarget;
          }}
          popoverTarget={id}
          aria-expanded={expanded}
          aria-label={t("GitHub account", "GitHub 账号")}
          title={repo.repo}
        >
          {selected
            ? "GitHub · @" + selected.login
            : choices.length
              ? t("Choose GitHub account", "选择 GitHub 账号")
              : t("Connect GitHub", "连接 GitHub")}{" "}
          ▾
        </button>
        <div {...menuProps}>
          <small>
            {t("Next PR", "下一次 PR")} · {repo.repo}
          </small>
          <small>{t("Branch", "分支")} · {repo.branch}</small>
          {accountButtons(choices, choose)}
          {selected && bindings.project?.id !== selected.id && (
            <button onClick={() => remember(false, "project")}>
              {t("Set @" + selected.login + " as project default", "将 @" + selected.login + " 设为项目默认账号")}
            </button>
          )}
          {bindings.project && (
            <button onClick={() => remember(true, "project")}>
              {t("Clear project default", "清除项目默认账号")} · @{bindings.project.login}
            </button>
          )}
          {selected && bindings.repository?.id !== selected.id && (
            <button onClick={() => remember(false, "repository")}>
              {t(
                "Set @" + selected.login + " as repository default",
                "将 @" + selected.login + " 设为仓库默认账号",
              )}
            </button>
          )}
          {bindings.repository && (
            <button onClick={() => remember(true, "repository")}>
              {t("Clear repository default", "清除仓库默认账号")} · @
              {bindings.repository.login}
            </button>
          )}
          {bindings.task && (
            <button onClick={() => choose()}>
              {t("Use saved routing", "恢复默认路由")}
            </button>
          )}
          {session && selected && (
            <button onClick={() => choose(selected, "session")}>
              {t("Use for this chat", "用于当前会话")}
            </button>
          )}
          {bindings.session && (
            <button onClick={() => choose(undefined, "session")}>
              {t("Clear chat binding", "解除会话绑定")}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          {choices.length > 0 && <hr />}
          {detect}
          {manageAccounts}
          {start && choices.some((a) => !a.id.startsWith("ssh:")) && (
            <button
              onClick={() => {
                dismiss();
                start?.();
              }}
            >
              {t("New draft PR", "新建草稿 PR")}
            </button>
          )}
        </div>
        {management}
      </>
    );
  }
  const accountPicker = (
    <>
      <label>
        {source
          ? t("GitHub account", "GitHub 账号")
          : t("PR account", "PR 账号")}
        <select
          value={selected?.id ?? ""}
          onChange={(e) => {
            pick(e.target.value);
            setLinks([]);
            setPushed("");
            fail("");
          }}
        >
          <option value="">{t("Choose an account", "请选择账号")}</option>
          {choices.map((a) => (
            <option key={a.id} value={a.id}>
              {label(a)}
            </option>
          ))}
        </select>
      </label>
      {alias && !requested && (
        <small role="alert">{t("Choose a unique account alias in Credentials", "请在凭证管理中设置唯一的账号别名")} · {alias}</small>
      )}
      {intent?.login && (!selected || mismatch) && (
        <small>
          {t("Requested", "指定账号")} · @{intent.login}
        </small>
      )}
      {mismatch && (
        <p role="alert">
          {t("Choose the requested login.", "请选择指令指定的账号。")}
        </p>
      )}
      {(!choices.length || source || !selected) && (
        <div className="fq-gh-actions">
          {detect}
          {connect}
        </div>
      )}
      {storeWarning && !choices.length && (
        <small>{t("System keychain unavailable.", "系统钥匙串不可用。")}</small>
      )}
    </>
  );
  return (
    <section
      className={"fq-gh-card" + (source ? " fq-gh-source" : "")}
      aria-label={source ? "GitHub" : t("Draft PR", "草稿 PR")}
      onKeyDown={(e) => {
        if (
          close &&
          !manage &&
          e.key === "Escape" &&
          !e.nativeEvent.isComposing
        ) {
          e.stopPropagation();
          if (!busy) close(!!created);
        }
      }}
    >
      {toolbar}
      {management}
      <fieldset disabled={busy || !loaded}>
        <header>
          <strong>
            {source ? repo.repo : t("Draft PR", "草稿 PR") + " · " + repo.repo}
          </strong>
          {close && (
            <CloseButton
              label={t("Close PR card", "关闭 PR 卡片")}
              onClick={() => close(!!created)}
            />
          )}
        </header>
        {error && <p role="alert">{error}</p>}
        {source ? (
          <>
            <small>
              {repo.branch} · {repo.sha.slice(0, 10)}
            </small>
            <p>
              {t("Last commit author", "最近一次提交作者")} · {repo.author}
            </p>
            {repo.configuredAuthor && (
              <p>
                {t("Git configuration", "Git 提交配置")} ·{" "}
                {repo.configuredAuthor}
              </p>
            )}
            {push ? (
              <>
                <strong>
                  {t("Push as", "推送账号")} @{push.login}
                </strong>
                <p>
                  {repo.sha.slice(0, 10)} → refs/heads/{repo.branch}
                </p>
                <small>{profile?.fingerprint || selected?.name}</small>
                <footer>
                  <button onClick={() => setPush(undefined)}>
                    {t("Back", "返回")}
                  </button>
                  <button className="primary" onClick={() => remote("push")}>
                    {t("Confirm push", "确认推送")}
                  </button>
                </footer>
              </>
            ) : (
              <>
                {accountPicker}
                <label>
                  {t("Binding scope", "绑定范围")}
                  <select
                    value={scope}
                    onChange={(e) => setScope(e.target.value as typeof scope)}
                  >
                    {(
                      [
                        "branch",
                        "project",
                        "repository",
                        "organization",
                        "global",
                      ] as const
                    ).map((s) => (
                      <option key={s} value={s}>
                        {scopes[s]}
                        {bindings[s] ? " · @" + bindings[s]!.login : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="fq-gh-actions">
                  {bindings[scope] && (
                    <button onClick={() => remember(true)}>
                      {t("Unbind", "解除绑定")}
                    </button>
                  )}
                  <button disabled={!selected} onClick={() => remember()}>
                    {t("Bind identity", "绑定身份")}
                  </button>
                </div>
                {selected && (
                  <>
                    <strong>
                      @{selected.login} ·{" "}
                      {profile?.fingerprint || selected.name}
                    </strong>
                    <div className="fq-gh-actions">
                      <button
                        disabled={sshOnly && !profile?.fingerprint}
                        onClick={() => remote("reviewPush")}
                      >
                        {t("Review push", "核验推送")}
                      </button>
                      {!sshOnly &&
                        ["PR", "CI", "Issues", "Releases"].map((kind) => (
                          <button key={kind} onClick={() => remote(kind)}>
                            {kind}
                          </button>
                        ))}
                    </div>
                    {pushed === selected.login && (
                      <p>
                        {t("Pushed as", "推送成功")} @{pushed}
                      </p>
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
                  </>
                )}
              </>
            )}
          </>
        ) : created ? (
          <a
            target="_blank"
            rel="noreferrer"
            href={"https://github.com/" + repo.repo + "/pull/" + created}
          >
            {repo.repo} #{created} · @{review?.login}
          </a>
        ) : review ? (
          <>
            <strong>
              @{review.login} · {repo.branch} → {base}
            </strong>
            <p>{title}</p>
            {body && <p style={{ whiteSpace: "pre-wrap" }}>{body}</p>}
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
            {accountPicker}
            {sshOnly && (
              <p>{t("Use gh or PAT for PRs.", "请使用 gh 或 PAT 创建 PR。")}</p>
            )}
            <label>
              <span title={repo.branch}>{repo.branch} →</span>
              <input
                aria-label={t("Target branch", "目标分支")}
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
            <details>
              <summary>{t("Description", "说明")}</summary>
              <textarea
                aria-label={t("Description", "说明")}
                rows={3}
                maxLength={60000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </details>
            <footer>
              <button onClick={() => close?.(false)}>
                {t("Cancel", "取消")}
              </button>
              <button
                className="primary"
                disabled={
                  !selected ||
                  mismatch ||
                  sshOnly ||
                  !title.trim() ||
                  !base ||
                  base === repo.branch
                }
                onClick={submit}
              >
                {t("Review PR", "核验 PR")}
              </button>
            </footer>
          </>
        )}
      </fieldset>
    </section>
  );
}
