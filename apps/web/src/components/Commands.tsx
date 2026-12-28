import { commandAliases } from "../state/navigation";
import { useLocale } from "./Locale";
import { useRef, useState } from "react";
import { Modal } from "./Modal";
export function Commands({
  items,
  close,
}: {
  items: [string, () => void][];
  close: () => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(""),
    [index, setIndex] = useState(0);
  const list = items.filter(([label]) =>
    [label, tr(label), commandAliases[label]]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const select = (i: number) => {
    if (list[i]) {
      close();
      list[i][1]();
    }
  };
  return (
    <Modal
      className="fq-commands"
      label={tr("Command palette")}
      initialFocus={input}
      onClose={close}
    >
      <input
        ref={input}
        role="combobox"
        aria-expanded
        aria-controls="fq-actions"
        aria-label={tr("Search commands")}
        aria-activedescendant={list.length ? "cmd-" + index : undefined}
        placeholder={tr("Search commands…")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !list.length) return;
          if (e.key === "Enter") {
            e.preventDefault();
            select(index);
          }
          if (["ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault();
            const next =
              (index + (e.key === "ArrowDown" ? 1 : -1) + list.length) %
              list.length;
            setIndex(next);
            document
              .getElementById("cmd-" + next)
              ?.scrollIntoView({ block: "nearest" });
          }
        }}
      />
      <div id="fq-actions" role="listbox" aria-label={tr("Commands")}>
        {list.map(([label], i) => (
          <button
            key={label}
            role="option"
            tabIndex={-1}
            aria-selected={index === i}
            id={"cmd-" + i}
            onClick={() => select(i)}
          >
            {tr(label)}
            {index === i && <span>↵</span>}
          </button>
        ))}
        {!list.length && (
          <p>{cn ? "没有匹配的命令" : "No matching commands"}</p>
        )}
      </div>
    </Modal>
  );
}
