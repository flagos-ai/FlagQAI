import { useState, useEffect } from "react";
import {
  listSearches,
  loadPlans,
  type SearchRecord,
} from "../state/optimization-history";
import {
  SynthesisFrontier,
  planTitle,
  metricName,
  type SearchPlan,
} from "./SynthesisFrontier";
import { SynthesisDiff } from "./SynthesisDiff";
import { useLocale } from "./Locale";
export function statusText(s: SearchRecord["status"], cn: boolean) {
  return {
    checkpoint: cn ? "部分结果" : "Partial",
    completed: cn ? "已完成" : "Completed",
    stopped: cn ? "已停止" : "Stopped",
    duplicate: cn ? "候选重复" : "Repeated candidate",
    plateau: cn ? "连续两轮未改善" : "No gain for two rounds",
    failed: cn ? "未完成" : "Failed",
  }[s];
}
export function OptimizationHistory({
  restore,
}: {
  restore: (p: SearchPlan, name: string, id: string) => void;
}) {
  const { chinese: cn } = useLocale();
  const [records, list] = useState<SearchRecord[]>();
  const [record, select] = useState<SearchRecord>();
  const [plans, setPlans] = useState<SearchPlan[]>([]);
  const [index, pick] = useState(0);
  const [failed, fail] = useState(false);
  useEffect(() => {
    let alive = true;
    listSearches()
      .then((rows) => {
        if (alive) {
          list(rows);
          select(rows[0]);
        }
      })
      .catch(() => alive && fail(true));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!record) return;
    let alive = true;
    loadPlans(record)
      .then((items) => {
        if (alive) {
          setPlans(items);
          pick(record.best);
        }
      })
      .catch(() => alive && fail(true));
    return () => {
      alive = false;
    };
  }, [record]);
  const base = plans[0],
    plan = plans[index];
  return (
    <div className="fq-opt-archive">
      <p>
        {cn
          ? "历史记录保存在本浏览器中。恢复会新建副本，保留当前草稿。"
          : "Saved in this browser. Restoring creates a copy and keeps your current draft."}
      </p>
      {failed && (
        <p role="alert">
          {cn ? "无法读取历史记录。" : "Could not load saved results."}
        </p>
      )}
      {records?.length === 0 && (
        <p>{cn ? "暂无优化记录。" : "No saved searches yet."}</p>
      )}
      <div className="fq-archive-grid">
        <nav aria-label="Saved searches">
          {records?.map((r) => (
            <button
              key={r.id}
              aria-pressed={r === record}
              onClick={() => {
                if (r !== record) {
                  fail(false);
                  setPlans([]);
                  select(r);
                }
              }}
            >
              <b>{r.name}</b>
              <small>
                {new Date(r.time).toLocaleString()} ·{" "}
                {r.agent === "dsh"
                  ? "DSH"
                  : r.agent === "codex"
                    ? "Codex"
                    : r.agent}
              </small>
              <small>
                {statusText(r.status, cn)} · {r.count} {cn ? "方案" : "plans"}
              </small>
            </button>
          ))}
        </nav>
        {record && plan && (
          <div>
            <header>
              <h3>
                {metricName(record.priority, cn)} · {record.rounds}/
                {record.limit}{" "}
                {cn ? "轮" : record.limit === 1 ? "round" : "rounds"}
              </h3>
              <button onClick={() => restore(base, record.name, record.id)}>
                {cn ? "恢复基线" : "Restore baseline"}
              </button>
              <button
                className="primary"
                disabled={!index}
                onClick={() => restore(plan, record.name, record.id)}
              >
                {cn ? "恢复所选版本" : "Restore selected"}
              </button>
            </header>
            <p>
              #{index} · {planTitle(plan, cn)} · {plan.qubits}q ·{" "}
              {metricName("depth", cn)} {plan.depth} · {plan.pairs} 2Q ·{" "}
              {plan.gates} {cn ? "门" : "gates"} · x: UInt({plan.settings.x}),
              y: UInt({plan.settings.y})
            </p>
            <SynthesisFrontier
              key={record.id}
              base={base}
              history={plans.slice(1)}
              selected={plan}
              goal={record.priority}
              across={record.scope === "all"}
              pending={false}
              choose={(p) => pick(p.index)}
            />
            {record.failures.length > 0 && (
              <details>
                <summary>
                  {cn ? "未通过的方案" : "Excluded attempts"} (
                  {record.failures.length})
                </summary>
                {record.failures.map((m, i) => (
                  <p key={i}>{m}</p>
                ))}
              </details>
            )}
          </div>
        )}
      </div>
      {plan && (
        <>
          <div className="fq-opt-code">
            {[base, plan].map((p, i) => (
              <div key={i}>
                <h3>{i ? "#" + index : cn ? "基线" : "Baseline"}</h3>
                <pre>{p.code}</pre>
              </div>
            ))}
          </div>
          <SynthesisDiff key={plan.program.id} base={base} candidate={plan} />
        </>
      )}
    </div>
  );
}
