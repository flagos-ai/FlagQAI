import { useLocale } from "./Locale";
import { createContext, useContext, useEffect, useState } from "react";
import { UIIcon } from "./UIIcon";

const storageKey = "fq-workspace-theme";
type Theme = "light" | "dark";

export const WorkspaceTheme = createContext<{
  theme: Theme;
  toggle: () => void;
}>({ theme: "light", toggle: () => {} });

export function useWorkspaceTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === "light" || saved === "dark") return saved;
    } catch {}
    return matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  });
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (
        event.key === storageKey &&
        (event.newValue === "light" || event.newValue === "dark")
      ) {
        setTheme(event.newValue);
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const toggle = () => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {}
  };
  return { theme, toggle };
}

export function ThemeButton({ showLabel = false }: { showLabel?: boolean }) {
  const { t: tr } = useLocale();
  const { theme, toggle } = useContext(WorkspaceTheme);
  const dark = theme === "dark";
  const title = tr(dark ? "Switch to light theme" : "Switch to dark theme");
  return (
    <button
      type="button"
      className="fq-theme-button"
      aria-label={title}
      title={title}
      onClick={toggle}
    >
      <UIIcon name={dark ? "moon" : "sun"} size={17} />
      {showLabel && <span>{dark ? tr("Dark theme") : tr("Light theme")}</span>}
    </button>
  );
}
