"use client";
/** Day / night switch. The choice is kept in this browser; the root layout applies it before the page is painted. */
import { useSyncExternalStore } from "react";

const KEY = "erp_theme";
const root = () => document.documentElement;
const listeners = new Set<() => void>();
let fading: ReturnType<typeof setTimeout> | undefined;
const apply = (night: boolean) => { root().dataset.theme = night ? "dark" : "light"; listeners.forEach((l) => l()); };

function subscribe(cb: () => void) {
  // Another open tab changed it.
  const other = (e: StorageEvent) => { if (e.key === KEY) apply(e.newValue === "dark"); };
  listeners.add(cb); window.addEventListener("storage", other);
  return () => { listeners.delete(cb); window.removeEventListener("storage", other); };
}

function change(night: boolean) {
  try { localStorage.setItem(KEY, night ? "dark" : "light"); } catch { /* private window: lasts until the page is reloaded */ }
  // The change is immediate; for a moment every surface fades at the same speed, so nothing lags behind.
  root().classList.add("theme-changing"); clearTimeout(fading);
  fading = setTimeout(() => root().classList.remove("theme-changing"), 350);
  apply(night);
}

export function ThemeSwitch({ className = "" }: { className?: string }) {
  const night = useSyncExternalStore(subscribe, () => root().dataset.theme === "dark", () => false);
  return (
    <button type="button" role="switch" aria-checked={night} aria-label="Night mode" title={night ? "Change to day" : "Change to night"} onClick={() => change(!night)} className={`theme-switch ${className}`}>
      <svg aria-hidden viewBox="0 0 24 24" className="theme-sun"><circle cx="12" cy="12" r="4.2" /><path d="M12 3v1.8M12 19.2V21M3 12h1.8M19.2 12H21M5.6 5.6l1.3 1.3M17.1 17.1l1.3 1.3M5.6 18.4l1.3-1.3M17.1 6.9l1.3-1.3" /></svg>
      <svg aria-hidden viewBox="0 0 24 24" className="theme-moon"><path d="M20 14.2A8.2 8.2 0 0 1 9.8 4 8.2 8.2 0 1 0 20 14.2z" /></svg>
      <span aria-hidden className="theme-knob" />
    </button>
  );
}
