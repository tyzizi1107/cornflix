"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { useEffect, useRef } from "react";
import { useAuth } from "./auth/auth-provider";

import { loadCalendar } from "@/lib/load-calendar";
import { PAGE_CACHE_MS, recentlyVisited, rememberPage } from "@/lib/visited-pages";
import { warmWatch } from "@/lib/warm-watch";

/** Routes déjà anticipées : partagé entre navigations pour ne pas relancer
 *  les mêmes requêtes à chaque changement de page. */
const warmed = new Map<string, number>();

export function RoutePreloader() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { user } = useAuth();
  const userKey = user?.id ?? "guest";
  const routeKey = pathname + (search.toString() ? `?${search.toString()}` : "");
  const currentRef = useRef(routeKey);
  currentRef.current = routeKey;
  const routerRef = useRef(router);
  routerRef.current = router;
  const userKeyRef = useRef(userKey);
  userKeyRef.current = userKey;
  useEffect(() => { rememberPage(location.pathname + location.search); }, [pathname, search]);

  function warm(href: string, explicitWatchIntent = false) {
    if (document.hidden || href === currentRef.current) return;
    const watch = /^\/(watch|regarder)\//.test(href);
    // Le carrousel et les cartes peuvent passer sous un pointeur immobile.
    // Ne pas résoudre les flux ni compiler le lecteur au simple survol.
    if (watch && !explicitWatchIntent) return;
    if (watch) warmWatch(href, { prepareVideo: true });
    if (recentlyVisited(href)) return;
    const key = userKeyRef.current + ":" + href;
    const now = Date.now();
    for (const [k, at] of warmed) if (now - at >= PAGE_CACHE_MS) warmed.delete(k);
    if (warmed.has(key)) return;
    warmed.set(key, now);
    if (warmed.size > 200) warmed.delete(warmed.keys().next().value!);
    // AUTO s'arrête à loading.tsx sur les routes dynamiques.
    // En développement, Next désactive le préchargement des routes.
    if (href === "/calendrier" && process.env.NODE_ENV === "development") {
      void loadCalendar().catch(() => undefined);
    } else {
      routerRef.current.prefetch(href, { kind: watch ? PrefetchKind.FULL : PrefetchKind.AUTO });
    }
  }
  const warmRef = useRef(warm);
  warmRef.current = warm;

  // Listeners posés une seule fois : les navigations ne les recréent plus.
  useEffect(() => {
    const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } })
      .connection;
    if (network?.saveData || network?.effectiveType?.includes("2g")) return;
    let hover = 0;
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
      cancelHover();
      if (event.type === "pointerover") {
        if ((event as PointerEvent).pointerType === "touch") return;
        hover = window.setTimeout(() => warmRef.current(href), 130);
      } else warmRef.current(href, event.type === "pointerdown");
    }
    document.addEventListener("pointerover", intent);
    document.addEventListener("pointerout", cancelHover);
    document.addEventListener("focusin", intent);
    document.addEventListener("pointerdown", intent);
    return () => {
      cancelHover();
      document.removeEventListener("pointerover", intent);
      document.removeEventListener("pointerout", cancelHover);
      document.removeEventListener("focusin", intent);
      document.removeEventListener("pointerdown", intent);
    };
  }, []);

  // Pas de cascade de chargements complets en arrière-plan : Next anticipe
  // déjà les liens visibles, et les intentions de navigation sont traitées
  // ci-dessus. Laisse la bande passante à la page réellement consultée.
  return null;
}
