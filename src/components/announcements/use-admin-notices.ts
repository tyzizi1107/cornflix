"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SiteNotice } from "./announcements-provider";

/** Le flux privé n'est jamais mis en cache partagé entre comptes. Il est
 * chargé indépendamment du catalogue et actualisé seulement pour les admins. */
export function useAdminNotices(account: string | null) {
  const [snapshot, setSnapshot] = useState<{ account: string; notices: SiteNotice[] } | null>(null);
  const pending = useRef<{ account: string; controller: AbortController; promise: Promise<void> } | null>(null);
  const refresh = useCallback(async () => {
    if (!account) return;
    if (pending.current?.account === account) return pending.current.promise;
    pending.current?.controller.abort();
    const controller = new AbortController();
    const promise = (async () => {
      try {
        const response = await fetch("/api/notifications/admin", { cache: "no-store", signal: controller.signal });
        if (response.status === 401 || response.status === 403) {
          if (!controller.signal.aborted) setSnapshot({ account, notices: [] });
          return;
        }
        if (!response.ok) return;
        const data = await response.json() as { notices?: SiteNotice[] };
        if (!controller.signal.aborted) setSnapshot({ account, notices: Array.isArray(data.notices) ? data.notices.filter(n => n.kind === "adminDmca" || n.kind === "adminRequest") : [] });
      } catch { /* Une indisponibilité temporaire ne supprime pas les alertes connues. */ }
      finally { if (pending.current?.controller === controller) pending.current = null; }
    })();
    pending.current = { account, controller, promise };
    return promise;
  }, [account]);

  useEffect(() => {
    if (!account) { setSnapshot(null); return; }
    void refresh();
    const onFocus = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(onFocus, 30_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      if (pending.current?.account === account) {
        pending.current.controller.abort();
        pending.current = null;
      }
    };
  }, [account, refresh]);

  return { notices: account && snapshot?.account === account ? snapshot.notices : [], refresh };
}
