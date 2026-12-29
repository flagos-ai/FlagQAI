import { useLocale } from "./Locale";
import { UIIcon } from "./UIIcon";
export function CloseButton({
  label,
  onClick,
  className = "",
  title,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  title?: string;
}) {
  const { chinese } = useLocale();
  return (
    <button
      type="button"
      className={"fq-icon-close " + className}
      onClick={onClick}
      aria-label={label}
      title={title ?? (chinese ? "关闭 (Esc)" : "Close (Esc)")}
    >
      <UIIcon name="close" size={16} />
    </button>
  );
}
