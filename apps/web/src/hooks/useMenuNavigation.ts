import { useRef, type KeyboardEvent } from "react";

// Keep native editing and selection keys inside embedded form controls.
export function useMenuNavigation() {
  const search = useRef({ prefix: "", time: 0 });
  return (
    event: KeyboardEvent<HTMLElement>,
    panel: HTMLElement,
    opening = false,
  ) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      (event.target as Element).closest(
        "input,select,textarea,[contenteditable=true]",
      )
    )
      return;
    const key =
      opening && ["Enter", " "].includes(event.key) ? "Home" : event.key;
    const typing = key.length === 1 && key !== " ";
    if (!typing && !["ArrowDown", "ArrowUp", "Home", "End"].includes(key))
      return;
    const items = Array.from(
      panel.querySelectorAll<HTMLElement>("button:enabled,select:enabled"),
    ).filter(
      (item) =>
        item.getClientRects().length &&
        item.getAttribute("aria-disabled") !== "true",
    );
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const index = items.findIndex((item) => item === document.activeElement);
    if (typing) {
      const now = performance.now();
      const letter = key.toLocaleLowerCase();
      const previous =
        now - search.current.time < 650 ? search.current.prefix : "";
      const prefix = previous === letter ? letter : previous + letter;
      search.current = { prefix, time: now };
      // Repeat a single letter to cycle. Refine longer matches in place.
      const start = Math.max(0, index + (prefix.length === 1 ? 1 : 0));
      const match = [...items.slice(start), ...items.slice(0, start)].find(
        (item) =>
          (item.getAttribute("aria-label") || item.textContent || "")
            .trim()
            .toLocaleLowerCase()
            .startsWith(prefix),
      );
      match?.focus();
      return;
    }
    search.current.prefix = "";
    const last = items.length - 1;
    const next =
      key === "Home"
        ? 0
        : key === "End"
          ? last
          : key === "ArrowDown"
            ? (index + 1) % items.length
            : index <= 0
              ? last
              : index - 1;
    items[next].focus();
  };
}
