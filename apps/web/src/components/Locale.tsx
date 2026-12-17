import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { zh } from "../state/zh";
type Language = "en" | "zh-CN";
const key = "fq-interface-language";
const Locale = createContext<{
  language: Language;
  change: (language: Language) => void;
}>({ language: "en", change: () => {} });
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [language, set] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved === "en" || saved === "zh-CN") return saved;
    } catch {}
    return navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
  });
  useEffect(() => {
    document.documentElement.lang = language;
    document.title =
      language === "en"
        ? "FlagQuantum · Quantum workspace"
        : "FlagQuantum · 量子工作台";
    const sync = (e: StorageEvent) => {
      if (e.key === key && (e.newValue === "en" || e.newValue === "zh-CN"))
        set(e.newValue);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [language]);
  function change(next: Language) {
    set(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* Session only */
    }
  }
  return (
    <Locale.Provider value={{ language, change }}>{children}</Locale.Provider>
  );
}
export function useLocale() {
  const { language, change } = useContext(Locale);
  const chinese = language === "zh-CN";
  const t = (key: string) =>
    chinese && Object.hasOwn(zh, key) ? zh[key] : key;
  return { language, change, chinese, t };
}
