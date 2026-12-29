import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useLocale } from "./Locale";

export function FileMenu({ x, y, origin, close, children, label }: {
  label?: string;
  x: number;
  y: number;
  origin: HTMLElement | null;
  close: () => void;
  children: ReactNode;
}) {
  const { chinese: cn } = useLocale();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = panel.current!;
    const place = () => {
      el.style.left = Math.max(6, Math.min(x, window.innerWidth - el.offsetWidth - 6)) + "px";
      el.style.top = Math.max(6, Math.min(y, window.innerHeight - el.offsetHeight - 6)) + "px";
    };
    place();
    window.addEventListener("resize", place);
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [x, y]);
  return (
    <div
      className="fq-tab-overlay"
      onPointerDown={() => close()}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div
        role="menu"
        aria-label={label ?? (cn ? "文件操作" : "File actions")}
        ref={panel}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={close}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" || e.key === "Tab") {
            e.stopPropagation();
            close();
            origin?.focus({ preventScroll: true });
            return;
          }
          if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
            return;
          e.preventDefault();
          e.stopPropagation();
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:enabled",
            ),
          );
          const i = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          items[
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? items.length - 1
                : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
                  items.length
          ]?.focus();
        }}
      >
        {children}
      </div>
    </div>
  );
}
