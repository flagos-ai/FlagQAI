import { useEffect, useRef, useState } from "react";
import type { TaskBudget } from "../../../../packages/sdk/index.d.ts";
import { sourceControlRequest } from "../api/source-control";
import { budgetPercent } from "../state/task-usage";
import { workDuration } from "../state/agent-turns";
import { useLocale } from "./Locale";
import { TaskBudgetSettings } from "./TaskBudget";

type Charge = { amount:number; currency:string; estimated:boolean };
type Usage = { tokens:number|null; elapsed:number|null; charges:Charge[] };
type Session = Usage & { backend:string; id:string; count:number;
  turns:(Partial<Charge> & {turn:number|null; tokens:number|null; elapsed:number|null; outcome?:string})[] };
type Report = Omit<Usage,'charges'> & { limits:TaskBudget; ratio:number; metric?:string; count:number;
  timed:number; measured:number; charges:(Charge & {turns:number})[]; sessions:Session[] };

export function useProjectUsage(id:string|undefined, open:boolean, running:boolean) {
  const [result, setResult] = useState<{id:string; report?:Report; failed?:boolean}>();
  const request = useRef(0);
  const [version, refresh] = useState(0);
  const report = result?.id === id ? result?.report : undefined;
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read(project:string) {
      const seq = ++request.current;
      try {
        const data = await sourceControlRequest<Report>(project, "project-usage", {summary:!open},
          AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]));
        if (request.current === seq) setResult({id:project,report:data});
      } catch {
        if (!controller.signal.aborted && request.current === seq) setResult({id:project,failed:true});
      }
      if (request.current === seq && !controller.signal.aborted && (running || open))
        timer = setTimeout(() => void read(project), 1500);
    }
    const reload = () => { clearTimeout(timer); void read(id); };
    window.addEventListener("focus", reload);
    const finalRead = !open && !running ? setTimeout(reload, 1600) : undefined;
    reload();
    return () => { controller.abort(); clearTimeout(timer); clearTimeout(finalRead); window.removeEventListener("focus", reload); };
  }, [id, open, running, version]);
  async function save(value?:TaskBudget) {
    if (!id) return false;
    try {
      const data = await sourceControlRequest<Report>(id,"project-budget",{limits:value ?? {}});
      ++request.current;
      setResult({id,report:data});
      refresh(n => n + 1);
      return true;
    } catch { return false; }
  }
  return {report, save, failed:result?.id === id && result?.failed};
}

export function ProjectAlert({report}: {report?:Report}) {
  const {chinese:cn} = useLocale();
  if (!report || report.ratio < 0.8) return null;
  const limit = report.ratio >= 1;
  return <div role="status" className="fq-budget-notice">
    {cn ? "项目预算" : "Project budget"} · {report.metric} {budgetPercent(report.ratio)}% · {limit ?
      (cn ? "已达上限" : "Limit reached") : (cn ? "接近上限" : "Near limit")}
  </div>;
}

export function ProjectUsage({name, data}: {name:string; data:ReturnType<typeof useProjectUsage>}) {
  const {chinese:cn, language} = useLocale();
  const {report,save,failed} = data;
  if (failed) return <div role="status">{cn ? "项目用量暂不可用" : "Project usage unavailable"}</div>;
  if (!report) return null;
  const describe = ({tokens, elapsed, charges}: Usage) => [
    tokens == null ? "— tokens" : tokens.toLocaleString(language) + " tokens",
    ...charges.map(c => (c.estimated ? "≈ " : "") + c.currency + " " + c.amount.toLocaleString(language,{maximumSignificantDigits:6})),
    elapsed == null ? "—" : elapsed < 1000 ? elapsed + " ms" : workDuration(elapsed),
  ].join(" · ");
  const partial = report.measured < report.count || report.timed < report.count ||
    report.charges.reduce((sum,c) => sum + c.turns,0) < report.count;
  return <section className="fq-project-usage" aria-label={cn ? "项目用量" : "Project usage"}>
    <details className="fq-context-history">
      <summary>{name} · {describe(report)}</summary>
      {partial && <div>{cn ? "仅统计已上报的用量" : "Reported usage only"}</div>}
      {report.sessions.map(s => <details key={s.backend + ":" + s.id}>
        <summary title={s.id}>{s.backend} · {s.id.slice(0,8)} · {describe(s)}</summary>
        {s.turns.map((t,i) => <div key={i}>
          {cn ? "轮次 " : "Turn "}{t.turn ?? "—"} · {describe({...t, charges:t.amount == null ? [] :
            [{currency:t.currency!, amount:t.amount, estimated:!!t.estimated}]})}
        </div>)}
      </details>)}
    </details>
    <TaskBudgetSettings project value={Object.keys(report.limits).length ? report.limits : undefined}
      save={save} disabled={false}/>
  </section>;
}
