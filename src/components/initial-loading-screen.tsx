"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useAuth } from "./auth/auth-provider";
import { LAST_ACTIVE_KEY, SESSION_KEY } from "./splash-boot";

export function InitialLoadingScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const warmed = useRef(new Map<string, number>());

  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_KEY, "1");
      localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
    } catch {}
    // Le logo disparaît dès l’hydratation, sans attendre les images ni le compte.
    document.documentElement.removeAttribute("data-splash");
  }, []);

  useEffect(() => {
    const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } })
      .connection;
    if (network?.saveData || network?.effectiveType?.includes("2g") || /^\/(watch|regarder)\//.test(pathname))
      return;
    function warm(href: string) {
      if (document.hidden || href === pathname) return;
      const key = (user?.id ?? "guest") + ":" + href;
      const now = Date.now();
      for (const [k, at] of warmed.current) if (now - at > 30000) warmed.current.delete(k);
      if (warmed.current.has(key)) return;
      warmed.current.set(key, now);
      router.prefetch(href);
    }
    const routes = [
      "/catalogue",
      "/calendrier",
      "/",
      "/ma-liste",
      "/notifications",
      "/annonces",
      "/watch-party",
    ];
    if (user) routes.push("/compte");
    let timer: number;
    let idle: number;
    function schedule() {
      if (!routes.length) return;
      timer = window.setTimeout(() => {
        const run = () => {
          if (!document.hidden && !warmed.current.has("search")) {
            warmed.current.set("search", Infinity);
            void fetch("/api/recherche/tendances?prewarm=1").catch(() => undefined);
          }
          warm(routes.shift()!);
          schedule();
        };
        if (window.requestIdleCallback) idle = window.requestIdleCallback(run, { timeout: 2000 });
        else run();
      }, 400);
    }
    if (!loading) schedule();
    let hover: number;
    function cancelHover() {
      window.clearTimeout(hover);
    }
    function intent(event: Event) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a[href], [data-prefetch-href]");
      if (link instanceof HTMLElement && link.dataset.prefetchHref?.startsWith("/")) {
        cancelHover();
        const href = link.dataset.prefetchHref;
        if (event.type === "pointerover") hover = window.setTimeout(() => warm(href), 110);
        else warm(href);
        return;
      }
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.origin !== location.origin ||
        link.target ||
        link.hasAttribute("download")
      )
        return;
      if (
        !/^\/(serie|movie|anime|compte|catalogue|calendrier|ma-liste|annonces|notifications|administration|watch-party|conditions-utilisation|confidentialite)(\/|$)/.test(
          link.pathname,
        )
      )
        return;
      cancelHover();
      const href = link.pathname + link.search;
      if (event.type === "pointerover") hover = window.setTimeout(() => warm(href), 110);
      else warm(href);
    }
    document.addEventListener("pointerover", intent);
    document.addEventListener("pointerout", cancelHover);
    document.addEventListener("focusin", intent);
    document.addEventListener("pointerdown", intent);
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      cancelHover();
      document.removeEventListener("pointerover", intent);
      document.removeEventListener("pointerout", cancelHover);
      document.removeEventListener("focusin", intent);
      document.removeEventListener("pointerdown", intent);
    };
  }, [router, pathname, user?.id, loading]);

  return (
    <div
      aria-hidden="true"
      className="av-splash pointer-events-none fixed inset-0 z-[130] grid place-items-center bg-black"
    >
      <img src="/images/cornflix-wordmark.svg" alt="" width={275} height={70} className="max-w-[65vw]" />
    </div>
  );
}
