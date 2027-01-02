"use client";

import Link from "next/link";
import { PendingPage } from "./pending-page";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnnouncementBell } from "@/components/announcements/announcement-bell";
import { AccountMenu } from "@/components/auth/account-menu";
import { BrandLogo } from "@/components/brand-logo";
import { MobileNav } from "@/components/mobile-nav";
import { SearchPopup } from "@/components/search-popup";
import { ActorDialog } from "@/components/actor-popup";
import { cn } from "@/lib/utils";
import { HomeIcon, GridIcon, CalendarIcon, TvIcon } from "@/components/icons";

function SearchLensIcon({ filled, className }: { filled: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      <circle cx="11" cy="11" r="7" className={cn("transition-colors duration-200", filled ? "fill-current" : "fill-transparent group-hover:fill-current")} />
      <path d="m20.5 20.5-4.2-4.2" />
    </svg>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  // La recherche est une fenêtre par-dessus la page, pas une page à part.
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  // Fiche acteur ouverte comme la recherche : en fenêtre par-dessus la page.
  // Arrivée par l'adresse `/acteur/<id>`, elle s'ouvre puis l'adresse revient à
  // l'accueil (voir `actor-open.tsx`).
  const [actor, setActor] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    const onSearch = (event: Event) => setSearchQuery((event as CustomEvent).detail?.query ?? "");
    const onActor = (event: Event) => {
      const detail = (event as CustomEvent).detail as { id?: string; name?: string } | undefined;
      if (detail?.id) setActor({ id: detail.id, name: detail.name ?? "" });
    };
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchQuery(current => current === null ? "" : null);
      }
    };
    window.addEventListener("keydown", shortcut);
    window.addEventListener("animevision:search", onSearch);
    window.addEventListener("animevision:actor", onActor);
    return () => {
      window.removeEventListener("animevision:search", onSearch);
      window.removeEventListener("animevision:actor", onActor);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const hideHeader = pathname.startsWith("/connexion") || pathname.startsWith("/inscription");
  const activeHref = NAV_ITEMS.find(({ href }) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/") || (href === "/catalogue" && pathname.startsWith("/mangas/")),
  )?.href;
  const navRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{ left: number; width: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const update = () => {
      const current = nav.querySelector<HTMLElement>('[data-nav-active="true"]');
      if (!current || !nav.offsetWidth) {
        setIndicator(null);
        return;
      }
      const next = { left: current.offsetLeft, width: current.offsetWidth, height: current.offsetHeight };
      setIndicator(previous => previous?.left === next.left && previous.width === next.width && previous.height === next.height ? previous : next);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    nav.querySelectorAll("[data-nav-active]").forEach(item => observer.observe(item));
    return () => observer.disconnect();
  }, [activeHref, hideHeader]);

  if (hideHeader) {
    return null;
  }

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-40 border-b transition-[background-color,border-color,box-shadow] duration-300",
        scrolled
          ? "border-white/[0.08] bg-bg/90 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.9)] backdrop-blur-xl"
          : "border-transparent bg-gradient-to-b from-black/85 via-black/55 to-black/20 backdrop-blur-md",
      )}
    >
      <div className="mx-auto grid h-[60px] max-w-[1480px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-3 max-[380px]:gap-1 max-[380px]:px-2 sm:h-[64px] sm:gap-3 sm:px-6 lg:h-[72px] lg:grid-cols-[1fr_auto_1fr] lg:gap-6 lg:px-10">
        <Link
          href="/"
          prefetch={false}
          className="group col-start-1 flex min-w-0 items-center justify-self-start rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand"
          aria-label="CornFlix, accueil"
        >
          <PendingPage href="/" />
          <span className="transition duration-300 group-hover:opacity-90 sm:hidden">
            <BrandLogo size="mobile" priority />
          </span>
          <span className="hidden transition duration-300 group-hover:opacity-90 sm:block lg:hidden">
            <BrandLogo size="compact" priority />
          </span>
          <span className="hidden transition duration-300 group-hover:opacity-90 lg:block">
            <BrandLogo size="header" priority />
          </span>
        </Link>

        <MobileNav />

        <nav
          ref={navRef}
          aria-label="Navigation du site"
          className="relative isolate col-start-2 hidden h-11 items-center gap-0.5 justify-self-center rounded-full border border-white/[0.09] bg-white/[0.055] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.3)] backdrop-blur-xl lg:flex"
        >
          <span
            aria-hidden="true"
            className="site-nav-indicator pointer-events-none absolute left-0 top-1 rounded-full bg-brand shadow-[0_6px_18px_rgba(165,17,32,0.4)]"
            style={{
              transform: `translateX(${indicator?.left ?? 0}px)`,
              width: indicator?.width ?? 0,
              height: indicator?.height ?? 0,
              opacity: indicator ? 1 : 0,
            }}
          />
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeHref === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                data-nav-active={active}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "site-nav-item relative z-10 inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-full px-4 text-[13px] font-semibold xl:px-5 xl:text-sm",
                  active
                    ? "text-white"
                    : "text-white/65 hover:bg-white/[0.08] hover:text-white",
                )}
              >
                <Icon aria-hidden="true" className={cn("h-4 w-4 shrink-0", !active && "opacity-75")} />
                {item.label}
                <PendingPage href={item.href} />
              </Link>
            );
          })}
        </nav>

        <div className="col-start-3 flex items-center gap-0.5 justify-self-end sm:gap-1 lg:gap-1.5">
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            aria-label="Ouvrir la recherche"
            title="Rechercher"
            aria-expanded={searchQuery !== null}
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+k Meta+k"
            className={cn(
              "group grid size-9 shrink-0 place-items-center transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand max-[380px]:size-8 sm:size-10",
              searchQuery !== null ? "text-brand" : "text-white/70 hover:text-brand",
            )}
          >
            <SearchLensIcon filled={searchQuery !== null} className="size-5" />
          </button>
          <AnnouncementBell />
          <span aria-hidden="true" className="mx-0.5 hidden h-5 w-px bg-white/10 lg:block" />
          <AccountMenu />
        </div>
      </div>
      {searchQuery !== null && <SearchPopup initialQuery={searchQuery} onClose={() => setSearchQuery(null)} />}
      {actor && <ActorDialog id={actor.id} name={actor.name} close={() => setActor(null)} />}
    </header>
  );
}

const NAV_ITEMS = [
  { href: "/", label: "Accueil", icon: HomeIcon },
  { href: "/catalogue", label: "Catalogue", icon: GridIcon },
  { href: "/calendrier", label: "Calendrier", icon: CalendarIcon },
  { href: "/tv", label: "TV en direct", icon: TvIcon },
] as const;
