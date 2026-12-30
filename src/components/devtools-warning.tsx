"use client";

import { useEffect } from "react";
import { detectDockedTools, isDevToolsShortcut, RETURN_STORAGE_KEY, safeReturnPath, WARNING_PATH } from "@/lib/devtools-detection.mjs";

// Désactivable pour la maintenance locale avec NEXT_PUBLIC_DEVTOOLS_GUARD=0.
// Ne constitue pas un contrôle d'accès ou une protection des données.
const enabled = process.env.NEXT_PUBLIC_DEVTOOLS_GUARD !== "0";
const CHECK_INTERVAL = 750;

export function DevToolsWarning() {
  useEffect(() => {
    if (!enabled || window.location.pathname === WARNING_PATH) return;
    let locked = false;
    let firstSignal = 0;
    let timer: ReturnType<typeof setInterval> | undefined;

    function block() {
      if (locked) return;
      locked = true;
      if (timer !== undefined) clearInterval(timer);
      try {
        const path = location.pathname + location.search + location.hash;
        sessionStorage.setItem(RETURN_STORAGE_KEY, safeReturnPath(path, location.origin));
      } catch { /* En cas de stockage inaccessible, retour à l'accueil. */ }
      // Masquer le document pendant la navigation. La page statique suivante
      // ne charge ni React, ni le catalogue, ni les lecteurs, ni les API du site.
      document.documentElement.classList.add("cornflix-devtools-leaving");
      window.location.replace(WARNING_PATH);
    }

    function check() {
      if (locked || document.hidden) { firstSignal = 0; return; }
      if (!detectDockedTools()) { firstSignal = 0; return; }
      const now = performance.now();
      if (!firstSignal) firstSignal = now;
      else if (now - firstSignal >= CHECK_INTERVAL / 2) block();
    }

    function onKey(event: KeyboardEvent) {
      if (locked || event.defaultPrevented || !isDevToolsShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      block();
    }

    window.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    timer = setInterval(check, CHECK_INTERVAL);
    check();
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      document.documentElement.classList.remove("cornflix-devtools-leaving");
    };
  }, []);

  return null;
}
