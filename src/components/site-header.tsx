"use client";

import Link from "next/link";
import { PendingPage } from "./pending-page";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AnnouncementBell } from "@/components/announcements/announcement-bell";
import { AccountMenu } from "@/components/auth/account-menu";
import { BrandLogo } from "@/components/brand-logo";
import { MobileNav } from "@/components/mobile-nav";
import { SearchPopup } from "@/components/search-popup";
import { ActorDialog } from "@/components/actor-popup";
import { cn } from "@/lib/utils";
import { HomeIcon, SearchIcon, GridIcon, BookOpenIcon, CalendarIcon } from "@/components/icons";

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

  if (
    pathname.startsWith("/connexion") ||
    pathname.startsWith("/inscription")
  ) {
    return null;
  }

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-40 border-b border-line backdrop-blur-xl transition-colors duration-300",
        scrolled
          ? "bg-bg/95"
          : "bg-bg/70",
      )}
    >
      <div className="relative mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-10">
        <div className="flex items-center gap-8">
          <Link href="/" prefetch={false} className="group flex items-center" aria-label="CornFlix, accueil">
            <PendingPage href="/" />
            <span className="transition duration-300 group-hover:scale-105 lg:hidden">
              <BrandLogo size="compact" priority />
            </span>
            <Image
              src="/images/cornflix-wordmark.svg"
              alt=""
              width={172}
              height={44}
              priority
              className="hidden h-9 w-[140px] transition duration-300 group-hover:scale-[1.03] lg:block"
            />
          </Link>

          <nav aria-label="Navigation du site" className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-1 rounded-full border border-line bg-panel/75 p-1.5 lg:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              // « Recherche » ouvre la fenêtre de recherche (maquette 257:183),
              // elle n'est pas une page qu'on parcourt.
              if (item.href === "/recherche") {
                return (
                  <button
                    key={item.href}
                    type="button"
                    aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={() => setSearchQuery("")}
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-2 text-sm transition-colors xl:px-4",
                      active
                        ? "bg-brand font-semibold text-white"
                        : "font-medium text-muted hover:bg-white hover:text-brand",
                    )}
                  >
                    <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                );
              }
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={false}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-2 text-sm transition-colors xl:px-4",
                    active
                      ? "bg-brand font-semibold text-white"
                      : "font-medium text-muted hover:bg-white hover:text-brand",
                  )}
                >
                  <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                  {item.label}
                  <PendingPage href={item.href} />
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* Sous `lg`, les liens du centre sont masqués : ce bouton les
              remplace, sinon le site n'a plus aucune navigation sur mobile. */}
          <MobileNav />
          <AnnouncementBell />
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
  { href: "/recherche", label: "Recherche", icon: SearchIcon },
  { href: "/catalogue", label: "Catalogue", icon: GridIcon },
  { href: "/mangas", label: "Mangas", icon: BookOpenIcon },
  { href: "/calendrier", label: "Calendrier", icon: CalendarIcon },
] as const;
