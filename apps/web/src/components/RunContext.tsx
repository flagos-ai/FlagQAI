import type { useComputeBackend } from "../hooks/useComputeBackend";
import { useLocale } from "./Locale";
import { UIIcon } from "./UIIcon";

export type RunBackend = ReturnType<typeof useComputeBackend>;

export function RunContext({
  backend,
  script,
  previous,
  unverified,
  children,
}: {
  backend: RunBackend;
  script?: string;
  previous?: boolean;
  unverified?: boolean;
  children?: React.ReactNode;
}) {
  const { chinese: cn } = useLocale();
  const target =
    script !== undefined
      ? "Python · " + (script === "local" && cn ? "本地" : script || (cn ? "环境未确认" : "Environment unknown"))
      : backend.targetPreview === "hardware"
        ? "QPU · " + backend.hardware.vendor.label
        : backend.info?.execution?.stale
          ? cn
            ? "请重新检查后端"
            : "Recheck backend"
          : backend.label;
  return (
    <span
      className="fq-run-context"
      aria-label={cn ? "运行上下文" : "Run context"}
      role="group"
    >
      {previous && (
        <strong>
          {unverified
            ? cn
              ? "电路未核实"
              : "Circuit unverified"
            : cn
              ? "源码已修改 · 旧电路"
              : "Source changed · Previous circuit"}
        </strong>
      )}
      {children}
      <span className="fq-run-target" title={target}>
        <UIIcon name="server" size={13} />
        <span>{target}</span>
      </span>
    </span>
  );
}
