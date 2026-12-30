"use client";

/**
 * Menu de navigation sur petit écran.
 *
 * Sur ordinateur, l'en-tête affiche les liens au centre (`lg:flex`). Sous `lg`,
 * ces liens étaient **masqués sans remplacement** : sur mobile il ne restait
 * que le logo, la cloche et le compte, donc plus aucune navigation.
 *
 * Ce bouton prend le relais sous `lg` et ouvre un panneau qui reprend les
 * mêmes entrées.
 */

import Link from "next/link";
import { PendingPage } from "./pending-page";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { HomeIcon, SearchIcon, GridIcon, BookOpenIcon, CalendarIcon } from "@/components/icons";

const MOBILE_ITEMS = [
  { href: "/", label: "Accueil", icon: HomeIcon },
  { href: "/catalogue", label: "Catalogue", icon: GridIcon },
  { href: "/mangas", label: "Mangas", icon: BookOpenIcon },
  { href: "/calendrier", label: "Calendrier", icon: CalendarIcon },
] as const;

export function MobileNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Un changement de page referme le panneau.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Échap referme ; le défilement de la page est bloqué tant qu'il est ouvert.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={open ? "Fermer le menu" : "Ouvrir le menu"}
        aria-expanded={open}
        aria-controls="mobile-nav-panel"
        className="grid h-10 w-10 place-items-center rounded-xl text-white/80 transition hover:bg-white/10 hover:text-white"
      >
        <span className="sr-only">Menu</span>
        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-none stroke-current" strokeWidth={2} strokeLinecap="round">
          {open ? (
            <path d="M6 6l12 12M18 6L6 18" />
          ) : (
            <>
              <path d="M4 7h16" />
              <path d="M4 12h16" />
              <path d="M4 17h16" />
            </>
          )}
        </svg>
      </button>

      {open && (
        <>
          {/* Voile : referme au toucher, sans bloquer la lecture du panneau. */}
          <button
            type="button"
            aria-label="Fermer le menu"
            onClick={() => setOpen(false)}
            className="mobile-nav-veil fixed inset-0 top-16 z-40 bg-black/60 backdrop-blur-sm"
          />
          <nav
            id="mobile-nav-panel"
            aria-label="Navigation du site sur mobile"
            className="fixed inset-x-0 top-16 z-50 max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-line bg-bg px-4 pb-6 pt-2 shadow-[0_20px_30px_-24px_rgba(0,0,0,0.8)]"
          >
            <ul className="divide-y divide-line">
              {MOBILE_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      prefetch={false}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center justify-between py-3.5 text-[15px] transition",
                        active ? "font-semibold text-white" : "font-medium text-muted hover:text-white",
                      )}
                    >
                      <span className="flex items-center gap-3"><Icon aria-hidden="true" className="h-5 w-5 shrink-0" />{item.label}</span>
                      <PendingPage href={item.href} />
                      {active && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-brand" />}
                    </Link>
                  </li>
                );
              })}
              <li>
                {/* La recherche est une fenêtre, pas une page : on l'ouvre par
                    l'événement que l'en-tête écoute déjà. */}
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    window.dispatchEvent(new CustomEvent("animevision:search"));
                  }}
                  className="flex w-full items-center justify-between py-3.5 text-left text-[15px] font-medium text-muted transition hover:text-white"
                >
                  <span className="flex items-center gap-3"><SearchIcon aria-hidden="true" className="h-5 w-5 shrink-0" />Recherche</span>
                </button>
              </li>
            </ul>
          </nav>
        </>
      )}
    </div>
  );
}
