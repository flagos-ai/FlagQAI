import { useState } from "react";
import { githubRequest as call } from "../api/github";
import {
  profiles,
  profilesKey,
  rules,
  rulesKey,
  normalizeRule,
  type Profile,
} from "../state/github-identity.ts";
import type { Account } from "../state/credentials.ts";
import { useLocale } from "./Locale";

export function GitHubAccounts({
  initiallyOpen,
  accounts,
  add,
  available,
}: {
  initiallyOpen?: boolean;
  accounts: Account[];
  add: () => void;
  available: boolean;
}) {
  const { chinese } = useLocale();
  const t = (en: string, zh: string) => (chinese ? zh : en);
  const [saved, setSaved] = useState(profiles);
  const [mapping, setMapping] = useState(() => {
    try {
      return rules();
    } catch {
      return {} as ReturnType<typeof rules>;
    }
  });
  const [keys, setKeys] = useState<string[]>([]);
  const [pattern, setPattern] = useState("");
  const [target, setTarget] = useState("");
  const [login, setLogin] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const pats = accounts
    .filter(
      (a) =>
        a.platform === "GitHub" &&
        a.auth === "GitHub PAT" &&
        a.category === "git",
    )
    .map((a) => ({ id: "pat:" + a.id, login: a.name, name: "PAT" }));
  const rows: Profile[] = [
    ...saved.filter((a) => !a.id.startsWith("pat:")),
    ...pats.map((a) => ({
      ...saved.find((b) => b.id === a.id && b.login === a.login),
      ...a,
    })),
  ];
  function persist(next: Profile[]) {
    try {
      localStorage.setItem(profilesKey, JSON.stringify(next));
      setSaved(next);
      setStatus("");
    } catch {
      setStatus(t("Could not save browser settings.", "浏览器设置保存失败。"));
    }
  }
  function change(row: Profile) {
    persist(
      rows.some((a) => a.id === row.id)
        ? rows.map((a) => (a.id === row.id ? row : a))
        : [...rows, row],
    );
  }
  function update(pattern: string, id?: string) {
    try {
      const next = { ...mapping };
      if (id) {
        const row = rows.find((a) => a.id === id);
        if (!row) return;
        next[normalizeRule(pattern)] = { id, login: row.login, name: row.name };
      } else delete next[pattern];
      localStorage.setItem(rulesKey, JSON.stringify(next));
      setMapping(next);
      window.dispatchEvent(new Event("fq-github-routes"));
      setPattern("");
      setStatus("");
    } catch {
      setStatus(
        t(
          "Use github.com/owner/repository or github.com/team-*/* and allow local storage.",
          "请使用 github.com/组织/仓库 或 github.com/team-*/* 并允许本地存储。",
        ),
      );
    }
  }
  async function inspect(action: string, row?: Profile) {
    setBusy(true);
    setStatus("");
    try {
      if (action === "discover") {
        const { accounts } = await call<{ accounts: Profile[] }>(action);
        persist([
          ...rows.filter((a) => !a.id.startsWith("gh:")),
          ...accounts.map((a) => ({
            ...rows.find((b) => a.id === b.id),
            ...a,
          })),
        ]);
        setStatus(
          t("Authenticated CLI accounts", "已登录的 CLI 账号") +
            " · " +
            accounts.length,
        );
      } else if (action === "keys") {
        const result = await call<{ keys: string[] }>(action);
        setKeys(result.keys);
        if (!result.keys.length)
          setStatus(
            t("No keys loaded in ssh-agent.", "ssh-agent 未加载密钥。"),
          );
      } else if (row) {
        const verified = await call<{ login: string }>("check", {
          identity: row.id,
          fingerprint: action === "ssh" ? row.fingerprint : undefined,
        });
        setStatus(
          t("Verified", "已核验") +
            " · @" +
            verified.login +
            " · " +
            (action === "ssh" ? "SSH" : row.name),
        );
      }
    } catch {
      setStatus(
        t(
          "Check the login, agent, known hosts and network. No account was switched.",
          "请检查登录状态、SSH 代理、主机信任和网络。未切换账号。",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details open={initiallyOpen}>
      <summary>
        GitHub · {t("Accounts and routing", "账号与路由")} ({rows.length})
      </summary>
      <fieldset disabled={busy}>
        <p>
          {t(
            "Check gh on GitHub.com to reuse logins. This browser remembers account names, aliases, routing and public key fingerprints only.",
            "检测会访问 GitHub.com，复用 gh 登录。此浏览器仅记住用户名、别名、路由和公钥指纹。",
          )}
        </p>
        <div className="options">
          <button onClick={() => inspect("discover")}>
            {t("Check GitHub CLI accounts", "检测 GitHub CLI 已登录账号")}
          </button>
          <button disabled={!available} onClick={add}>
            + PAT
          </button>
          <button onClick={() => inspect("keys")}>
            {t("List ssh-agent keys", "读取 ssh-agent 公钥列表")}
          </button>
        </div>
        {status && <p role="status">{status}</p>}
        {keys.length > 0 && (
          <div className="bar">
            <input
              placeholder="GitHub login"
              aria-label="SSH GitHub login"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
            />
            <button
              disabled={
                !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(login) ||
                rows.some((a) => a.id === "ssh:" + login.toLowerCase())
              }
              onClick={() => {
                change({
                  id: "ssh:" + login.toLowerCase(),
                  login,
                  name: "SSH",
                  fingerprint: keys[0],
                });
                setLogin("");
              }}
            >
              + SSH
            </button>
          </div>
        )}
        {rows.map((row) => (
          <section key={row.id}>
            <div className="bar">
              <strong>
                @{row.login} · {row.name}
              </strong>
              {!row.id.startsWith("pat:") && (
                <button
                  onClick={() => persist(rows.filter((a) => a.id !== row.id))}
                >
                  {t("Forget reference", "移除引用")}
                </button>
              )}
            </div>
            <label>
              {t("Alias", "别名")}
              <input
                maxLength={50}
                defaultValue={row.alias}
                onBlur={(e) => change({ ...row, alias: e.target.value.trim() })}
              />
            </label>
            {(keys.length > 0 || row.fingerprint) && (
              <label>
                {t("SSH key for Git push", "用于 Git 推送的 SSH 公钥")}
                <select
                  value={row.fingerprint || ""}
                  onChange={(e) =>
                    change({ ...row, fingerprint: e.target.value })
                  }
                >
                  <option value="">{t("No key", "未指定")}</option>
                  {[
                    ...new Set([
                      ...keys,
                      ...(row.fingerprint ? [row.fingerprint] : []),
                    ]),
                  ].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
            )}
            <footer>
              {!row.id.startsWith("ssh:") && (
                <button onClick={() => inspect("api", row)}>
                  {t("Verify API login", "核验 API 账号")}
                </button>
              )}
              {row.fingerprint && (
                <button onClick={() => inspect("ssh", row)}>
                  {t("Verify SSH login", "核验 SSH 账号")}
                </button>
              )}
            </footer>
          </section>
        ))}
        <strong>{t("Repository rules", "仓库规则")}</strong>
        {Object.entries(mapping).map(([key, a]) => (
          <div key={key} className="bar">
            <span>
              {key} → @{a.login} · {a.name}
              {!rows.some((r) => r.id === a.id && r.login === a.login) &&
                t(" (unavailable)", "（不可用）")}
            </span>
            <button onClick={() => update(key)}>{t("Remove", "移除")}</button>
          </div>
        ))}
        <input
          aria-label={t("Repository pattern", "仓库匹配规则")}
          placeholder="github.com/BAAI-*/**"
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
        />
        <div className="bar">
          <select
            aria-label={t("Rule account", "规则账号")}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">{t("Choose an account", "请选择账号")}</option>
            {rows.map((r) => (
              <option key={r.id} value={r.id}>
                @{r.login} · {r.alias} {r.name}
              </option>
            ))}
          </select>
          <button
            disabled={!pattern || !target}
            onClick={() => update(pattern, target)}
          >
            {t("Save rule", "保存规则")}
          </button>
        </div>
      </fieldset>
    </details>
  );
}
