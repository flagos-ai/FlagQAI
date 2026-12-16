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

type Props = { back: () => void; close: () => void };
export function Credentials({ back, close }: Props) {
  const { chinese: cn } = useLocale();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const categories: Record<string, string> = {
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
  const [remember, setRemember] = useState(false);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const builtins = useMemo(presets, []);
  const vault = active?.vault;
  const choices = [...builtins, ...(vault?.templates ?? [])];
  const existing = vault?.accounts.find((a) => a.id === draft?.id);
  const patch = (update: Partial<Account>) =>
    edit((d) => d && { ...d, ...update });
  const reset = () => {
    edit(undefined);
    exportAccount(undefined);
    setRemember(false);
    setError("");
  };
  const loadError = t(
    "Storage unavailable or changed in another tab. Reopen Credentials.",
    "存储不可用或另一标签页已修改凭证，请重新打开凭证管理。",
  );
  useEffect(() => {
    storage()
      .then(setBox)
      .catch(() => setError(loadError));
  }, []);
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
  async function commit(next: Vault, session = active!.session) {
    setBusy(true);
    setError("");
    try {
      const sealed = await seal(next, session);
      await storage({ previous: box ?? null, next: sealed });
      setBox(sealed);
      setActive({ session, vault: next });
      reset();
      setFilter("");
    } catch {
      setError(loadError);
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
  function save(a: Account) {
    const account = { ...a, name: a.name.trim(), platform: a.platform.trim() };
    const issue = validate(account, vault!.accounts);
    if (issue) {
      setError(messages[issue]);
      return;
    }
    if (
      remember &&
      vault!.templates.some(
        (b) => b.platform.toLowerCase() === account.platform.toLowerCase(),
      ) &&
      !confirm(t("Replace this platform template?", "替换这个平台的已有模板？"))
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
          {box === undefined ? (
            !error && t("Loading…", "加载中…")
          ) : !active || exporting ? (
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
                <button type="button" onClick={exporting ? reset : back}>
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
                  : t("Add credential", "添加凭证")}
              </strong>
              {!existing && (
                <label>
                  {t("Platform template", "平台模板")}
                  <select
                    defaultValue=""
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
                  {t("Account name", "账号名称")}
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
                    onChange={(e) => {
                      const auth = e.target.value;
                      if (
                        draft.fields.some((f) => f.value) &&
                        !confirm(
                          t(
                            "Replace all fields with empty defaults?",
                            "将所有字段替换为空白默认字段？",
                          ),
                        )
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
                const kept = !!(
                  f.secret &&
                  f.value &&
                  existing?.fields.some(
                    (original) => original.secret && original.value === f.value,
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
                          required={f.required && !kept}
                          disabled={kept}
                          placeholder={kept ? t("Saved", "已保存") : undefined}
                          value={kept ? "" : f.value}
                          onChange={(e) => change({ value: e.target.value })}
                        />
                      </label>
                    </div>
                    <div className="options">
                      {kept && (
                        <button
                          type="button"
                          onClick={() => change({ value: "" })}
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
                          disabled={f.secret && !!f.value}
                          onChange={(e) => change({ secret: e.target.checked })}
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
                onClick={() => patch({ fields: [...draft.fields, field()] })}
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
              <label>
                <input
                  type="checkbox"
                  checked={draft.primary}
                  onChange={(e) => patch({ primary: e.target.checked })}
                />
                {t("Default for this platform", "设为此平台的默认账号")}
              </label>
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
                <button
                  onClick={() => {
                    setActive(undefined);
                    reset();
                  }}
                >
                  {t("Lock", "锁定")}
                </button>
                <button
                  className="primary"
                  onClick={() => {
                    reset();
                    edit({ ...blank(), category: filter || "custom" });
                  }}
                >
                  + {t("Add credential", "添加凭证")}
                </button>
              </div>
              <p>
                {t(
                  "Local records only. Saving does not connect to a provider or give an Agent access.",
                  "仅管理本地凭证。保存不会连接平台或授权 Agent 使用。",
                )}
              </p>
              {!rows?.length && (
                <section>
                  {t("No credentials in this category.", "当前分类暂无凭证。")}
                </section>
              )}
              {rows?.map((a) => (
                <section key={a.id}>
                  <div className="bar">
                    <strong>{a.name}</strong>
                    {a.primary && <b>{t("Default", "默认")}</b>}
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
                    <button onClick={() => exportAccount(a)}>
                      {t("Export for Python", "导出给 Python")}
                    </button>
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            t("Delete credential ", "删除凭证 ") + a.name + "?",
                          )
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
              {!!vault!.templates.length && (
                <details>
                  <summary>{t("Saved templates", "已保存模板")}</summary>
                  {vault!.templates.map((a) => (
                    <div className="bar" key={a.id}>
                      {a.platform}
                      <button
                        onClick={() => {
                          if (confirm(t("Delete template?", "删除此模板？")))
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
              {!vault!.accounts.length && !vault!.templates.length && (
                <button
                  onClick={async () => {
                    if (
                      !confirm(
                        t(
                          "Remove the empty vault and its password?",
                          "移除空凭证库及密码？",
                        ),
                      )
                    )
                      return;
                    setBusy(true);
                    try {
                      await storage({ previous: box, next: null });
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
                {t("Back to settings", "返回设置")}
              </button>
            </>
          )}
        </fieldset>
      </div>
    </Modal>
  );
}
