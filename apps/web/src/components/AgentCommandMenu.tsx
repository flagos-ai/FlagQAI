import { useLocale } from "./Locale";
import type { AgentCommand } from "../state/agent-commands";
export const COMMAND_MENU_ID = "fq-agent-command-menu";
export function AgentCommandMenu({
  commands,
  selected,
  onSelect,
  onHover,
  disabledReason,
}: {
  commands: AgentCommand[];
  selected: number;
  onSelect: (command: AgentCommand) => void;
  onHover: (index: number) => void;
  disabledReason?: (command: AgentCommand) => string | undefined;
}) {
  const { t: tr } = useLocale();
  return (
    <div className="fq-command-popover">
      <div className="fq-command-heading">{tr("Commands")}</div>
      <div id={COMMAND_MENU_ID} role="listbox" aria-label="Agent commands">
        {commands.map((command, index) => (
          <button
            key={command.name}
            id={COMMAND_MENU_ID + "-" + command.name}
            type="button"
            role="option"
            aria-selected={index === selected}
            aria-disabled={!!disabledReason?.(command)}
            title={disabledReason?.(command)}
            tabIndex={-1}
            className={index === selected ? "selected" : ""}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => onHover(index)}
            onClick={() => {
              if (!disabledReason?.(command)) onSelect(command);
            }}
          >
            <strong>/{command.name}</strong>
            <small aria-hidden="true">↵</small>
          </button>
        ))}
        {!commands.length && <p role="status">{tr("No matching commands")}</p>}
      </div>
    </div>
  );
}
