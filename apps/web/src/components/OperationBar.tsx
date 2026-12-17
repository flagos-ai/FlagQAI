import { useMemo } from "react";
import type { synthesisLinks } from "../state/synthesis-links";
import { UIIcon } from "./UIIcon";
import { useLocale } from "./Locale";

type Operations = ReturnType<typeof synthesisLinks>["operations"];
const names: Record<string, [string, string]> = {
  "qint.multiply": ["Multiply", "乘法"],
  "qint.add": ["Add", "加法"],
  "qint.return": ["Output", "输出"],
  "qint.subtract_mod": ["Modular subtraction", "模减法"],
  "qreg.qft": ["Fourier transform", "傅里叶变换"],
  "qreg.inverse_qft": ["Inverse Fourier transform", "逆傅里叶变换"],
  "qreg.prepare_ghz": ["GHZ preparation", "GHZ 态制备"],
};
const actions: Record<string, [string, string]> = {
  uncompute: ["Uncompute", "反计算"],
  xor_write: ["Write result", "写入结果"],
  copy: ["Copy", "复制"],
  phase: ["Phase", "相位"],
};
export function operationLabel(
  { site, line }: Operations[number],
  cn: boolean,
) {
  const op = site.operation ?? site.label ?? site.id;
  const name =
    names[op]?.[cn ? 1 : 0] ??
    op.replace(/^q(reg|int)\./, "").replaceAll("_", " ");
  const role = site.action;
  const action =
    role && role !== "compute"
      ? (actions[role]?.[cn ? 1 : 0] ?? role.replaceAll("_", " "))
      : "";
  return [name, action, "L" + line].filter(Boolean).join(" · ");
}
export function OperationBar({
  operations,
  position,
  choose,
  debug,
  toggle,
}: {
  operations: Operations;
  position: number;
  choose: (index: number) => void;
  debug: boolean;
  toggle: () => void;
}) {
  const { chinese: cn } = useLocale();
  const labels = useMemo(
    () => operations.map((op) => operationLabel(op, cn)),
    [operations, cn],
  );
  const title = cn ? "高级调试" : "Advanced debug";
  return (
    <div className="fq-operation-bar">
      {operations.length > 0 ? (
        <>
          <button
            aria-label={cn ? "上一个操作" : "Previous operation"}
            disabled={position <= 0}
            onClick={() => choose(position - 1)}
          >
            <UIIcon name="chevron" size={14} />
          </button>
          <select
            aria-label={cn ? "语义操作" : "Semantic operation"}
            title={labels[position]}
            value={position}
            onChange={(e) => choose(Number(e.target.value))}
          >
            {position < 0 && (
              <option disabled value={-1}>
                {cn ? "选择操作" : "Select operation"}
              </option>
            )}
            {labels.map((text, i) => (
              <option key={operations[i].site.id} value={i}>
                {text}
              </option>
            ))}
          </select>
          <button
            aria-label={cn ? "下一个操作" : "Next operation"}
            disabled={position >= operations.length - 1}
            onClick={() => choose(position + 1)}
          >
            <UIIcon name="chevron" size={14} />
          </button>
          <output>
            {position < 0 ? "–" : position + 1} / {operations.length}
          </output>
        </>
      ) : (
        <span>{cn ? "无语义映射" : "No operation map"}</span>
      )}
      <button
        className="fq-debug-toggle"
        title={title}
        aria-label={title}
        aria-expanded={debug}
        onClick={toggle}
      >
        <UIIcon name="terminal" size={15} />
        <span>{title}</span>
        <UIIcon name="chevron" size={12} />
      </button>
    </div>
  );
}
