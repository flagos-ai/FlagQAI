import { budgetPercent } from "../state/task-usage";
import { useState } from "react";
import type { BudgetReading, TaskBudget } from "../../../../packages/sdk/index.d.ts";
import { useLocale } from "./Locale";

export function TaskBudgetSettings({ value, save, disabled, project }: {
  project?: boolean;
  value?: TaskBudget;
  save: (value?: TaskBudget) => boolean | Promise<boolean>;
  disabled: boolean;
}) {
  const { language, chinese: cn } = useLocale();
  const [tokens, setTokens] = useState(String(value?.tokens ?? ""));
  const [seconds, setSeconds] = useState(String(value?.seconds ?? ""));
  const [amount, setAmount] = useState(String(value?.amount ?? ""));
  const [currency, setCurrency] = useState<"USD" | "CNY">(value?.currency ?? "USD");
  const [failed, setFailed] = useState(false);
  const invalid = (!!seconds && (!/^\d+$/.test(seconds) || Number(seconds) < 1 || Number(seconds) > 2147483)) ||
    (!!tokens && (!/^\d+$/.test(tokens) || !Number.isSafeInteger(Number(tokens)) || Number(tokens) < 1)) ||
    (!!amount && (!/^(?:\d+\.?\d*|\.\d+)$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0));
  const changed = seconds !== String(value?.seconds ?? "") || tokens !== String(value?.tokens ?? "") || amount !== String(value?.amount ?? "") ||
    (!!amount && currency !== value?.currency);
  const label = [value?.tokens && value.tokens.toLocaleString(language) + " tokens",
    value?.amount && value.currency + " " + value.amount, value?.seconds && value.seconds + (cn ? " 秒" : "s")].filter(Boolean).join(" · ");
  const [saving, setSaving] = useState(false);
  async function apply(clear = false) {
    const count = tokens ? Number(tokens) : undefined;
    const time = seconds ? Number(seconds) : undefined;
    const next: TaskBudget | undefined = clear || (!tokens && !amount && !seconds) ? undefined :
      amount ? { seconds: time, tokens: count, amount: Number(amount), currency } : { tokens: count, seconds: time };
    setSaving(true);
    const saved = await save(next);
    setSaving(false);
    if (!saved) { setFailed(true); return; }
    setFailed(false);
    setTokens(String(next?.tokens ?? ""));
    setSeconds(String(next?.seconds ?? ""));
    setAmount(String(next?.amount ?? ""));
  }
  return (
    <details className="fq-context-history fq-budget">
      <summary>{project ? (cn ? "项目预算" : "Project budget") : (cn ? "每轮预算" : "Turn budget")} · {label || (cn ? "关闭" : "Off")}</summary>
      <fieldset disabled={disabled || saving} onKeyDown={e => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          e.stopPropagation();
          if (changed && !invalid) apply();
        }
      }}>
        <label>{cn ? "Token 上限" : "Token limit"}
          <input inputMode="numeric" placeholder="—" value={tokens}
            onChange={e => setTokens(e.target.value.trim())} />
        </label>
        <label>{cn ? "费用上限" : "Cost limit"}
          <input inputMode="decimal" placeholder="—" value={amount}
            onChange={e => setAmount(e.target.value.trim())} />
        </label>
        <select aria-label={cn ? "预算币种" : "Budget currency"} value={currency}
          onChange={e => setCurrency(e.target.value === "CNY" ? "CNY" : "USD")}>
          <option>USD</option><option>CNY</option>
        </select>
        <label>{cn ? "时长上限（秒）" : "Time limit (s)"}
          <input inputMode="numeric" placeholder="—" value={seconds}
            onChange={e => setSeconds(e.target.value.trim())} />
        </label>
        <span>{cn ? "80% 提醒，达限请求停止。等待计入时长，用量延迟上报可能超额。"
          : "Warn at 80% and request stop at 100%. Time includes waits. Late reports can overshoot."}</span>
        {invalid && <span role="alert">{cn ? "请输入正整数 Token、秒数（至多 2147483）或正数费用" : "Use positive whole tokens or seconds (max 2147483), or a positive cost."}</span>}
        {failed && <span role="alert">{cn ? "预算未保存" : "Budget could not be saved."}</span>}
        {value && <button type="button" onClick={() => apply(true)}>{cn ? "关闭预算" : "Disable budget"}</button>}
        <button type="button" disabled={!changed || invalid} onClick={() => apply()}>{cn ? "保存预算" : "Save budget"}</button>
      </fieldset>
    </details>
  );
}

export function BudgetNotice({ reading }: { reading?: BudgetReading }) {
  const { chinese: cn } = useLocale();
  if (!reading) return null;
  const { state, metric, ratio, costUnavailable } = reading;
  const label = metric === "time" ? (cn ? "时间预算" : "Time budget") : metric === "tokens" ? (cn ? "Token 预算" : "Token budget") : (cn ? "费用预算" : "Cost budget");
  const text = {
    tracking: "",
    warning: cn ? "接近上限" : "Near limit",
    reached: cn ? "已达上限" : "Limit reached",
    stopping: cn ? "已达上限，正在停止" : "Limit reached, stopping…",
    stopped: cn ? "已达上限，任务已停止" : "Limit reached, task stopped",
    unconfirmed: cn ? "停止未确认，请检查任务" : "Stop unconfirmed. Check task status.",
  }[state];
  const detail = text && label + (reading.estimated ? " ≈ " : " ") + budgetPercent(ratio ?? 0) + "% · " + text;
  const missing = !text && (costUnavailable
    ? (cn ? "暂无匹配币种的本轮费用" : "Turn cost unavailable in this currency")
    : reading.tokensUnavailable && (cn ? "等待本轮 Token 用量" : "No token data for this turn yet"));
  if (!detail && !missing) return null;
  return <div className="fq-budget-notice" role="status">{detail || missing}</div>;
}
