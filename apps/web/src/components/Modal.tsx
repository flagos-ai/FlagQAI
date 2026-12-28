import { useEffect, useRef } from "react";
export function Modal({
  children,
  onClose,
  className,
  label,
  labelledBy,
  visible = true,
  initialFocus,
  layout = "standard",
}: {
  children: React.ReactNode;
  onClose: () => void;
  className: string;
  label?: string;
  labelledBy?: string;
  visible?: boolean;
  initialFocus?: React.RefObject<HTMLElement | null>;
  layout?: "standard" | "flush";
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    outsidePress = useRef(false);
  useEffect(() => {
    if (!visible) return;
    const previous = document.activeElement as HTMLElement | null,
      element = dialog.current!;
    element.showModal();
    initialFocus?.current?.focus();
    return () => {
      element.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [visible]);
  const outside = (element: HTMLDialogElement, x: number, y: number) => {
    const rect = element.getBoundingClientRect();
    return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
  };
  return (
    <dialog
      ref={dialog}
      className={"fq-modal " + className}
      data-layout={layout}
      aria-label={label}
      aria-labelledby={labelledBy}
      onPointerDown={(event) => {
        outsidePress.current =
          event.target === event.currentTarget &&
          outside(event.currentTarget, event.clientX, event.clientY);
      }}
      onPointerCancel={() => {
        outsidePress.current = false;
      }}
      onClick={(event) => {
        if (
          outsidePress.current &&
          event.target === event.currentTarget &&
          outside(event.currentTarget, event.clientX, event.clientY)
        )
          onClose();
        outsidePress.current = false;
      }}
      onCancel={(event) => {
        event.stopPropagation();
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          // Leave IME cancellation to the input without dismissing its dialog.
          if (event.nativeEvent.isComposing) event.preventDefault();
        }
      }}
    >
      {children}
    </dialog>
  );
}
