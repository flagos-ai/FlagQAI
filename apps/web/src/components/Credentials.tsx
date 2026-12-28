import { useDecision } from "./DecisionDialog";
import { GitHubAccounts } from "./GitHubAccounts";
import { useState, useEffect, useMemo } from "react";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { UIIcon } from "./UIIcon";
import { useLocale } from "./Locale";
import {
  blank,
  field,
  presets,
  methods,
  saveAccount,
  withDefaults,
  validate,
  derive,
  unlock,
  seal,
  storage,
  pack,
  type Account,
  type Envelope,
  type Session,
  type Vault,
} from "../state/credentials.ts";
import "./credentials.css";

import { systemCredentials, type Snapshot } from "../api/credentials";
type Source = "system" | "tab" | "browser";
const empty: Vault = { accounts: [], templates: [] };
let tabVault = empty;
if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => {
    tabVault = empty;
  });
type Props = { github?: boolean; back: () => void; close: () => void };
export function Credentials({ back, close, github }: Props) {
  const { chinese: cn } = useLocale();
  const { ask, decision } = useDecision();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const categories: Record<string, string> = {
    cloud: t("Cloud services", "云服务"),
    git: t("Source control", "代码托管"),
    quantum: t("Quantum cloud", "量子云"),
    model: t("AI models", "AI 模型"),
    remote: t("Remote compute", "远程计算"),
    custom: t("Custom", "自定义"),
  };
  const title = t("Credentials", "凭证管理");
  const [box, setBox] = useState<Envelope | null>();
  const [active, setActive] = useState<{ session: Session; vault: Vault }>();
  const [draft, edit] = useState<Account>();
  const [exporting, exportAccount] = useState<Account>();
  const [quick, setQuick] = useState(false);
  const [remember, setRemember] = useState(false);
  const [filter, setFilter] = useState(github ? "git" : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const builtins = useMemo(presets, []);
  const [source, setSource] = useState<Source>("system");
  const [native, setNative] = useState<Snapshot | null>();
  const browser = source === "browser",
    system = source === "system";
  const vault = browser
    ? active?.vault
    : system
      ? (native?.vault ?? empty)
      : tabVault;
  const unavailable = t(
    "System storage is unavailable. Install the host dependencies or choose another storage option.",
    "系统存储不可用。请安装本地服务依赖或选择其他存储方式。",
  );
  const conflict = t(
    "Another window changed the credentials. Reopen settings before saving.",
    "其他窗口已修改凭证，请重新打开设置后再保存。",
  );
  const sources = {
    system: t("System keychain", "系统钥匙串"),
    tab: t("This tab only", "仅此标签页"),
    browser: t("Browser vault", "浏览器加密库"),
  };
  useEffect(() => {
    let current = true;
    if (system) {
      setNative(undefined);
      systemCredentials()
        .then((data) => {
          if (current) setNative(data);
        })
        .catch(() => {
          if (current) setNative(null);
        });
    }
    return () => {
      current = false;
    };
  }, [source]);

  const choices = [...builtins, ...(vault?.templates ?? [])];
  const existing = vault?.accounts.find((a) => a.id === draft?.id);
  const patch = (update: Partial<Account>) =>
    edit((d) => d && { ...d, ...update });
  const reset = () => {
    edit(undefined);
    setQuick(false);
    exportAccount(undefined);
    setRemember(false);
    setError("");
  };
  const loadError = t(
    "Storage unavailable or changed in another tab. Reopen Credentials.",
    "存储不可用或另一标签页已修改凭证，请重新打开凭证管理。",
  );
  useEffect(() => {
    if (!browser) return;
    storage()
      .then(setBox)
      .catch(() => setError(loadError));
  }, [browser]);
  useEffect(() => {
    if (!active) return;
    let timer: number;
    const expire = () => {
      setActive(undefined);
      reset();
    };
    const restart = () => {
      clearTimeout(timer);
      timer = window.setTimeout(expire, 300000);
    };
    restart();
    window.addEventListener("pagehide", expire);
    window.addEventListener("pointerdown", restart);
    window.addEventListener("keydown", restart);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", expire);
      window.removeEventListener("pointerdown", restart);
      window.removeEventListener("keydown", restart);
    };
  }, [active]);
  async function commit(next: Vault, session = active?.session) {
    setBusy(true);
    setError("");
    try {
      if (!browser) {
        if (system) {
          if (!native) throw Error();
          setNative(
            await systemCredentials({ revision: native.revision, vault: next }),
          );
        } else tabVault = next;
        reset();
        setFilter("");
        return;
      }
      if (!session) throw Error();
      const sealed = await seal(next, session);
      await storage({ previous: box ?? null, next: sealed });
      setBox(sealed);
      setActive({ session, vault: next });
      reset();
      setFilter("");
    } catch (err) {
      setError(
        system
          ? err instanceof Error && err.message === "409"
            ? conflict
            : t(
                "Could not save to the system keychain. Check access and field values. No fallback was used.",
                "系统存储保存失败，请检查权限和字段值。未写入其他位置。",
              )
          : loadError,
      );
    } finally {
      setBusy(false);
    }
  }
  const messages = {
    missing: t(
      "Complete all required fields and check field names and header values.",
      "请填写必填项，并检查字段名称和请求头。",
    ),
    duplicate: t(
      "Use unique account names, field names and environment variables.",
      "账号名、字段名和环境变量不能重复。",
    ),
    endpoint: t(
      "Use HTTPS without credentials, a query or a fragment.",
      "请使用 HTTPS 地址，不含凭证、查询参数或片段。",
    ),
    env: t(
      "Use uppercase environment names such as QUAFU_TOKEN.",
      "请使用大写环境变量名，例如 QUAFU_TOKEN。",
    ),
  };
  async function save(a: Account) {
    const account = { ...a, name: a.name.trim(), platform: a.platform.trim() };
    if (
      account.auth === "GitHub PAT" &&
      (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(account.name) ||
        !account.fields.some(
          (f) => f.key === "token" && f.secret && (f.saved || f.value.trim()),
        ))
    ) {
      setError(
        t(
          "Enter the exact GitHub login and a secret token.",
          "请填写真实 GitHub 用户名和敏感 token 字段。",
        ),
      );
      return;
    }
    const issue = validate(account, vault!.accounts, system);
    if (issue) {
      setError(messages[issue]);
      return;
    }
    if (
      remember &&
      vault!.templates.some(
        (b) => b.platform.toLowerCase() === account.platform.toLowerCase(),
      ) &&
      !(await ask({
        title: t("Replace template", "替换模板"),
        action: t("Replace template", "替换模板"),
        danger: true,
        message: t(
          "Replace this platform template?",
          "替换这个平台的已有模板？",
        ),
      }))
    )
      return;
    void commit(saveAccount(vault!, account, remember));
  }
  const create = box === null;
  const today = new Date();
  const date = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
  const rows = vault?.accounts.filter((a) => !filter || a.category === filter);
  return (
    <Modal
      className="fq-pref-dialog fq-credentials"
      label={title}
      onClose={close}
      layout="flush"
    >
      {decision}
      <header>
        <h2>
          <UIIcon name="lock" size={17} /> {title}
        </h2>
        <CloseButton
          label={t("Close credentials", "关闭凭证管理")}
          onClick={close}
        />
      </header>
      <div className="fq-pref-body">
        <fieldset disabled={busy}>
          {error && <p role="alert">{error}</p>}
          {!draft && !exporting && (
            <nav
              className="credential-sources"
              aria-label={t("Storage", "存储位置")}
            >
              {(Object.keys(sources) as Source[]).map((id) => (
                <button
                  key={id}
                  title={id === "system"
                    ? t("OS keychain · required for PRs", "系统钥匙串 · 创建 PR 时需要")
                    : id === "browser"
                      ? t("Encrypted in this browser", "加密保存在当前浏览器")
                      : t("Cleared on reload or close", "刷新或关闭后清除")}
                  aria-pressed={id === source}
                  onClick={() => {
                    if (id !== source) {
                      reset();
                      setActive(undefined);
                      setFilter("");
                      setSource(id);
                    }
                  }}
                >
                  {sources[id]}
                </button>
              ))}
            </nav>
          )}
          {browser && box === undefined ? (
            !error && t("Loading…", "加载中…")
          ) : (browser && !active) || exporting ? (
            <form
              key={exporting?.id ?? "unlock"}
              autoComplete="off"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const password = form.querySelector("input")!.value;
                if (
                  (create || exporting) &&
                  password !== form.querySelectorAll("input")[1].value
                ) {
                  setError(
                    t("Passwords do not match.", "两次输入的密码不一致。"),
                  );
                  return;
                }
                setBusy(true);
                setError("");
                try {
                  if (exporting) {
                    const blob = await pack(exporting, password);
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = "account.fqc";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
                    reset();
                  } else if (box) {
                    setActive(await unlock(box, password));
                  } else
                    await commit(
                      { accounts: [], templates: [] },
                      await derive(password),
                    );
                } catch {
                  setError(
                    t(
                      "Check the password and browser encryption support.",
                      "请检查密码和浏览器加密支持。",
                    ),
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <strong>
                {exporting
                  ? exporting.name
                  : create
                    ? t("Create a local vault", "创建本地凭证库")
                    : t("Unlock your local vault", "解锁本地凭证库")}
              </strong>
              <p>
                {exporting
                  ? t(
                      "Export only this account for Python. Choose a separate password and keep the file private.",
                      "仅导出此账号供 Python 使用。请使用独立密码，妥善保管文件。",
                    )
                  : t(
                      "Encrypted in this browser for this address. Clearing site data or losing the password loses access. Locks after 5 minutes of inactivity.",
                      "加密保存在此浏览器的当前站点下。清除站点数据或忘记密码将无法恢复。闲置 5 分钟后自动锁定。",
                    )}
              </p>
              <label>
                {exporting
                  ? t("Export password", "导出密码")
                  : t("Vault password", "凭证库密码")}
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  placeholder={t("At least 12 characters", "至少 12 个字符")}
                />
              </label>
              {(create || exporting) && (
                <label>
                  {t("Confirm password", "确认密码")}
                  <input type="password" autoComplete="new-password" required />
                </label>
              )}
              <footer>
                <button
                  type="button"
                  onClick={
                    exporting
                      ? reset
                      : () => {
                          reset();
                          setSource("system");
                        }
                  }
                >
                  {t("Back", "返回")}
                </button>
                <button className="primary">
                  {exporting
                    ? t("Download encrypted file", "下载加密文件")
                    : create
                      ? t("Create vault", "创建凭证库")
                      : t("Unlock", "解锁")}
                </button>
              </footer>
              {exporting && (
                <a href="/flagqai_credentials.py" download>
                  {t("Download Python reader", "下载 Python 读取工具")}
                </a>
              )}
            </form>
          ) : draft ? (
            <form
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                save(draft);
              }}
            >
              <strong>
                {existing
                  ? t("Edit credential", "编辑凭证")
                  : quick
                    ? t("Add ", "添加 ") + draft.platform
                    : t("Add credential", "添加凭证")}
              </strong>
              <p>
                {t("Storage", "存储位置")} · {sources[source]}
              </p>
              {quick ? (
                <>
                  <label>
                    {draft.auth === "GitHub PAT"
                      ? t("GitHub login", "GitHub 用户名")
                      : t("Account name", "账号名称")}
                    <input
                      required
                      maxLength={80}
                      value={draft.name}
                      onChange={(e) => patch({ name: e.target.value })}
                    />
                  </label>
                  {draft.fields.map((f, i) => (
                    <label key={i}>
                      {f.key === "token"
                        ? "Token"
                        : f.key === "api_key"
                          ? "API Key"
                          : f.key.replaceAll("_", " ")}
                      {f.required ? "" : t(" (optional)", "（可选）")}
                      <input
                        type={f.secret ? "password" : "text"}
                        autoComplete="new-password"
                        spellCheck={false}
                        required={f.required}
                        maxLength={8192}
                        value={f.value}
                        onChange={(e) =>
                          patch({
                            fields: draft.fields.map((v, j) =>
                              i === j ? { ...v, value: e.target.value } : v,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                  <button type="button" onClick={() => setQuick(false)}>
                    {t("Advanced settings", "高级设置")}
                  </button>
                </>
              ) : (
                <>
                  {!existing && (
                    <label>
                      {t("Platform template", "平台模板")}
                      <select
                        defaultValue={
                          choices.find((c) => c.platform === draft.platform)
                            ?.id ?? ""
                        }
                        onChange={(e) => {
                          const choice = choices.find(
                            (a) => a.id === e.target.value,
                          );
                          edit(
                            choice
                              ? { ...choice, id: crypto.randomUUID() }
                              : blank(),
                          );
                          setRemember(false);
                          setError("");
                        }}
                      >
                        <option value="">
                          {t("Custom platform", "自定义平台")}
                        </option>
                        {choices.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.platform}
                            {vault!.templates.includes(a)
                              ? t(" · Saved", " · 已保存")
                              : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="pair">
                    <label>
                      {draft.auth === "GitHub PAT"
                        ? t("GitHub login", "GitHub 用户名")
                        : t("Account name", "账号名称")}
                      <input
                        required
                        maxLength={80}
                        value={draft.name}
                        onChange={(e) => patch({ name: e.target.value })}
                      />
                    </label>
                    <label>
                      {t("Platform", "平台名称")}
                      <input
                        required
                        maxLength={80}
                        value={draft.platform}
                        onChange={(e) => patch({ platform: e.target.value })}
                      />
                    </label>
                    <label>
                      {t("Category", "分类")}
                      <select
                        value={draft.category}
                        onChange={(e) => patch({ category: e.target.value })}
                      >
                        {Object.entries(categories).map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("Authentication", "认证方式")}
                      <select
                        value={draft.auth}
                        onChange={async (e) => {
                          const auth = e.target.value;
                          if (
                            draft.fields.some((f) => f.value || f.saved) &&
                            !(await ask({
                              title: t("Reset fields", "重置字段"),
                              action: t("Reset fields", "重置字段"),
                              danger: true,
                              message: t(
                                "Replace all fields with empty defaults?",
                                "将所有字段替换为空白默认字段？",
                              ),
                            }))
                          )
                            return;
                          patch({ auth, fields: methods[auth]() });
                        }}
                      >
                        {Object.keys(methods).map((name) => (
                          <option key={name}>{name}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    {t("Service URL (optional)", "服务地址（可选）")}
                    <input
                      type="url"
                      maxLength={512}
                      placeholder="https://api.example.com"
                      value={draft.endpoint}
                      onChange={(e) => patch({ endpoint: e.target.value })}
                    />
                  </label>
                  {draft.fields.map((f, i) => {
                    const kept =
                      f.saved ||
                      !!(
                        f.secret &&
                        f.value &&
                        existing?.fields.some(
                          (original) =>
                            original.secret && original.value === f.value,
                        )
                      );
                    const change = (part: Partial<typeof f>) =>
                      patch({
                        fields: draft.fields.map((v, j) =>
                          i === j ? { ...v, ...part } : v,
                        ),
                      });
                    return (
                      <section key={i}>
                        <div className="pair">
                          <label>
                            {t("Field name", "字段名")}
                            <input
                              required
                              maxLength={80}
                              disabled={!!f.saved}
                              value={f.key}
                              onChange={(e) => change({ key: e.target.value })}
                            />
                          </label>
                          <label>
                            {t("Value", "字段值")}
                            {f.required ? " *" : ""}
                            <input
                              type={f.secret ? "password" : "text"}
                              autoComplete="new-password"
                              maxLength={8192}
                              required={
                                f.required && !kept && !(system && f.env)
                              }
                              disabled={kept}
                              placeholder={
                                kept ? t("Saved", "已保存") : undefined
                              }
                              value={kept ? "" : f.value}
                              onChange={(e) =>
                                change({ value: e.target.value })
                              }
                            />
                          </label>
                        </div>
                        <div className="options">
                          {kept && (
                            <button
                              type="button"
                              onClick={() =>
                                change({ value: "", saved: false })
                              }
                            >
                              {t("Replace", "替换")}
                            </button>
                          )}
                          <input
                            aria-label={t("Environment variable", "环境变量")}
                            maxLength={100}
                            placeholder={t(
                              "Environment variable (optional)",
                              "环境变量（可选）",
                            )}
                            value={f.env}
                            onChange={(e) => change({ env: e.target.value })}
                          />
                          <label>
                            <input
                              type="checkbox"
                              checked={f.secret}
                              disabled={!!f.saved || (f.secret && !!f.value)}
                              onChange={(e) =>
                                change({ secret: e.target.checked })
                              }
                            />
                            {t("Secret", "敏感")}
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              checked={f.required}
                              onChange={(e) =>
                                change({ required: e.target.checked })
                              }
                            />
                            {t("Required", "必填")}
                          </label>
                          <button
                            type="button"
                            disabled={draft.fields.length === 1}
                            onClick={() =>
                              patch({
                                fields: draft.fields.filter((_, j) => i !== j),
                              })
                            }
                          >
                            {t("Remove", "移除")}
                          </button>
                        </div>
                      </section>
                    );
                  })}
                  <button
                    type="button"
                    disabled={draft.fields.length >= 32}
                    onClick={() =>
                      patch({ fields: [...draft.fields, field()] })
                    }
                  >
                    + {t("Add field", "添加字段")}
                  </button>
                  <div className="pair">
                    <label>
                      {t("Expires", "到期日期")}
                      <input
                        type="date"
                        value={draft.expires}
                        onChange={(e) => patch({ expires: e.target.value })}
                      />
                    </label>
                    <label>
                      {t("Notes", "备注")}
                      <input
                        maxLength={500}
                        value={draft.notes}
                        onChange={(e) => patch({ notes: e.target.value })}
                      />
                    </label>
                  </div>
                  {draft.platform !== "GitHub" && (
                    <label>
                      <input
                        type="checkbox"
                        checked={draft.primary}
                        onChange={(e) => patch({ primary: e.target.checked })}
                      />
                      {t("Default for this platform", "设为此平台的默认账号")}
                    </label>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                    />
                    {t(
                      "Save field definitions as a template (no values)",
                      "保存为平台模板（不含字段值）",
                    )}
                  </label>
                </>
              )}
              <footer>
                <button type="button" onClick={reset}>
                  {t("Cancel", "取消")}
                </button>
                <button className="primary">{t("Save", "保存")}</button>
              </footer>
            </form>
          ) : (
            <>
              <div className="bar">
                <select
                  aria-label={t("Filter by category", "按分类筛选")}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="">{t("All categories", "全部分类")}</option>
                  {Object.entries(categories).map(([id, label]) => (
                    <option value={id} key={id}>
                      {label}
                    </option>
                  ))}
                </select>
                {browser && (
                  <button
                    onClick={() => {
                      setActive(undefined);
                      reset();
                    }}
                  >
                    {t("Lock", "锁定")}
                  </button>
                )}
                <button
                  className="primary"
                  disabled={system && !native}
                  onClick={() => {
                    reset();
                    edit({ ...blank(), category: filter || "custom" });
                  }}
                >
                  + {t("Add credential", "添加凭证")}
                </button>
              </div>
              {system && !native && (
                <p role="status">
                  {native === undefined ? t("Checking system storage…", "正在检查系统存储…") : unavailable}
                </p>
              )}
              {system && (!filter || filter === "git") && (
                <GitHubAccounts
                  initiallyOpen={github}
                  accounts={vault?.accounts ?? []}
                  available={!!native}
                  add={() => {
                    reset();
                    setQuick(true);
                    edit({
                      ...builtins.find((p) => p.platform === "GitHub")!,
                      id: crypto.randomUUID(),
                      name: "",
                    });
                  }}
                />
              )}
              {rows?.map((a) => (
                <section key={a.id}>
                  <div className="bar">
                    <strong>{a.name}</strong>
                    {a.primary && a.platform !== "GitHub" && (
                      <b>{t("Default", "默认")}</b>
                    )}
                  </div>
                  <p>
                    {a.platform} · {a.auth} · {a.fields.length}{" "}
                    {t(a.fields.length === 1 ? "field" : "fields", "个字段")}{" "}
                    {a.expires && (
                      <span className={a.expires <= date ? "due" : ""}>
                        {" "}
                        ·{" "}
                        {a.expires < date
                          ? t("Expired", "已过期")
                          : t("Expires", "到期")}{" "}
                        {a.expires}
                      </span>
                    )}
                  </p>
                  <footer>
                    <button onClick={() => edit(a)}>{t("Edit", "编辑")}</button>
                    {!system && (
                      <button onClick={() => exportAccount(a)}>
                        {t("Export for Python", "导出给 Python")}
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        if (
                          await ask({
                            title: t("Delete credential", "删除凭证"),
                            action: t("Delete credential", "删除凭证"),
                            danger: true,
                            message:
                              t("Delete credential ", "删除凭证 ") +
                              a.name +
                              "?",
                          })
                        )
                          void commit({
                            ...vault!,
                            accounts: withDefaults(
                              vault!.accounts.filter((b) => a.id !== b.id),
                            ),
                          });
                      }}
                    >
                      {t("Delete", "删除")}
                    </button>
                  </footer>
                </section>
              ))}
              <div className="credential-platforms">
                {builtins
                  .filter(
                    (p) =>
                      (!filter || filter === p.category) &&
                      (p.platform === "GitHub" ||
                        !rows?.some((a) => a.platform === p.platform)),
                  )
                  .map((p) => (
                    <div key={p.id}>
                      <strong>{p.platform}</strong>
                      <span>{categories[p.category]}</span>
                      <button
                        disabled={system && !native}
                        aria-label={t("Add ", "添加 ") + p.platform}
                        onClick={() => {
                          reset();
                          setQuick(true);
                          edit({
                            ...p,
                            id: crypto.randomUUID(),
                            name: p.platform === "GitHub" ? "" : p.platform,
                          });
                        }}
                      >
                        + {t("Add", "添加")}
                      </button>
                    </div>
                  ))}
                <button
                  disabled={system && !native}
                  onClick={() => {
                    reset();
                    edit(blank());
                  }}
                >
                  + {t("Custom platform", "自定义平台")}
                </button>
              </div>
              {!!vault!.templates.length && (
                <details>
                  <summary>{t("Saved templates", "已保存模板")}</summary>
                  {vault!.templates.map((a) => (
                    <div className="bar" key={a.id}>
                      {a.platform}
                      <button
                        onClick={async () => {
                          if (
                            await ask({
                              title: t("Delete template", "删除模板"),
                              action: t("Delete template", "删除模板"),
                              danger: true,
                              message: t("Delete template?", "删除此模板？"),
                            })
                          )
                            void commit({
                              ...vault!,
                              templates: vault!.templates.filter(
                                (b) => a.id !== b.id,
                              ),
                            });
                        }}
                      >
                        {t("Delete", "删除")}
                      </button>
                    </div>
                  ))}
                </details>
              )}
              {browser &&
                !vault!.accounts.length &&
                !vault!.templates.length && (
                  <button
                    onClick={async () => {
                      if (
                        !(await ask({
                          title: t("Remove vault", "移除凭证库"),
                          action: t("Remove vault", "移除凭证库"),
                          danger: true,
                          message: t(
                            "Remove the empty vault and its password?",
                            "移除空凭证库及密码？",
                          ),
                        }))
                      )
                        return;
                      setBusy(true);
                      try {
                        await storage({ previous: box ?? null, next: null });
                        setActive(undefined);
                        setBox(null);
                        reset();
                      } catch {
                        setError(loadError);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {t("Remove empty vault", "移除空凭证库")}
                  </button>
                )}
              <button onClick={back}>
                {github ? t("Done", "完成") : t("Back to settings", "返回设置")}
              </button>
            </>
          )}
        </fieldset>
      </div>
    </Modal>
  );
}
