"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PendingPage } from "./pending-page";
import { cn } from "@/lib/utils";
import { HomeIcon, GridIcon, CalendarIcon, TvIcon } from "@/components/icons";

const MOBILE_ITEMS = [
  { href: "/", label: "Accueil", icon: HomeIcon },
  { href: "/catalogue", label: "Catalogue", icon: GridIcon },
  { href: "/calendrier", label: "Calendrier", icon: CalendarIcon },
  { href: "/tv", label: "TV en direct", icon: TvIcon },
] as const;

/** Calendrier mobile : la même icône, remplie en rouge avec les traits intérieurs dans la couleur du fond. */
function MobileCalendarIcon({ active }: { active: boolean }) {
  const details = cn(
    "transition-[stroke] duration-200",
    active ? "stroke-bg" : "stroke-current group-hover:stroke-bg",
  );
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="size-[22px] shrink-0 sm:size-6"
    >
      <rect
        x="3"
        y="5"
        width="18"
        height="16"
        rx="2.5"
        className={cn(
          "transition-[fill] duration-200",
          active ? "fill-current" : "fill-transparent group-hover:fill-current",
        )}
      />
      <path d="M8 3v4M16 3v4" />
      <path d="M3 10h18" className={details} />
      <path d="M8 14h2M14 14h2M8 17.5h2M14 17.5h2" className={details} />
    </svg>
  );
}

/** Navigation mobile compacte : icônes seules, agrandies pour rester faciles à toucher. */
export function MobileNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Navigation du site sur mobile"
      className="col-start-2 flex min-w-0 items-center justify-center gap-1.5 max-[380px]:gap-0.5 sm:gap-3 lg:hidden"
    >
      {MOBILE_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = item.href === "/"
          ? pathname === "/"
          : pathname === item.href || pathname.startsWith(item.href + "/") || (item.href === "/catalogue" && pathname.startsWith("/mangas/"));
        return (
          <Link
            key={item.href}
            href={item.href}
            prefetch={false}
            aria-label={item.label}
            title={item.label}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group grid size-10 shrink-0 place-items-center transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand max-[380px]:size-9 sm:size-11",
              active ? "text-brand" : "text-white/60 hover:text-brand",
            )}
          >
            {item.href === "/calendrier" ? (
              <MobileCalendarIcon active={active} />
            ) : (
              <Icon
                aria-hidden="true"
                className={cn(
                  "size-[22px] shrink-0 transition-[fill,color] duration-200 sm:size-6",
                  active ? "fill-current" : "fill-transparent group-hover:fill-current",
                )}
              />
            )}
            <PendingPage href={item.href} />
          </Link>
        );
      })}
    </nav>
  );
}
