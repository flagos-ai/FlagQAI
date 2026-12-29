import { useEffect, useRef, type ReactNode } from "react";
import { UIIcon } from "./UIIcon";

export function ToolbarMenu({
  label,
  trigger,
  children,
  className = "",
  closeOnSelect = false,
  disabled = false,
}: {
  label: string;
  trigger?: ReactNode;
  children: ReactNode;
  className?: string;
  closeOnSelect?: boolean;
  disabled?: boolean;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (disabled) menu.current?.removeAttribute("open");
  }, [disabled]);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node))
        menu.current?.removeAttribute("open");
    };
    const escape = (event: KeyboardEvent) => {
      if (
        !event.isComposing &&
        event.key === "Escape" &&
        menu.current?.open &&
        (!document.querySelector("dialog[open]") ||
          menu.current.closest("dialog[open]"))
      ) {
        event.preventDefault();
        event.stopPropagation();
        menu.current.removeAttribute("open");
        menu.current.querySelector("summary")?.focus();
      }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", escape, true);
    };
  }, []);
  return (
    <details
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (disabled || event.nativeEvent.isComposing) return;
        const root = event.currentTarget;
        if (
          event.target instanceof Element &&
          event.target.closest("input,select,textarea,[contenteditable=true]")
        )
          return;
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
          return;
        if (!root.open && !event.key.startsWith("Arrow")) return;
        event.preventDefault();
        root.open = true;
        const items = Array.from(
          root.querySelectorAll<HTMLButtonElement>(
            ".fq-toolbar-menu-items button:enabled",
          ),
        ).filter((el) => el.getClientRects().length);
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : event.key === "ArrowDown"
                ? (i + 1) % items.length
                : i <= 0
                  ? items.length - 1
                  : i - 1;
        items[next]?.focus();
      }}
      ref={menu}
      className={`fq-toolbar-menu ${className}`}
    >
      <summary
        role="button"
        aria-label={label}
        title={label}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : undefined}
        onClick={(event) => {
          if (disabled) event.preventDefault();
        }}
      >
        {trigger || <UIIcon name="more" />}
      </summary>
      <div
        className="fq-toolbar-menu-items"
        aria-label={label}
        onClick={(event) => {
          if (
            closeOnSelect &&
            (event.target as HTMLElement).closest("button")
          ) {
            const root = menu.current;
            if (root?.contains(document.activeElement))
              root.querySelector("summary")?.focus();
            root?.removeAttribute("open");
          }
        }}
      >
        {children}
      </div>
    </details>
  );
}
