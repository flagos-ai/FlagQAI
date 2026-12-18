import { useId, useRef, useState } from "react";
import { UIIcon } from "./UIIcon";
import { useLocale } from "./Locale";

const presets = [128, 1024, 2048, 8192];

export function ShotPicker({
  value,
  valid,
  onChange,
}: {
  value: number | null;
  valid: boolean;
  onChange: (value: number | null) => void;
}) {
  const { chinese } = useLocale();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null;
  const toggle = () => {
    input.current?.focus();
    setActive(open ? null : Math.max(0, presets.indexOf(value ?? 0)));
  };
  function select(n: number) {
    onChange(n);
    setActive(null);
    input.current?.focus();
  }
  return (
    <div className="ex-shots">
      <label htmlFor={id}>{chinese ? "采样次数" : "Shots"}</label>
      <div className="ex-picker">
        <input
          id={id}
          ref={input}
          type="number"
          min={1}
          max={100000}
          role="combobox"
          aria-expanded={open}
          aria-controls={id + "-list"}
          aria-activedescendant={open ? id + "-" + active : undefined}
          aria-invalid={!valid}
          value={value ?? ""}
          onChange={(e) => {
            setActive(null);
            const n = e.currentTarget.valueAsNumber;
            onChange(Number.isFinite(n) ? n : null);
          }}
          onBlur={() => setActive(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const delta = e.key === "ArrowDown" ? 1 : -1;
              setActive(
                open
                  ? (active + delta + presets.length) % presets.length
                  : delta === 1
                    ? 0
                    : presets.length - 1,
              );
            } else if (open && e.key === "Enter") {
              e.preventDefault();
              select(presets[active]);
            } else if (open && e.key === "Escape") {
              e.stopPropagation();
              setActive(null);
            }
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={chinese ? "预设采样次数" : "Shot presets"}
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggle}
        >
          <UIIcon name="chevron" size={14} />
        </button>
        <div
          id={id + "-list"}
          role="listbox"
          aria-label={chinese ? "采样选项" : "Shot options"}
          hidden={!open}
        >
          {presets.map((n, i) => (
            <div
              key={n}
              id={id + "-" + i}
              role="option"
              aria-selected={value === n}
              data-active={active === i || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(n)}
            >
              {n.toLocaleString("en-US")}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
