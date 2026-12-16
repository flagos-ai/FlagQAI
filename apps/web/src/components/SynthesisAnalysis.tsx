import type { Analysis } from "../state/synthesis-preflight";
import type { Diagnostic } from "../contracts/quantum-workspace";
import { useLocale } from "./Locale";
import "./synthesis-analysis.css";

export function SynthesisAnalysis({
  analysis,
  observedAux,
  limit,
  actual,
  issues,
  locate,
  configure,
}: {
  analysis: Analysis;
  observedAux: number[];
  limit: number;
  actual?: number;
  issues: Diagnostic[];
  locate: (r: { start: number; length: number }) => void;
  configure: () => void;
}) {
  const { chinese: cn } = useLocale();
  const { registers, minimum, temporary } = analysis;
  const lo = Math.min(...observedAux),
    hi = Math.max(...observedAux);
  const conflict = minimum !== undefined && minimum > limit;
  const complete = registers.some((r) => r.kind === "output");
  return (
    <details className="fq-analysis" open>
      <summary>
        {cn ? "静态分析" : "Static analysis"}
        {minimum !== undefined && (
          <span data-conflict={conflict}>
            {cn ? "至少" : "Min"} <b>{minimum}</b> / {limit}{" "}
            {cn ? "量子比特" : "qubits"}
          </span>
        )}
        {temporary !== undefined && (
          <span>
            {cn ? "临时变量" : "Locals"} <b>{temporary}</b>{" "}
            {cn ? "位" : temporary === 1 ? "bit" : "bits"}
          </span>
        )}
        {!!observedAux.length && (
          <span
            title={
              cn
                ? "相同程序和输入规模的已保存方案中用到的非端口逻辑位。"
                : "Distinct non-port logical wires in recent plans with matching source and inputs."
            }
          >
            {cn ? "历史辅助位" : "Observed aux"}{" "}
            <b>{lo === hi ? lo : lo + "–" + hi}</b>
          </span>
        )}
        {actual !== undefined && (
          <span>
            {cn ? "已综合" : "Compiled"} <b>{actual}</b>{" "}
            {cn ? "量子比特" : "qubits"}
          </span>
        )}
      </summary>
      {issues.map((d, i) => (
        <button key={i} className="fq-problem" onClick={() => locate(d)}>
          L{d.line} · {d.column}　{d.message}
        </button>
      ))}
      {conflict && (
        <button onClick={configure}>{cn ? "修改约束" : "Adjust limits"}</button>
      )}
      {registers.length > 0 && (
        <div className="fq-registers">
          {registers.map((r) => (
            <button
              key={r.start}
              onClick={() => locate(r)}
              title={"L" + r.line}
            >
              <small>
                {cn
                  ? { input: "输入", local: "中间变量", output: "输出" }[r.kind]
                  : r.kind}
              </small>
              <strong>{r.name}</strong>{" "}
              <code>
                {r.range
                  ? "UInt(" + r.width + ")"
                  : r.width + (cn ? " 位" : " qubits")}
              </code>
              {r.range && (
                <span>
                  {String(r.range.lo)}–{String(r.range.hi)}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      <p>
        {!complete
          ? cn
            ? "分析不完整，其他表达式由编译器检查。"
            : "Partial analysis. The compiler checks remaining expressions."
          : temporary === undefined
            ? cn
              ? "按最大单次寄存器分配估算，不含工作位。"
              : "Largest register allocation, excluding workspace."
            : cn
              ? "下限只计输入与输出。中间变量位宽之和不等于实际辅助位数。"
              : "Minimum counts input and output registers. Local widths are not a count of physical ancillas."}
      </p>
    </details>
  );
}
