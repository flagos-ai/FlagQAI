import { useMenuNavigation } from "../hooks/useMenuNavigation";
import { useLocale } from "./Locale";
import { useEffect, useId, useRef, useState } from "react";
import { harnessClient } from "../api/harness";
import type { AgentConversation } from "../hooks/useAgentConversation";
import { UIIcon } from "./UIIcon";

type ModelCatalog = Awaited<ReturnType<typeof harnessClient.listSessionModels>>;

export function AgentModelSelect({
  agent,
  disabled,
  settingsOpen,
}: {
  agent: AgentConversation;
  disabled: boolean;
  settingsOpen: boolean;
}) {
  const navigateMenu = useMenuNavigation();
  const { t: tr } = useLocale();
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [failed, setFailed] = useState(false);
  const sessionId = agent.session?.id;
  const currentModel = agent.view.model || catalog?.current?.model;
  const connected = agent.phase === "connected";

  useEffect(() => {
    if (!sessionId || !connected || settingsOpen) return;
    const request = new AbortController();
    void harnessClient
      .listSessionModels(sessionId, { signal: request.signal })
      .then((result) => {
        if (!request.signal.aborted) {
          setCatalog(result);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      });
    return () => request.abort();
  }, [sessionId, connected, agent.view.model, settingsOpen]);

  const modelsById = new Map<string, ModelCatalog["models"][number]>();
  const preferredProvider = catalog?.current?.provider;
  for (const model of catalog?.available ? catalog.models : []) {
    modelsById.set(JSON.stringify([model.provider, model.id]), model);
  }
  const models = [...modelsById.values()];
  const currentEntry =
    models.find(
      (m) => m.id === currentModel && m.provider === preferredProvider,
    ) ?? models.find((m) => m.id === currentModel);
  const ambiguous = (id: string) =>
    models.filter((m) => m.id === id).length > 1;
  const placeholder =
    (currentModel && currentEntry?.provider && ambiguous(currentModel)
      ? currentEntry.provider + " / " + currentModel
      : currentModel) ||
    (!sessionId
      ? tr("Model")
      : failed
        ? tr("Models unavailable")
        : tr("Choose model"));

  const canChoose = connected && !disabled && !failed && models.length > 0;

  const positionMenu = (popup: HTMLDivElement) => {
    const bounds = trigger.current?.getBoundingClientRect();
    if (!bounds) return;
    const width = Math.min(282, window.innerWidth - 24);
    const left = Math.max(
      12,
      Math.min(bounds.right - width, window.innerWidth - width - 12),
    );
    const above = bounds.top - 18;
    const below = window.innerHeight - bounds.bottom - 18;
    const opensUp = above >= Math.min(252, below);
    Object.assign(popup.style, {
      width: `${width}px`,
      left: `${left}px`,
      bottom: opensUp ? `${window.innerHeight - bounds.top + 6}px` : "auto",
      top: opensUp ? "auto" : `${bounds.bottom + 6}px`,
      maxHeight: `${Math.min(324, Math.max(0, opensUp ? above : below))}px`,
    });
  };

  useEffect(() => {
    const popup = menu.current;
    if (!open || !popup) return;
    if (!canChoose || settingsOpen) {
      popup.hidePopover();
      return;
    }
    const place = () => positionMenu(popup);
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, canChoose, settingsOpen]);

  return (
    <div className="fq-composer-model">
      <button
        ref={trigger}
        type="button"
        className="fq-composer-model-trigger"
        aria-label={tr("Choose Agent model")}
        title={
          !sessionId ? tr("Start a chat to choose its model") : placeholder
        }
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey
          )
            return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            menu.current?.showPopover();
          }
        }}
        disabled={!canChoose}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        popoverTarget={menuId}
      >
        <span>{placeholder}</span>
        <UIIcon name="chevron" size={12} />
      </button>
      <div
        id={menuId}
        ref={menu}
        className="fq-composer-model-menu"
        popover="auto"
        role="menu"
        aria-label={tr("Select model")}
        onToggle={(event) => {
          const popup = event.currentTarget;
          const shown = popup.matches(":popover-open");
          setOpen(shown);
          if (shown) {
            positionMenu(popup);
            const initial =
              popup.querySelector<HTMLButtonElement>("[aria-checked=true]") ??
              popup.querySelector("button");
            initial?.focus();
          }
        }}
        onBlur={(event) => {
          if (
            event.relatedTarget &&
            !event.currentTarget.contains(event.relatedTarget)
          )
            event.currentTarget.hidePopover();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.hidePopover();
            trigger.current?.focus();
            return;
          }
          navigateMenu(event, event.currentTarget);
        }}
      >
        {models.map((model) => {
          const selected = model === currentEntry;
          return (
            <button
              key={JSON.stringify([model.provider, model.id])}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              title={model.provider}
              tabIndex={-1}
              onClick={() => {
                menu.current?.hidePopover();
                trigger.current?.focus();
                if (!selected)
                  void agent.switchModel({
                    provider: model.provider,
                    model: model.id,
                  });
              }}
            >
              <span>
                {model.provider && ambiguous(model.id)
                  ? model.provider + " / "
                  : ""}
                {model.label || model.id}
              </span>
              {selected && <UIIcon name="check" size={15} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
