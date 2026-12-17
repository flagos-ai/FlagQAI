import { useEffect, useRef, useState } from "react";
import type { ProviderState } from "../../../../packages/sdk/index.d.ts";
import { harnessClient } from "../api/harness";
import type { AgentConversation } from "./useAgentConversation";
import {
  blankProvider,
  providerInput,
  providerModelIds,
  type ProviderForm,
} from "../state/agent-settings";
type ModelCatalog = Awaited<ReturnType<typeof harnessClient.listSessionModels>>;
export function useAgentSettings(agent: AgentConversation) {
  const backendId = agent.backend;
  const providerOptions = { backendId };
  const protocol =
    backendId === "codex"
      ? "openai-responses"
      : backendId === "claude"
        ? "anthropic-messages"
        : undefined;
  const currentSession =
    agent.session?.backendId === backendId ? agent.session : null;
  const [providers, setProviders] = useState<ProviderState | null>(null),
    [models, setModels] = useState<ModelCatalog | null>(null),
    [form, setForm] = useState(blankProvider),
    [discovered, setDiscovered] = useState<
      Array<{ id: string; name?: string }>
    >([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [lastSavedRoute, setLastSavedRoute] = useState("");
  const live = useRef(true),
    operation = useRef(false);
  const requestVersion = useRef(0);
  const load = async () => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      const [p, m] = await Promise.all([
        harnessClient.listProviders(providerOptions),
        currentSession
          ? harnessClient.listSessionModels(currentSession.id)
          : Promise.resolve(null),
      ]);
      if (live.current) {
        setProviders(p);
        setModels(m);
        setForm((previous) => {
          if (previous.route) return previous;
          const existing =
            p.configured.find(
              (item) => item.route === (p.active || m?.current?.provider),
            ) || p.configured[0];
          return existing
            ? {
                kind: existing.kind,
                route: existing.route,
                baseURL: existing.baseURL || "",
                api:
                  protocol ||
                  existing.api ||
                  (existing.kind === "custom" ? "openai-completions" : ""),
                apiKey: "",
                models: existing.models.join("\n"),
              }
            : {
                ...previous,
                route: p.catalog[0]?.route || "",
                api: protocol || "",
              };
        });
      }
    } catch (problem) {
      if (live.current)
        setError(
          problem instanceof Error
            ? problem.message
            : "Cannot load Agent settings.",
        );
    } finally {
      operation.current = false;
      if (live.current) setBusy(false);
    }
  };
  useEffect(() => {
    live.current = true;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) void load();
    });
    return () => {
      mounted = false;
      live.current = false;
      requestVersion.current++;
    };
  }, [agent.session?.id]);
  const draftFor = (
    route: string,
    kind: ProviderForm["kind"],
  ): ProviderForm => {
    const existing = providers?.configured.find((p) => p.route === route);
    return {
      kind,
      route,
      baseURL: existing?.baseURL || "",
      api:
        protocol ||
        existing?.api ||
        (kind === "custom" ? "openai-completions" : ""),
      apiKey: "",
      models: existing?.models.join("\n") || "",
    };
  };
  const selectProvider = (route: string, kind: ProviderForm["kind"]) => {
    requestVersion.current++;
    setDiscovered([]);
    setError("");
    setNotice("");
    setForm(draftFor(route, kind));
  };
  const discover = async () => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setDiscovered([]);
    const version = ++requestVersion.current;
    try {
      const list = await harnessClient.discoverProviderModels(
        providerInput(form),
        providerOptions,
      );
      if (live.current && version === requestVersion.current) {
        setDiscovered(list);
        if (!list.length)
          setNotice("No models returned. Enter model IDs manually.");
      }
    } catch (problem) {
      if (live.current && version === requestVersion.current)
        setError(
          problem instanceof Error
            ? problem.message
            : "Model discovery failed.",
        );
    } finally {
      operation.current = false;
      if (live.current) setBusy(false);
    }
  };
  const save = async (draft = form, updateEditor = true) => {
    if (operation.current) return false;
    operation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const ids = providerModelIds(draft.models);
      if (!ids.length)
        throw new Error("Choose or enter at least one model ID.");
      const input = providerInput(draft);
      const saved = await harnessClient.configureProvider(
        { ...input, models: ids },
        providerOptions,
      );
      if (live.current) {
        setLastSavedRoute(saved.route);
        if (updateEditor) setForm((previous) => ({ ...previous, apiKey: "" }));
        setNotice("Provider saved as the default for new chats.");
        setProviders(
          (previous) =>
            previous && {
              ...previous,
              ready: previous.ready || saved.keyConfigured || Boolean(protocol),
              configured: [
                {
                  route: saved.route,
                  kind: draft.kind,
                  baseURL: input.baseURL,
                  api: input.api,
                  models: ids,
                  keyConfigured: saved.keyConfigured,
                },
                ...previous.configured.filter(
                  (item) => item.route !== saved.route,
                ),
              ],
              ...(protocol ? { active: saved.route } : {}),
            },
        );
      }
      try {
        const [p, m] = await Promise.all([
          harnessClient.listProviders(providerOptions),
          currentSession
            ? harnessClient.listSessionModels(currentSession.id)
            : Promise.resolve(null),
        ]);
        if (live.current) {
          setProviders(p);
          setModels(m);
        }
      } catch {
        if (live.current)
          setNotice("Provider saved. Refresh to read its latest status.");
      }
      return true;
    } catch (problem) {
      if (live.current)
        setError(
          problem instanceof Error
            ? problem.message
            : "Provider configuration failed.",
        );
      return false;
    } finally {
      operation.current = false;
      if (live.current) setBusy(false);
    }
  };
  return {
    providers,
    activeProvider: providers?.active || lastSavedRoute,
    protocol,
    models,
    form,
    setForm,
    discovered,
    busy,
    error,
    notice,
    load,
    selectProvider,
    discover,
    save,
    useProvider: (route: string, kind: ProviderForm["kind"]) =>
      save(draftFor(route, kind), false),
    setDefaultModel: (route: string, model: string) => {
      const provider = providers?.configured.find(
        (entry) => entry.route === route,
      );
      if (!provider?.models.includes(model)) return Promise.resolve(false);
      return save(
        {
          ...draftFor(route, provider.kind),
          models: [model, ...provider.models.filter((id) => id !== model)].join(
            "\n",
          ),
        },
        false,
      );
    },
  };
}
