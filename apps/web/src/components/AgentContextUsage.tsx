import { TaskBudgetSettings } from "./TaskBudget";
import type { TaskBudget } from "../../../../packages/sdk/index.d.ts";
import { useState } from "react";
import { ElapsedLabel, TaskElapsed, UsageRow } from "./AgentTaskUsage";
import { budgetPercent, tokenCount } from "../state/task-usage";
import { enabledNotifications, setNotifications } from "../state/agent-notifications";
import type { AgentView } from "../state/agent-view";
import { contextUsage } from "../state/agent-context";
import { useLocale } from "./Locale";

function useContextDisplay(view: AgentView, compacting: boolean) {
  const { t, language, chinese: cn } = useLocale();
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
  const remaining = usage.remaining === undefined ? undefined :
    (usage.sampled ? "≈" : "") + usage.remaining.toLocaleString(language) +
    (cn ? " tokens 可用" : " tokens left");
  const title = [
    t("Context window") + " · " + percent,
    tokens,
    remaining,
    usage.sampled && t("Last request sample"),
    active ? t("Compacting…") : policy && auto,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    ...usage,
    active,
    tokens,
    remaining,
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
  const { t, chinese: cn } = useLocale();
  const usage = useContextDisplay(view, compacting);
  const ratio = view.budget?.ratio;
  const percent = ratio === undefined ? undefined : budgetPercent(ratio);
  const title = usage.title + (percent === undefined ? "" : "\n" + (cn ? "本轮预算 " : "Turn budget ") + percent + "%");
  return (
    <button
      ref={buttonRef}
      type="button"
      className="fq-chat-options fq-context-meter"
      aria-label={t("Conversation options")}
      aria-description={title}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      title={title + "\n" + t("Conversation options")}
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
      {percent !== undefined && <span className="fq-budget-strip" data-state={view.budget?.state} aria-hidden="true">
        <i style={{width: Math.min(100, percent) + "%"}} />
      </span>}
    </button>
  );
}

export function AgentContextUsage({
  budget, saveBudget,
  view,
  onCompact,
  onConfigure,
  disabled,
  compacting,
}: {
  view: AgentView;
  budget?: TaskBudget;
  saveBudget: (value?: TaskBudget) => boolean;
  onCompact: () => void;
  onConfigure: () => void;
  disabled: boolean;
  compacting: boolean;
}) {
  const { t, chinese: cn, language } = useLocale();
  const usage = useContextDisplay(view, compacting);
  const progress = view.context?.compaction;
  const history = view.metrics?.compactions ?? [];
  const times = new Map(Object.values(view.turnTimings ?? {}).map(t => [t.turn, t.durationMs]));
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
      {usage.remaining && <div className="fq-context-reading">
        <span>{usage.remaining}</span>
        {usage.sampled && <span>{t("Last request sample")}</span>}
      </div>}
      <div className="fq-agent-ctx">
        <button
          className="fq-agent-auto-policy"
          onClick={onConfigure}
          aria-label={t("Configure automatic compaction")}
        >
          {usage.auto}
        </button>
        {usage.active ? (
          <span role="status" aria-live="off">
            {progress?.phase === "summary"
              ? (cn ? "生成摘要" : "Summarizing") + " · " + progress.outputChars.toLocaleString(language) + (cn ? " 字符" : " chars")
              : progress ? (cn ? "读取上下文…" : "Reading context…") : t("Compacting…")}
          </span>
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
      {history.length > 0 && (
        <details className="fq-context-history">
          <summary>{cn ? "压缩记录" : "Compaction history"} · {history.length}</summary>
          {history.map((item, i) => (
            <div key={item.endedAt + "-" + i}>
              <time title={new Date(item.endedAt).toLocaleString(language)}>
                {new Date(item.endedAt).toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" })}
              </time>
              <span>{item.trigger === "manual" ? (cn ? "手动" : "Manual") : item.trigger === "auto" ? (cn ? "自动" : "Auto") : ""}
                {" · "}{item.outcome === "failed" ? (cn ? "失败" : "Failed") : item.outcome === "replaced"
                  ? (cn ? "已压缩" : "Compacted") : (cn ? "已结束" : "Ended")}</span>
              {item.preTokens !== undefined && item.postTokens !== undefined &&
                <span>{item.preTokens.toLocaleString(language)} → {item.postTokens.toLocaleString(language)}
                  {item.outcome === "replaced" && item.preTokens > item.postTokens &&
                    " · −" + (item.preTokens - item.postTokens).toLocaleString(language)}
                </span>}
            </div>
          ))}
        </details>
      )}
      {view.metrics && (view.metrics.session || view.metrics.turns.length > 0) && (
        <details className="fq-context-history">
          <summary>{cn ? "用量与费用" : "Usage & cost"}
            {view.metrics.session && " · " + tokenCount(view.metrics.session, language)}
          </summary>
          {view.metrics.session && <UsageRow name={cn ? "会话" : "Session"} usage={view.metrics.session} />}
          {view.metrics.turns.map(item =>
            <UsageRow key={item.turn} name={<>
              {cn ? "第 " + item.turn + " 轮" : "Turn " + item.turn}
              {" "}{view.task?.turn === item.turn
                ? <TaskElapsed task={view.task} running={view.working} />
                : <ElapsedLabel ms={times.get(item.turn)} />}
            </>} usage={item} />)}
        </details>
      )}
      <TaskBudgetSettings value={budget} save={saveBudget} disabled={disabled} />
      {typeof Notification !== "undefined" && <NotificationSetting />}
    </section>
  );
}

function NotificationSetting() {
  const { chinese: cn } = useLocale();
  const [on, setOn] = useState(enabledNotifications);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const denied = Notification.permission === "denied";
  return (
    <label className="fq-notification-setting">
      {cn ? "后台任务通知" : "Background task notifications"}
      {denied || failed ? <span role="status">{cn ? "通知不可用" : "Unavailable"}</span> : null}
      <input type="checkbox" checked={on && !denied} disabled={denied || busy}
        onChange={async () => {
          setBusy(true);
          try {
            const saved = await setNotifications(!on);
            if (saved) setOn(!on);
            setFailed(!saved);
          } catch { setFailed(true); }
          finally { setBusy(false); }
        }} />
    </label>
  );
}
