"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { useEffect, useRef } from "react";
import { loadRecentEpisodes } from "@/lib/load-recent-episodes";
import { useAuth } from "./auth/auth-provider";

import { warmWatch } from "@/lib/warm-watch";
import { loadCalendar } from "@/lib/load-calendar";
import { PAGE_CACHE_MS, recentlyVisited, rememberPage } from "@/lib/visited-pages";

const PUBLIC = ["/calendrier", "/", "/catalogue", "/ma-liste", "/annonces", "/notifications"];
const ACCOUNT = ["/compte", "/compte?tab=preferences", "/watch-party"];

export function RoutePreloader() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { user, loading } = useAuth();
  useEffect(() => { rememberPage(location.pathname + location.search); }, [pathname, search]);
  const warmed = useRef(new Map<string, number>());
  const trends = useRef(false);

  useEffect(() => {
    const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } })
      .connection;
    if (network?.saveData || network?.effectiveType?.includes("2g")) return;

    function warm(href: string, position = 0) {
      if (/^\/(watch|regarder)\//.test(href)) warmWatch(href, { prepareVideo: true, position, priority: 3 });
      if (document.hidden || recentlyVisited(href) || href === location.pathname + location.search) return;
      const key = (user?.id ?? "guest") + ":" + href;
      const now = Date.now();
      for (const [k, at] of warmed.current) if (now - at >= PAGE_CACHE_MS) warmed.current.delete(k);
      if (warmed.current.has(key)) return;
      warmed.current.set(key, now);
      if (warmed.current.size > 200) warmed.current.delete(warmed.current.keys().next().value!);
      // AUTO s'arrête à loading.tsx sur les routes dynamiques.
      // En développement, Next désactive le préchargement des routes.
      if (href === "/calendrier" && process.env.NODE_ENV === "development") {
        void loadCalendar().catch(() => undefined);
      } else {
        router.prefetch(href, { kind: PrefetchKind.FULL });
      }
      if (href === "/") void loadRecentEpisodes().catch(() => undefined);
    }

    const routes = [...PUBLIC, ...(user ? ACCOUNT : [])].filter((href) => href !== pathname);
    let timer: number;
    let idle: number;
    function schedule() {
      if (!routes.length || document.hidden) return;
      timer = window.setTimeout(() => {
        const run = () => {
          if (document.hidden) return;
          if (!trends.current) {
            trends.current = true;
            void fetch("/api/recherche/tendances?prewarm=1").catch(() => undefined);
          }
          const href = routes.shift();
          if (href) warm(href);
          schedule();
        };
        if (window.requestIdleCallback) idle = window.requestIdleCallback(run, { timeout: 1500 });
        else run();
      }, 320);
    }
    function stop() {
      clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    }
    function resume() {
      stop();
      if (!/^\/(watch|regarder)\//.test(pathname)) schedule();
    }
    resume();
    let hover: number;
    function cancelHover() {
      window.clearTimeout(hover);
    }
    function intent(event: Event) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLElement>("a[href], [data-prefetch-href]");
      if (!link || link.hasAttribute("download") || link.getAttribute("target")) return;
      const target = link.dataset.prefetchHref || link.getAttribute("href");
      if (!target || target.startsWith("#")) return;
      const url = new URL(target, location.href);
      if (url.origin !== location.origin || /^\/(api|_next|deconnexion)(\/|$)/.test(url.pathname)) return;
      const href = url.pathname + url.search;
      const position = Number(link.dataset.watchPosition ?? 0);
      cancelHover();
      if (event.type === "pointerover") {
        if ((event as PointerEvent).pointerType === "touch") return;
        hover = window.setTimeout(() => warm(href, position), 130);
      } else warm(href, position);
    }
    document.addEventListener("visibilitychange", resume);
    document.addEventListener("pointerover", intent);
    document.addEventListener("pointerout", cancelHover);
    document.addEventListener("focusin", intent);
    document.addEventListener("pointerdown", intent);
    return () => {
      stop();
      cancelHover();
      document.removeEventListener("visibilitychange", resume);
      document.removeEventListener("pointerover", intent);
      document.removeEventListener("pointerout", cancelHover);
      document.removeEventListener("focusin", intent);
      document.removeEventListener("pointerdown", intent);
    };
  }, [router, pathname, user?.id, loading]);
  return null;
}
