import { useEffect, useState } from "react";
import type { TaskChecks, AgentUsage, SessionActivity } from "../../../../packages/sdk/index.d.ts";
import { budgetMeters, budgetPercent, elapsedMs, tokenCount, usageCost } from "../state/task-usage";
import { workDuration } from "../state/agent-turns";
import { useLocale } from "./Locale";

type Reading = Pick<SessionActivity, "task" | "usage" | "sessionUsage" | "budget"> & { running: boolean };

export function TaskElapsed({ task, running }: Pick<Reading, "task" | "running">) {
  const [now, tick] = useState(Date.now);
  const live = running && !!task && !task.outcome && task.endedAt === undefined;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  return <ElapsedLabel ms={elapsedMs(task, running, now)} />;
}

export function ElapsedLabel({ ms }: { ms?: number }) {
  const { chinese: cn } = useLocale();
  if (ms === undefined) return null;
  return <span title={cn ? "本轮耗时（含等待）" : "Elapsed time including waits"}>
    {ms < 1000 ? ms + " ms" : workDuration(ms)}
  </span>;
}

export function UsageRow({ name, usage }: { name: React.ReactNode; usage: AgentUsage }) {
  const { language, chinese: cn } = useLocale();
  const { cost, input, output, cacheRead = 0, cacheWrite = 0 } = usage;
  const amount = usageCost(cost, language);
  const source = cost?.source === "estimate"
    ? (cn ? "按内置价格估算" : "Estimated using built-in rates")
    : (cn ? "服务端报告" : "Reported by backend");
  return (
    <div className="fq-usage-row">
      <strong>{name}</strong>
      <span>{tokenCount(usage, language)}</span>
      <span title={amount ? source : undefined}>{amount ?? (cn ? "费用未知" : "Cost unavailable")}</span>
      {input !== undefined && output !== undefined && <span>
        {cn ? "输入 " : "In "}{input.toLocaleString(language)} · {cn ? "输出 " : "Out "}{output.toLocaleString(language)}
        {cacheRead > 0 && (cn ? " · 缓存读取 " : " · Cache read ") + cacheRead.toLocaleString(language)}
        {cacheWrite > 0 && (cn ? " · 缓存写入 " : " · Cache write ") + cacheWrite.toLocaleString(language)}
      </span>}
    </div>
  );
}

function BudgetMeters({ budget, turn }: { budget: NonNullable<Reading["budget"]>; turn?: AgentUsage }) {
  const { language, chinese: cn } = useLocale();
  return <div className="fq-task-meters">
    {budgetMeters(budget, turn).map(({ unit, limit, used, estimated, ratio, level }) => {
      const tokens = unit === "tokens";
      const time = unit === "seconds";
      const name = time ? (cn ? "时间预算" : "Time budget") : tokens ? (cn ? "Token 预算" : "Token budget") : (cn ? "费用预算" : "Cost budget");
      const cap = limit.toLocaleString(language, { maximumSignificantDigits: 17 });
      const label = time ? cap + (cn ? " 秒" : "s") : tokens ? cap + " tokens" : unit + " " + cap;
      const percent = ratio === undefined ? undefined : budgetPercent(ratio);
      const value = percent === undefined ? "—" : (estimated ? "≈ " : "") +
        (percent > 999 ? ">999%" : percent === 0 && used ? "<1%" : percent + "%");
      const left = used === undefined ? undefined : Math.max(0, limit - used);
      const remaining = left === undefined ? "" : (estimated ? "≈ " : "") +
        (time ? Math.ceil(left) : left).toLocaleString(language, { maximumSignificantDigits: 8 }) +
        (time ? (cn ? " 秒" : "s") : " " + unit);
      const detail = used === undefined ? (cn ? "暂无本轮用量" : "No matching turn data") :
        (estimated ? "≈ " : "") + used.toLocaleString(language, { maximumSignificantDigits: 8 }) + " / " + label + " · " + remaining + (cn ? " 可用" : " left");
      return <div className="fq-task-meter" key={unit} data-level={level} title={detail}>
        <span>{remaining ? remaining + (cn ? " 可用" : " left") : (cn ? "上限 " : "Limit ") + label}</span>
        <span className="fq-task-track" role={ratio === undefined ? undefined : "meter"}
          aria-label={ratio === undefined ? undefined : name}
          aria-valuemin={ratio === undefined ? undefined : 0}
          aria-valuemax={ratio === undefined ? undefined : 100}
          aria-valuenow={ratio === undefined ? undefined : Math.min(100, ratio * 100)}
          aria-valuetext={ratio === undefined ? undefined : value + " · " + detail}>
          {ratio !== undefined && <span style={{width: Math.min(100, ratio * 100) + "%"}} />}
        </span>
        <span>{value}{ratio === undefined && <span className="fq-sr-only">{detail}</span>}</span>
      </div>;
    })}
  </div>;
}

export function AgentTaskUsage(props: Reading) {
  return <>
    <UsageDetails {...props} />
    {props.task?.checks && <CheckResults checks={props.task.checks} />}
  </>;
}

export function CheckResults({checks}: {checks: TaskChecks}) {
  const { chinese: cn } = useLocale();
  return <details className="fq-task-scope">
      <summary>{cn ? "检查" : "Checks"} · {[
        checks.passed && (cn ? checks.passed + " 通过" : checks.passed + " passed"),
        checks.failed && (cn ? checks.failed + " 失败" : checks.failed + " failed"),
        checks.unknown && (cn ? checks.unknown + " 未确认" : checks.unknown + " unconfirmed"),
      ].filter(Boolean).join(" · ")}</summary>
      <ul>{checks.recent.map(({name, status}, i) =>
        <li key={i}>{name} · {status === "passed" ? (cn ? "通过" : "Passed") :
          status === "failed" ? (cn ? "失败" : "Failed") : (cn ? "未确认" : "Unconfirmed")}</li>)}</ul>
  </details>;
}

function UsageDetails({ task, running, usage, sessionUsage, budget }: Reading) {
  const { language, chinese: cn } = useLocale();
  if (!task) return null;
  const turn = usage?.turn === task.turn ? usage : undefined;
  const elapsed = <TaskElapsed task={task} running={running} />;
  const meters = budget && <BudgetMeters budget={budget} turn={turn} />;
  if (!turn && !sessionUsage)
    return <><div className="fq-task-clock">{elapsed}</div>{meters}</>;
  const value = usageCost(turn?.cost, language);
  return (
    <><details className="fq-context-history fq-task-usage">
      <summary>
        {elapsed}
        {turn && <span>{tokenCount(turn, language)}</span>}
        {value && <span>{value}</span>}
        <span className={turn ? "fq-sr-only" : undefined}>{cn ? "用量与费用" : "Usage & cost"}</span>
      </summary>
      <UsageRow name={cn ? "第 " + task.turn + " 轮" : "Turn " + task.turn} usage={turn ?? {}} />
      {sessionUsage && <UsageRow name={cn ? "会话累计" : "Session total"} usage={sessionUsage} />}
    </details>{meters}</>
  );
}
