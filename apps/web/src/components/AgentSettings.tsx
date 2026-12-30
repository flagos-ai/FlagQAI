import { needsProvider } from "../state/agent-startup";
import { providerLatency } from "../api/harness";
import { useLocale } from "./Locale";
import { useRef, useState } from "react";
import { Modal } from "./Modal";
import { ProviderModels } from "./ProviderModels";
import { CloseButton } from "./CloseButton";
import { UIIcon } from "./UIIcon";
import { ThemeButton } from "./WorkspaceTheme";
import { ToolbarMenu } from "./ToolbarMenu";
import { providerModelIds } from "../state/agent-settings";
import { useAgentSettings } from "../hooks/useAgentSettings";
import type { AgentConversation } from "../hooks/useAgentConversation";
type AgentSettingsProps = {
  parallel: boolean;
  agent: AgentConversation;
  initialTab: "models" | "providers";
  onClose: () => void;
};

type SettingsPage = "providers" | "models";

const agentIdentities: Record<string, { label: string; logo: string }> = {
  dsh: { label: "DeepSeek Harness", logo: "/assets/agent-deepseek-color.svg" },
  codex: { label: "Codex", logo: "/assets/agent-codex-color.svg" },
  claude: { label: "Claude Code", logo: "/assets/agent-claudecode-color.svg" },
};

export function AgentSettings({
  parallel,
  agent,
  initialTab,
  onClose,
  onHistory,
}: AgentSettingsProps & { onHistory: () => void }) {
  const closeSettings = () => {
    onClose();
    if (!agent.session && agent.phase === "ready" && !agent.busy &&
        (!agent.startupIssue || agent.startupIssue === "provider")) agent.refresh();
  };
  const { t: tr } = useLocale();
  const initialHeading = useRef<HTMLHeadingElement>(null);
  const locked =
    agent.busy ||
    agent.sending ||
    agent.view.working ||
    !!Object.keys(agent.view.permissions).length ||
    !!Object.keys(agent.view.questions).length;
  return (
    <Modal
      initialFocus={initialHeading}
      className="fq-agent-settings-dialog"
      label={tr("Models and providers")}
      onClose={closeSettings}
      layout="flush"
    >
      <AgentSettingsForBackend
        parallel={parallel}
        initialHeading={initialHeading}
        key={agent.backend}
        agent={agent}
        initialTab={initialTab}
        locked={locked}
        onClose={closeSettings}
        onHistory={onHistory}
      />
    </Modal>
  );
}

function ProviderLatency({
  agent,
  route,
  model,
}: {
  agent: string;
  route: string;
  model: string;
}) {
  const { chinese } = useLocale();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const label = chinese ? "测试延迟" : "Test latency";
  const hint = chinese
    ? `使用 ${model} 发一次简短请求，测量首字时间。可能产生少量费用。`
    : `Measure time to first text with one short request to ${model}. May incur a small charge.`;
  async function test() {
    if (busy) return;
    setBusy(true);
    setResult("");
    try {
      const data = await providerLatency(agent, route, model);
      if (data.ok && Number.isFinite(data.firstTextMs)) {
        setResult(
          (chinese ? "首字 " : "First text ") +
            (data.firstTextMs < 1000
              ? data.firstTextMs + " ms"
              : (data.firstTextMs / 1000).toFixed(2) + " s"),
        );
      } else {
        setResult(
          data.error === "Timeout"
            ? chinese
              ? "超时"
              : "Timeout"
            : /^HTTP [0-9]{3}$/.test(data.error)
              ? data.error
              : chinese
                ? "测速失败"
                : "Test failed",
        );
      }
    } catch {
      setResult(chinese ? "测速失败" : "Test failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      className="fq-latency-test"
      disabled={busy}
      title={hint}
      aria-label={label + " · " + route + " · " + model}
      onClick={test}
    >
      <UIIcon name="clock" size={13} />
      <span aria-live="polite">
        {busy ? (chinese ? "测速中…" : "Testing…") : result || label}
      </span>
    </button>
  );
}

function AgentSettingsForBackend({
  parallel,
  agent,
  initialTab,
  onClose,
  locked,
  initialHeading,
  onHistory,
}: AgentSettingsProps & {
  onHistory: () => void;
  locked: boolean;
  initialHeading: React.RefObject<HTMLHeadingElement | null>;
}) {
  const { t: tr, chinese } = useLocale();
  const [tab, setTab] = useState<SettingsPage>(initialTab),
    [search, setSearch] = useState(""),
    [selected, setSelected] = useState("");
  const [providerEditor, setProviderEditor] = useState<"new" | "edit" | null>(
    null,
  );
  const [startRequested, setStartRequested] = useState(false);
  const settings = useAgentSettings(agent),
    { providers, models, form, setForm } = settings;
  const modelKey = (provider: string | undefined, id: string) =>
    JSON.stringify([provider || "", id]);
  const configured = providers?.configured.find((p) => p.route === form.route);
  const backend = agent.backends.find((item) => item.id === agent.backend);
  const usesDsh = agent.backend === "dsh";
  const canStart =
    backend?.detection.installed &&
    !needsProvider(backend, providers ?? undefined);
  const backendChanged =
    !!agent.session && agent.session.backendId !== agent.backend;
  const showModels = tab === "models" && !providerEditor;
  const canSwitchModels =
    !!agent.session && !backendChanged && models?.available;
  const [modelProvider, setModelProvider] = useState("");
  const addProvider = () => {
    settings.selectProvider("", "custom");
    setProviderEditor("new");
  };
  const closeEditor = () => {
    settings.selectProvider("", "custom");
    setProviderEditor(null);
  };
  const startChat = async () => {
    setStartRequested(true);
    const started = agent.cwd
      ? await agent.newChat(parallel)
      : (await agent.connect(), false);
    if (started) onClose();
  };
  const identity = agentIdentities[agent.backend];
  const heading = identity?.label || backend?.label || agent.backend;
  const activeRoute = settings.activeProvider || models?.current?.provider;
  const activeProvider = providers?.configured.find(
    (provider) => provider.route === activeRoute,
  );
  const providerModels = providers?.configured.flatMap((provider) =>
    provider.models.map((id) => ({ id, provider: provider.route, label: id })),
  );
  const sessionModels = canSwitchModels ? models.models : [];
  const switchable = new Set(
    sessionModels.map((model) => modelKey(model.provider, model.id)),
  );
  const listModels = [
    ...sessionModels,
    ...(providerModels || []).filter(
      (model) => !switchable.has(modelKey(model.provider, model.id)),
    ),
  ];
  const filteredModels = listModels.filter(
    (model) =>
      (!modelProvider || model.provider === modelProvider) &&
      `${model.label || ""} ${model.id} ${model.provider || ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const currentKey =
    canSwitchModels && models.current?.model
      ? modelKey(models.current.provider, models.current.model)
      : "";
  const defaultKey =
    activeProvider?.models.length && settings.activeProvider
      ? modelKey(activeProvider.route, activeProvider.models[0])
      : "";
  const selectedKey = selected || currentKey || defaultKey;
  const chosen = filteredModels.find(
    (model) => modelKey(model.provider, model.id) === selectedKey,
  );
  const canUseInChat =
    chosen && switchable.has(selectedKey) && selectedKey !== currentKey;
  const chosenProvider = providers?.configured.find(
    (provider) =>
      provider.route === chosen?.provider &&
      chosen &&
      provider.models.includes(chosen.id),
  );
  const providerName = (route: string) =>
    providers?.catalog.find((entry) => entry.route === route)?.label || route;
  const openModels = (route = "") => {
    setSearch("");
    setSelected("");
    setModelProvider(route);
    setTab("models");
  };
  const refresh = () => {
    void agent.refreshBackends();
    void settings.load();
  };
  return (
    <section className="fq-agent-settings-content" aria-label={heading}>
      <div className="fq-agent-settings-toolbar">
        <div className="fq-settings-heading">
          {providerEditor && (
            <button
              className="fq-settings-icon"
              onClick={closeEditor}
              disabled={settings.busy}
              aria-label={tr("Back to providers")}
            >
              <UIIcon name="arrow" className="fq-settings-back" />
            </button>
          )}
          {providerEditor ? (
            <h3 ref={initialHeading} tabIndex={-1}>{tr(providerEditor === "new" ? "Add provider" : "Edit provider")}</h3>
          ) : agent.backends.length > 1 ? (
            <nav className="fq-agent-backend-list" aria-label="Agent backends">
              {agent.backends.map((item) => {
                const brand = agentIdentities[item.id];
                const label = brand?.label || item.label || item.id;
                return (
                  <button
                    key={item.id}
                    autoFocus={agent.backend === item.id}
                    aria-label={label}
                    title={label}
                    aria-pressed={agent.backend === item.id}
                    disabled={locked}
                    onClick={() => agent.setBackend(item.id)}
                  >
                    {brand && <img src={brand.logo} alt="" />}
                    <span>{label}</span>
                    {agent.session?.backendId === item.id && <small>{tr("Current chat")}</small>}
                  </button>
                );
              })}
            </nav>
          ) : (
            <>
              {identity && <img className="fq-settings-agent-logo" src={identity.logo} alt="" />}
              <h3 ref={initialHeading} tabIndex={-1}>{heading}</h3>
            </>
          )}
        </div>
        {!providerEditor && (
          <div className="fq-settings-actions">
            <button
              className="primary fq-start-chat"
              disabled={!canStart || locked || settings.busy}
              onClick={() => void startChat()}
            >
              {tr("Start new chat")}
            </button>
            <ToolbarMenu
              label="Agent settings actions"
              className="fq-settings-menu"
              closeOnSelect
            >
              <button disabled={settings.busy} onClick={refresh}>
                <UIIcon name="refresh" />{tr("Refresh")}
              </button>
              <button onClick={onHistory}>
                <UIIcon name="clock" />{tr("Chat history")}
              </button>
              <ThemeButton showLabel />
            </ToolbarMenu>
          </div>
        )}
        <CloseButton
          className="fq-settings-close"
          label={tr("Close Agent settings")}
          onClick={onClose}
        />
      </div>
      {!providerEditor && (
        <div className="fq-settings-viewbar">
          <div role="group" aria-label="Agent settings views">
            <button
              aria-pressed={!showModels}
              onClick={() => setTab("providers")}
            >
              {tr("Providers")}
            </button>
            <button aria-pressed={showModels} onClick={() => openModels()}>
              {tr("Models")}
            </button>
          </div>
          {!showModels && (
            <button
              className="fq-add-provider"
              disabled={locked || settings.busy || !providers?.available}
              onClick={addProvider}
            >
              <UIIcon name="plus" size={15} />
              {tr("Add provider")}
            </button>
          )}
        </div>
      )}
      <div
        className="fq-settings-body"
        data-list={showModels ? "models" : undefined}
      >
        {settings.error && (
          <p role="alert" className="fq-settings-error">
            {settings.error}
            {!providers && !settings.busy && (
              <button onClick={refresh}>{tr("Refresh")}</button>
            )}
          </p>
        )}
        {settings.notice && <p role="status">{settings.notice}</p>}
        {settings.busy && <p role="status">Working…</p>}
        {!usesDsh &&
          !settings.busy &&
          !providers?.ready &&
          backend?.detection.hint && <p>{backend.detection.hint}</p>}
        {showModels ? (
          <>
            <div className="fq-model-filter">
              <label>
                <UIIcon name="search" size={16} />
                <input
                  type="search"
                  aria-label={tr("Search models")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tr("Provider or model name")}
                />
              </label>
              <select
                aria-label={chinese ? "按供应商筛选" : "Filter by provider"}
                value={modelProvider}
                onChange={(e) => {
                  setModelProvider(e.target.value);
                  setSelected("");
                }}
              >
                <option value="">
                  {chinese ? "全部供应商" : "All providers"}
                </option>
                {[...new Set(listModels.map((m) => m.provider))].map(
                  (route) =>
                    route && (
                      <option key={route} value={route}>
                        {providerName(route)}
                      </option>
                    ),
                )}
              </select>
            </div>
            <div
              className="fq-settings-model-list"
              role="radiogroup"
              aria-label="Available Agent models"
            >
              {filteredModels.map((model) => {
                const key = modelKey(model.provider, model.id);
                const isCurrent = currentKey === key;
                const isDefault = defaultKey === key;
                const description = (
                  <span>
                    <strong>{model.label || model.id}</strong>
                    <small>
                      {model.provider && providerName(model.provider)}
                    </small>
                  </span>
                );
                return (
                  <label key={key} data-selected={selectedKey === key}>
                    <input
                      type="radio"
                      name="agent-model"
                      aria-label={
                        (model.provider ? model.provider + " / " : "") +
                        model.id
                      }
                      value={key}
                      checked={selectedKey === key}
                      onChange={() => setSelected(key)}
                    />
                    {description}
                    {isCurrent && <small>{chinese ? "当前" : "Current"}</small>}
                    {isDefault && <small>{tr("Default")}</small>}
                  </label>
                );
              })}
              {!settings.busy && !filteredModels.length && (
                <p>
                  {search.trim()
                    ? "No matching models."
                    : "No models configured"}
                </p>
              )}
            </div>
            {locked && (
              <p>
                Finish the current turn and pending decisions before switching
                models.
              </p>
            )}
          </>
        ) : (
          <>
            {providers?.available === false ? (
              <p>Provider configuration is unavailable in this service.</p>
            ) : (
              <>
                {!providerEditor ? (
                  <div
                    className="fq-settings-provider-list"
                    aria-label={tr("Configured providers")}
                  >
                    {providers?.configured.map((provider) => {
                      const isDefault =
                        settings.activeProvider === provider.route;
                      const active = activeRoute === provider.route;
                      const current =
                        !active && models?.current?.provider === provider.route;
                      const name = providerName(provider.route);
                      return (
                        <article
                          className="fq-provider-row"
                          key={provider.route}
                        >
                          <div className="fq-provider-details">
                            <div className="fq-provider-title">
                              <strong>{name}</strong>
                              {provider.api && (
                                <span className="fq-api-chip">
                                  {{
                                    "anthropic-messages": "Messages",
                                    "openai-completions": "Chat Completions",
                                    "openai-responses": "Responses",
                                  }[provider.api] || provider.api}
                                </span>
                              )}
                              {(current || (active && !isDefault)) && (
                                <small>{tr("Current chat")}</small>
                              )}
                            </div>
                            <div className="fq-route-detail">
                              {!provider.keyConfigured && (
                                <span className="fq-missing-key">
                                  <UIIcon name="info" size={13} />
                                  {chinese ? "未保存密钥" : "No stored key"}
                                </span>
                              )}
                              {provider.baseURL && (
                                <small
                                  className="fq-provider-url"
                                  title={provider.baseURL}
                                >
                                  {provider.baseURL}
                                </small>
                              )}
                            </div>
                          </div>
                          <div className="fq-provider-meta">
                            {(usesDsh || agent.backend === "codex") &&
                              provider.models.length > 0 &&
                              provider.keyConfigured && (
                                <ProviderLatency
                                  key={JSON.stringify([
                                    provider.baseURL,
                                    provider.api,
                                    provider.models[0],
                                  ])}
                                  agent={agent.backend}
                                  route={provider.route}
                                  model={provider.models[0]}
                                />
                              )}
                            <button
                              className="fq-provider-model-link"
                              onClick={() => openModels(provider.route)}
                              aria-label={
                                (chinese ? "查看模型" : "View models") +
                                " · " +
                                name
                              }
                            >
                              {provider.models.length}{" "}
                              {chinese
                                ? "个模型"
                                : provider.models.length === 1
                                  ? "model"
                                  : "models"}
                              <UIIcon name="chevron" size={13} />
                            </button>
                          </div>
                          <div className="fq-provider-actions">
                            {isDefault ? (
                              <span className="fq-provider-indicator">
                                <UIIcon name="check" size={14} />{tr("Default")}
                              </span>
                            ) : (
                              <button
                                className="fq-provider-activate"
                                aria-label={`Set ${name} as default provider`}
                                title={chinese ? "设为默认" : "Set as default"}
                                disabled={
                                  settings.busy ||
                                  locked ||
                                  !provider.models.length
                                }
                                onClick={() =>
                                  void settings.useProvider(
                                    provider.route,
                                    provider.kind,
                                  )
                                }
                              >
                                <span>
                                  {chinese ? "设为默认" : "Set default"}
                                </span>
                              </button>
                            )}
                            <button
                              className="fq-settings-icon"
                              aria-label={`Edit ${name}`}
                              title={tr("Edit provider")}
                              disabled={settings.busy || locked}
                              onClick={() => {
                                settings.selectProvider(
                                  provider.route,
                                  provider.kind,
                                );
                                setProviderEditor("edit");
                              }}
                            >
                              <UIIcon name="edit" size={18} />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                    {providers && !settings.error &&
                      !providers.configured.length &&
                      !settings.busy && (
                        <div className="fq-provider-empty">
                          <strong>No saved providers</strong>
                        </div>
                      )}
                  </div>
                ) : (
                  <fieldset
                    className="fq-settings-provider-fields"
                    disabled={settings.busy || locked || !providers?.available}
                  >
                    <section
                      className="fq-settings-connection"
                      aria-labelledby="fq-settings-connection"
                    >
                      <h3 id="fq-settings-connection">{tr("Connection")}</h3>
                      <div className="fq-settings-connection-fields">
                        <label>
                          {tr("Provider type")}
                          <select
                            value={form.kind}
                            onChange={(e) =>
                              settings.selectProvider(
                                e.target.value === "catalog"
                                  ? providers?.catalog[0]?.route || ""
                                  : "",
                                e.target.value as "catalog" | "custom",
                              )
                            }
                          >
                            <option value="catalog">
                              {tr("Built-in provider")}
                            </option>
                            <option value="custom">
                              {tr("Custom endpoint")}
                            </option>
                          </select>
                        </label>
                        <label>
                          {tr("Provider")}
                          {form.kind === "catalog" ? (
                            <select
                              value={form.route}
                              onChange={(e) =>
                                settings.selectProvider(
                                  e.target.value,
                                  "catalog",
                                )
                              }
                            >
                              {providers?.catalog.map((p) => (
                                <option key={p.route} value={p.route}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              value={form.route}
                              onChange={(e) =>
                                setForm({ ...form, route: e.target.value })
                              }
                              placeholder="my-provider"
                              autoComplete="off"
                            />
                          )}
                        </label>
                        <label className="fq-settings-full-row">
                          {tr("Base URL")}{" "}
                          {form.kind === "catalog" ? "(optional override)" : ""}
                          <input
                            type="url"
                            value={form.baseURL}
                            onChange={(e) =>
                              setForm({ ...form, baseURL: e.target.value })
                            }
                            placeholder="https://api.example.com/v1"
                            autoComplete="off"
                          />
                        </label>
                        <label className="fq-settings-full-row">
                          {tr("API protocol")}
                          <select
                            value={form.api}
                            disabled={Boolean(settings.protocol)}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                api: e.target.value as typeof form.api,
                              })
                            }
                          >
                            {!settings.protocol && form.kind === "catalog" && (
                              <option value="">Provider default</option>
                            )}
                            {!settings.protocol && (
                              <option value="openai-completions">
                                OpenAI Chat Completions
                              </option>
                            )}
                            {(!settings.protocol ||
                              settings.protocol === "openai-responses") && (
                              <option value="openai-responses">
                                OpenAI Responses
                              </option>
                            )}
                            {(!settings.protocol ||
                              settings.protocol === "anthropic-messages") && (
                              <option value="anthropic-messages">
                                Anthropic Messages
                              </option>
                            )}
                          </select>
                        </label>
                        <label className="fq-settings-full-row">
                          {tr("API key")}
                          <input
                            type="password"
                            title={chinese ? "密钥由本地服务保存" : "API keys are stored by the local service."}
                            value={form.apiKey}
                            onChange={(e) =>
                              setForm({ ...form, apiKey: e.target.value })
                            }
                            placeholder={
                              configured?.keyConfigured
                                ? "Leave blank to keep configured key"
                                : "Enter key if required"
                            }
                            autoComplete="new-password"
                            spellCheck={false}
                          />
                        </label>
                      </div>
                    </section>
                    <ProviderModels
                      key={JSON.stringify([
                        form.kind,
                        form.route,
                        form.baseURL,
                        form.api,
                      ])}
                      value={form.models}
                      onChange={(models) =>
                        setForm((current) => ({ ...current, models }))
                      }
                      discovered={settings.discovered}
                      canDiscover={
                        !!form.route.trim() &&
                        (form.kind !== "custom" || !!form.baseURL.trim())
                      }
                      onDiscover={settings.discover}
                    />
                  </fieldset>
                )}
                {locked && (
                  <p>
                    Finish the current turn and pending decisions before saving
                    configuration.
                  </p>
                )}
              </>
            )}
          </>
        )}
        {(startRequested || showModels) && agent.error && (
          <p role="alert" className="fq-settings-error">
            {agent.error}
          </p>
        )}
      </div>
      {showModels ? (
        <footer>
          {!listModels.length ? (
            <button onClick={() => setTab("providers")}>
              Configure provider
            </button>
          ) : (
            <>
              <button
                className={canUseInChat ? "" : "primary"}
                disabled={
                  !chosenProvider ||
                  selectedKey === defaultKey ||
                  locked ||
                  settings.busy
                }
                onClick={() => {
                  if (chosen && chosenProvider)
                    void settings.setDefaultModel(
                      chosenProvider.route,
                      chosen.id,
                    );
                }}
              >
                {chinese ? "设为新对话默认模型" : "Set default for new chats"}
              </button>
              {canSwitchModels && (
                <button
                  className="primary"
                  disabled={!canUseInChat || locked || settings.busy}
                  onClick={async () => {
                    if (
                      chosen &&
                      (await agent.switchModel({
                        provider: chosen.provider,
                        model: chosen.id,
                      }))
                    )
                      onClose();
                  }}
                >
                  Use in this chat
                </button>
              )}
            </>
          )}
        </footer>
      ) : providerEditor ? (
        <footer>
          <button disabled={settings.busy} onClick={closeEditor}>
            {tr("Cancel")}
          </button>
          <button
            className="primary"
            disabled={
              settings.busy ||
              locked ||
              !providers?.available ||
              !form.route.trim() ||
              !providerModelIds(form.models).length ||
              (form.kind === "custom" && !form.baseURL.trim())
            }
            onClick={async () => {
              if (await settings.save()) setProviderEditor(null);
            }}
          >
            {tr("Save provider")}
          </button>
        </footer>
      ) : null}
    </section>
  );
}
