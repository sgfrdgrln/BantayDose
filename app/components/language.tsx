"use client";

import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Languages } from "lucide-react";
import tagalog from "../lib/tagalog.json";
import { displayScheduleTime } from "../lib/platform";

type Language = "en" | "tl";
const preference = "bantaydose-language";
const dictionary: Readonly<Record<string, string>> = tagalog;
const LanguageContext = createContext<Language>("en");
let current: Language = "en";
const listeners = new Set<() => void>();

function update(language: Language) {
  current = language;
  listeners.forEach((notify) => notify());
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
export function LanguageProvider({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(subscribe, () => current, () => "en" as const);
  useEffect(() => {
    function restore() {
      try { update(localStorage.getItem(preference) === "tl" ? "tl" : "en"); } catch { /* Use this session's preference. */ }
    }
    restore();
    window.addEventListener("storage", restore);
    return () => window.removeEventListener("storage", restore);
  }, []);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  return <LanguageContext.Provider value={language}>{children}</LanguageContext.Provider>;
}
export function useLanguage() {
  const language = useContext(LanguageContext);
  const t = useCallback((message: string, values?: Record<string, string | number>) => {
    const translated = language === "tl" && Object.hasOwn(dictionary, message) ? dictionary[message] : message;
    return values ? translated.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match)) : translated;
  }, [language]);
  return { language, locale: language === "tl" ? "fil-PH" : "en-PH", t };
}
export function LanguagePicker() {
  const { language, t } = useLanguage();
  return <label className="language-picker">
    <Languages size={19} aria-hidden="true" />
    <span className="sr-only">{t("Language")}</span>
    <select value={language} onChange={(event) => {
      const next = event.target.value === "tl" ? "tl" : "en";
      update(next);
      try { localStorage.setItem(preference, next); } catch { /* Keep the choice in memory. */ }
    }}>
      <option value="en" lang="en">English</option>
      <option value="tl" lang="tl">Tagalog</option>
    </select>
  </label>;
}

// Dose notifications from the database contain a medication name, an optional
// scheduled time, and a status. Translate only the system-authored status.
export function notificationText(message: string, hasDose: boolean, t: ReturnType<typeof useLanguage>["t"], locale: string) {
  if (!hasDose) return t(message);
  message = message.replace(/ · ((?:[01]\d|2[0-3]):[0-5]\d)(?= · (?:Due soon|Unconfirmed\. Check with ))/,
    (_, time: string) => " · " + displayScheduleTime(time, locale));
  const overdue = " · Unconfirmed. Check with ";
  const split = message.lastIndexOf(overdue);
  if (split >= 0) {
    return message.slice(0, split) + " · " + t("Unconfirmed. Check with {name}", { name: message.slice(split + overdue.length) });
  }
  const boundary = message.lastIndexOf(" · ");
  return boundary < 0 ? message : message.slice(0, boundary + 3) + t(message.slice(boundary + 3));
}
export function SkipLink() {
  const { t } = useLanguage();
  return <a href="#main" className="skip-link">{t("Skip to main content")}</a>;
}
