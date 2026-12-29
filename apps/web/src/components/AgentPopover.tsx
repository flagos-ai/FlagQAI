import { useLayoutEffect, useRef, type ReactNode } from "react";

export function AgentPopover({
  anchor,
  label,
  onClose,
  children,
}: {
  anchor: HTMLButtonElement;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current!;
    const dock = anchor.closest(".fq-agent-panel")!;
    const composer = anchor.closest(".fq-agent-input");
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.contains(target) && !anchor.contains(target)) onClose();
    };
    const place = () => {
      const box = anchor.getBoundingClientRect();
      if (!anchor.isConnected || !box.width) {
        panel.hidePopover();
        return;
      }
      const top = composer?.getBoundingClientRect().top ?? box.top;
      const above = top - 16;
      const below = window.innerHeight - box.bottom - 16;
      const up = above > below;
      const bounds = dock.getBoundingClientRect();
      panel.style.width =
        Math.min(
          344,
          Math.max(292, bounds.width - 24),
          window.innerWidth - 20,
        ) + "px";
      const right = bounds.right - 12;
      Object.assign(panel.style, {
        left:
          Math.max(
            10,
            Math.min(right, window.innerWidth - 10) - panel.offsetWidth,
          ) + "px",
        bottom: up ? window.innerHeight - top + 6 + "px" : "auto",
        top: up ? "auto" : box.bottom + 6 + "px",
        maxHeight: Math.max(above, below) + "px",
      });
    };
    panel.showPopover();
    place();
    panel.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    observer.observe(dock);
    if (composer) observer.observe(composer);
    document.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("resize", place);
      panel.hidePopover();
    };
  }, [anchor]);
  return (
    <div
      className="fq-agent-popover"
      role="dialog"
      aria-label={label}
      popover="manual"
      ref={ref}
      tabIndex={-1}
      onToggle={(event) => {
        if (!event.currentTarget.matches(":popover-open")) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          anchor.focus({ preventScroll: true });
        }
      }}
      onBlur={(event) => {
        const target = event.relatedTarget;
        if (
          target &&
          !anchor.contains(target) &&
          !event.currentTarget.contains(target)
        )
          onClose();
      }}
    >
      {children}
    </div>
  );
}
