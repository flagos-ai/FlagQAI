import type {
  ProgramSnapshot,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
import { useLocale } from "./Locale";
import { UIIcon } from "./UIIcon";

export function SynthesisRunSetup({
  program,
  blocked,
  dispatch,
}: {
  program?: ProgramSnapshot | null;
  blocked: boolean;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const { chinese } = useLocale();
  const available = !!program?.source.trim();
  const hint = !available
    ? chinese
      ? "请先生成并保存当前电路"
      : "Generate a saved circuit for the current input first"
    : blocked
      ? chinese
        ? "请等待当前操作完成"
        : "Wait for the current operation to finish"
      : chinese
        ? "配置已保存的电路，不提交任务"
        : "Configure the saved circuit without submitting";
  return (
    <button
      className="fq-synthesis-run-setup"
      disabled={blocked || !available}
      title={hint}
      aria-description={hint}
      onClick={() =>
        program && dispatch({ type: "prepare-synthesis-run", program })
      }
    >
      <UIIcon name="server" size={14} />
      {chinese ? "运行配置" : "Run setup"}
    </button>
  );
}
