"use client";

import { useEffect } from "react";
import { useAuth } from "./auth/auth-provider";
import { LAST_ACTIVE_KEY, SESSION_KEY, SPLASH_MAX_MS } from "./splash-boot";

/** Uniquement l'écran d'arrivée. RoutePreloader garde la main sur les
 * préchargements pour ne pas concurrencer les requêtes de reprise. */
export function InitialLoadingScreen() {
  const { loading } = useAuth();
  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_KEY, "1");
      localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
    } catch { /* Stockage désactivé : le délai de secours reste actif. */ }
  }, []);

  useEffect(() => {
    if (!document.documentElement.hasAttribute("data-splash")) return;
    const elapsed = performance.now() - Number(document.documentElement.getAttribute("data-splash-start") ?? performance.now());
    const delay = loading ? Math.max(0, SPLASH_MAX_MS - elapsed) : Math.max(0, 550 - elapsed);
    const timer = window.setTimeout(() => { document.documentElement.removeAttribute("data-splash"); document.documentElement.removeAttribute("data-splash-start"); }, delay);
    return () => window.clearTimeout(timer);
  }, [loading]);

  return (
    <div role="status" aria-label="Chargement de CornFlix" className="av-splash">
      <img src="/images/cornflix-wordmark.svg" alt="CornFlix" width={275} height={70} className="max-w-[65vw]" />
      <div className="av-splash-spinner" aria-hidden="true" />
      <span className="text-sm text-muted">Chargement de CornFlix…</span>
    </div>
  );
}
