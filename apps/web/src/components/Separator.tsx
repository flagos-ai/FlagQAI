import { useLayoutEffect, useRef, type PointerEvent } from "react";

export function Separator({
  label,
  value,
  onChange,
  orientation = "vertical",
  reverse = false,
  min = 100,
  max = 600,
  initial = 280,
}: {
  label: string;
  value: number;
  onChange: (n: number, phase?: "preview" | "cancel") => void;
  orientation?: "vertical" | "horizontal";
  reverse?: boolean;
  min?: number;
  max?: number;
  initial?: number;
}) {
  const horizontal = orientation === "horizontal";
  const cancelDrag = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => cancelDrag.current?.(), [orientation, reverse, min, max]);

  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || cancelDrag.current) return;
    event.preventDefault();
    const element = event.currentTarget;
    const { pointerId } = event;
    const start = horizontal ? event.clientY : event.clientX;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let last = value;
    let moved = false;
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const delta = (horizontal ? e.clientY : e.clientX) - start;
      const next = clamp(value + delta * (reverse ? -1 : 1));
      if (next === last) return;
      moved = true;
      last = next;
      onChange(next, "preview");
    };
    const finish = (commit: boolean) => {
      controller.abort();
      cancelDrag.current = null;
      delete element.dataset.dragging;
      if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
      if (!moved) return;
      if (commit && last !== value) onChange(last);
      else onChange(value, "cancel");
    };
    const cancel = () => finish(false);
    const interrupt = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) cancel();
    };
    element.setPointerCapture(pointerId);
    element.dataset.dragging = "true";
    cancelDrag.current = cancel;
    element.addEventListener("pointermove", move, options);
    element.addEventListener("pointerup", (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) finish(true);
    }, options);
    element.addEventListener("pointercancel", interrupt, options);
    element.addEventListener("lostpointercapture", interrupt, options);
    window.addEventListener("blur", cancel, options);
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }, { ...options, capture: true });
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      className={"fq-separator " + (horizontal ? "horizontal" : "vertical")}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuenow={Math.round(value)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      onPointerDown={drag}
      onDoubleClick={() => onChange(initial)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey || cancelDrag.current) return;
        if (e.key === "Home" || e.key === "End" || e.key === "Enter") {
          e.preventDefault();
          onChange(e.key === "Enter" ? initial : e.key === "Home" ? min : max);
          return;
        }
        const increase = horizontal ? "ArrowDown" : "ArrowRight",
          decrease = horizontal ? "ArrowUp" : "ArrowLeft";
        if (e.key === increase || e.key === decrease) {
          e.preventDefault();
          const step = (e.shiftKey ? 40 : 12) * (reverse ? -1 : 1);
          const next = clamp(value + (e.key === increase ? step : -step));
          if (next !== value) onChange(next);
        }
      }}
    >
      <span />
    </div>
  );
}
