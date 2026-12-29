import type { AgentView } from "../state/agent-view";
import { contextUsage } from "../state/agent-context";
import { useLocale } from "./Locale";

function useContextDisplay(view: AgentView, compacting: boolean) {
  const { t, language } = useLocale();
  const usage = contextUsage(view);
  const policy = view.context?.autoPolicy;
  const threshold = policy?.enabled
    ? Math.round(policy.thresholdRatio * 100)
    : undefined;
  const percent =
    usage.percent === undefined
      ? "—"
      : (usage.sampled ? "≈" : "") + usage.percent + "%";
  const tokens =
    usage.used === undefined && usage.capacity === undefined
      ? t("Usage unavailable")
      : (usage.sampled ? "≈" : "") +
        (usage.used?.toLocaleString(language) ?? "—") +
        " / " +
        (usage.capacity?.toLocaleString(language) ?? "—") +
        " tokens";
  const auto =
    t("Automatic compaction") +
    (threshold !== undefined
      ? " · " + threshold + "%"
      : policy
        ? " · " + t("Off")
        : "");
  const active = compacting || usage.compacting;
  const title = [
    t("Context window") + " · " + percent,
    tokens,
    usage.sampled && t("Last request sample"),
    active ? t("Compacting…") : policy && auto,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    ...usage,
    active,
    tokens,
    auto,
    percentLabel: percent,
    title,
    threshold,
  };
}

export function AgentContextButton({
  buttonRef,
  view,
  compacting,
  onClick,
  expanded,
}: {
  view: AgentView;
  compacting: boolean;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  buttonRef?: React.Ref<HTMLButtonElement>;
  expanded: boolean;
}) {
  const { t } = useLocale();
  const usage = useContextDisplay(view, compacting);
  return (
    <button
      ref={buttonRef}
      type="button"
      className="fq-chat-options fq-context-meter"
      aria-label={t("Conversation options")}
      aria-description={usage.title}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      title={usage.title + "\n" + t("Conversation options")}
      data-high={(usage.fill ?? 0) >= 90 || undefined}
      data-active={usage.active || undefined}
      onClick={onClick}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="8" opacity=".24" />
        <circle
          cx="10"
          cy="10"
          r="8"
          pathLength="100"
          transform="rotate(-90 10 10)"
          strokeDasharray={
            usage.active
              ? "32 68"
              : usage.fill === undefined
                ? "3 7"
                : usage.fill + " 100"
          }
        />
      </svg>
      {usage.active ? t("Compacting") : usage.percentLabel}
    </button>
  );
}

export function AgentContextUsage({
  view,
  onCompact,
  onConfigure,
  disabled,
  compacting,
}: {
  view: AgentView;
  onCompact: () => void;
  onConfigure: () => void;
  disabled: boolean;
  compacting: boolean;
}) {
  const { t } = useLocale();
  const usage = useContextDisplay(view, compacting);
  return (
    <section className="fq-usage-controls">
      <div className="fq-context-reading">
        <strong>
          {t("Context window")} · {usage.percentLabel}
        </strong>
        <span title={usage.sampled ? t("Last request sample") : undefined}>
          {usage.tokens}
        </span>
      </div>
      {usage.fill !== undefined && (
        <div
          className="fq-agent-ctx-track"
          role="progressbar"
          aria-label={t("Context window usage")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={usage.fill}
          aria-valuetext={usage.percentLabel}
          data-high={usage.fill >= 90 || undefined}
        >
          <i style={{ width: usage.fill + "%" }} />
          {usage.threshold !== undefined && (
            <b style={{ left: usage.threshold + "%" }} />
          )}
        </div>
      )}
      <div className="fq-agent-ctx">
        <button
          className="fq-agent-auto-policy"
          onClick={onConfigure}
          aria-label={t("Configure automatic compaction")}
        >
          {usage.auto}
        </button>
        {usage.active ? (
          <span role="status">{t("Compacting…")}</span>
        ) : (
          view.context?.compactSupported && (
            <button
              className="fq-agent-compact"
              disabled={disabled}
              onClick={onCompact}
              aria-label={t("Compact context")}
              title={
                disabled
                  ? t(
                      "Finish the current turn and pending decisions before compacting.",
                    )
                  : t("Summarization may use model tokens")
              }
            >
              {t("Compact now")}
            </button>
          )
        )}
      </div>
    </section>
  );
}
