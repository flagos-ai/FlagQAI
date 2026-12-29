import { useMenuNavigation } from "../hooks/useMenuNavigation";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useLocale } from "./Locale";

export function FileMenu({
  x,
  y,
  origin,
  close,
  children,
  label,
}: {
  label?: string;
  x: number;
  y: number;
  origin: HTMLElement | null;
  close: () => void;
  children: ReactNode;
}) {
  const navigateMenu = useMenuNavigation();
  const { chinese: cn } = useLocale();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = panel.current!;
    origin?.setAttribute("data-menu-open", "");
    const place = () => {
      el.style.left =
        Math.max(6, Math.min(x, window.innerWidth - el.offsetWidth - 6)) + "px";
      el.style.top =
        Math.max(6, Math.min(y, window.innerHeight - el.offsetHeight - 6)) +
        "px";
    };
    place();
    window.addEventListener("resize", place);
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => {
      origin?.removeAttribute("data-menu-open");
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [origin, x, y]);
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
        onClick={(event) => {
          if ((event.target as Element).closest("button:enabled")) close();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" || e.key === "Tab") {
            if (e.key === "Escape") e.preventDefault();
            e.stopPropagation();
            close();
            origin?.focus({ preventScroll: true });
            return;
          }
          navigateMenu(e, e.currentTarget);
        }}
      >
        {children}
      </div>
    </div>
  );
}
