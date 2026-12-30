"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnnouncementLinkArrow } from "./announcement-link-arrow";
import { AnnouncementImages } from "./announcement-images";
import { CloseIcon } from "@/components/icons";
import { LEVEL_META } from "@/components/announcements/level";
import { useAnnouncements } from "@/components/announcements/announcements-provider";
import { cn } from "@/lib/utils";

export function AnnouncementToast() {
  const { notices, testNotice, dismiss, ready } = useAnnouncements();
  const pathname = usePathname();

  const { user } = useAuth();
  const account = user?.id;
  const seen = useRef(new Set<string>());
  const [shown, setShown] = useState<{ account?: string; id: string } | null>(null);
  const [foreground, setForeground] = useState(false);
  useEffect(() => {
    const update = () => setForeground(!document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const allowed = ready && !/^\/(regarder|watch|connexion|inscription)(\/|$)/.test(pathname);
  const current = shown && account === shown.account ? notices.find(n => n.id === shown.id) : null;
  const ids = JSON.stringify(notices.map(n => n.id));

  useEffect(() => {
    if (!allowed || !foreground || testNotice || current) return;
    let cancelled = false;
    async function next() {
      for (const id of JSON.parse(ids) as string[]) {
        if (cancelled || document.hidden) return;
        const key = "cornflix.popup." + (account ?? "guest") + ":" + id;
        if (seen.current.has(key)) continue;
        try { if (localStorage.getItem(key)) continue; } catch {}
        let show = true;
        if (account) {
          try {
            const response = await fetch("/api/notifications/seen", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ account, id }), keepalive: true,
            });
            if (!response.ok) return;
            show = (await response.json()).show === true;
          } catch { return; }
        }
        seen.current.add(key);
        try { localStorage.setItem(key, "1"); } catch {}
        if (show && !cancelled) {
          setShown({ account, id });
          return;
        }
      }
    }
    const timer = window.setTimeout(next, 150);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [account, allowed, foreground, ids, !!current, !!testNotice]);

  useEffect(() => {
    if (!current || !allowed || testNotice) {
      if (!allowed || testNotice) setShown(null);
      return;
    }
    const timer = window.setTimeout(() => setShown(null), 8500);
    return () => window.clearTimeout(timer);
  }, [current?.id, allowed, !!testNotice]);

  const visible = allowed ? testNotice ?? current : null;
  if (!visible) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-4 bottom-24 z-[60] flex flex-col items-end gap-2 sm:left-auto sm:w-[380px]"
      aria-live="polite"
    >
      {(() => {
        const meta = LEVEL_META[visible.level ?? "info"];
        return (
          <div
            key={visible.id}
            className={cn(
              "pointer-events-auto relative w-full animate-fade-up overflow-hidden rounded-2xl border bg-panel/95 p-4 pr-11 shadow-[0_30px_70px_-25px_rgba(0,0,0,1)] backdrop-blur-xl",
              meta.border,
            )}
          >
            <div className="flex items-start gap-2.5">
              <span className={cn("mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full", meta.dot)} />
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-white">{visible.title}</p>
                <p className="mt-1 line-clamp-4 whitespace-pre-line text-xs leading-relaxed text-muted">
                  {visible.body}
                </p>
                <AnnouncementImages images={visible.images?.slice(0,1)} compact/>
                {visible.kind === "announcement" && (visible.body.length > 220 || (visible.images?.length ?? 0)>0) && (
                  <Link
                    href="/annonces" onClick={() => setShown(null)}
                    className="mt-1.5 inline-block text-[11px] font-medium text-white/70 underline underline-offset-2 hover:text-white"
                  >
                    Lire l'annonce complète
                  </Link>
                )}
                {visible.href && (
                  <Link
                    href={visible.href} onClick={() => setShown(null)}
                    className="group mt-2 inline-flex items-center gap-2 text-[11px] font-semibold text-white hover:text-brand-2"
                  >
                    {visible.linkLabel ?? (visible.kind === "monthly" ? "Découvrir la sélection" : visible.kind === "episode" ? "Voir l’anime" : "En savoir plus")}
                    <AnnouncementLinkArrow />
                  </Link>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => dismiss(visible.id)}
              aria-label="Masquer cette notification"
              className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full text-muted transition hover:bg-white/10 hover:text-white"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })()}
    </div>
  );
}
