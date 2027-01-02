"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import {
  ClockIcon,
  ExternalLinkIcon,
  GridIcon,
  HomeIcon,
  MegaphoneIcon,
  MonitorIcon,
  PlusIcon,
  ShieldIcon,
  SparklesIcon,
  UserIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";

type NavLink = {
  href: string;
  label: string;
  hint: string;
  icon: typeof GridIcon;
  exact?: boolean;
};

const GROUPS: Array<{ title: string; links: NavLink[] }> = [
  {
    title: "Pilotage",
    links: [
      { href: "/administration", label: "Vue d’ensemble", hint: "Tableau de bord", icon: GridIcon, exact: true },
      { href: "/administration/veille", label: "Synchronisation", hint: "Catalogue, mangas & calendrier", icon: ClockIcon },
      { href: "/administration/audience", label: "Audience", hint: "Pages consultées", icon: MonitorIcon },
    ],
  },
  {
    title: "Contenus",
    links: [
      { href: "/administration/accueil", label: "Accueil", hint: "Bannière et rubriques", icon: HomeIcon },
      { href: "/administration/catalogue", label: "Catalogue", hint: "Fiches et corrections", icon: SparklesIcon },
      { href: "/administration/annonces", label: "Annonces", hint: "Messages aux membres", icon: MegaphoneIcon },
      { href: "/administration/demandes", label: "Demandes d’ajout", hint: "Fiches demandées par les membres", icon: PlusIcon },
      { href: "/administration/dmca", label: "Signalements DMCA", hint: "Demandes relatives aux contenus", icon: ShieldIcon },
    ],
  },
  {
    title: "Communauté",
    links: [
      { href: "/administration/comptes", label: "Comptes", hint: "Membres et blocages", icon: UserIcon },
      { href: "/administration/avatars", label: "Avatars", hint: "Icônes proposées aux membres", icon: SparklesIcon },
    ],
  },
];

function normalizePath(pathname: string) {
  if (pathname === "/admin") return "/administration";
  if (pathname.startsWith("/admin/")) return `/administration${pathname.slice("/admin".length)}`;
  return pathname;
}

export function AdminNav({ user }: { user: { name: string; email: string } }) {
  const pathname = normalizePath(usePathname() ?? "");

  return (
    <div className="overflow-hidden rounded-[28px] border border-line bg-panel/70 shadow-2xl shadow-black/30 backdrop-blur">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-black/15 px-4 py-3.5 lg:px-5">
        <div className="flex items-center gap-3">
          <BrandLogo size="compact" />
          <span className="hidden rounded-full border border-brand/30 bg-brand/15 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.16em] text-brand-2 lg:inline-flex">
            Admin
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted lg:hidden">
          <ShieldIcon className="h-3.5 w-3.5 text-brand-2" />
          Administration
        </span>
      </div>

      <div className="p-2.5 lg:p-3">
        <nav aria-label="Outils d’administration" className="no-scrollbar flex gap-1.5 overflow-x-auto lg:flex-col lg:gap-4 lg:overflow-visible">
          {GROUPS.map((group) => (
            <div key={group.title} className="contents lg:block">
              <p className="mb-1.5 hidden px-2 text-[10px] font-bold uppercase tracking-[0.16em] text-muted/70 lg:block">
                {group.title}
              </p>
              <div className="flex gap-1.5 lg:flex-col lg:gap-1">
                {group.links.map((link) => {
                  const normalizedHref = normalizePath(link.href);
                  const active = link.exact
                    ? pathname === normalizedHref
                    : pathname === normalizedHref || pathname.startsWith(`${normalizedHref}/`);
                  const Icon = link.icon;
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group inline-flex shrink-0 items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-semibold transition lg:w-full",
                        active
                          ? "bg-brand text-white shadow-lg shadow-brand/20"
                          : "text-muted hover:bg-white/[0.05] hover:text-white",
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0 transition",
                          active ? "text-white" : "text-muted group-hover:text-white",
                        )}
                      />
                      <span className="min-w-0">
                        <span className="block whitespace-nowrap">{link.label}</span>
                        <span className={cn("hidden text-[10px] font-normal lg:block", active ? "text-white/70" : "text-muted/70")}>
                          {link.hint}
                        </span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      <div className="hidden border-t border-line bg-black/15 p-3 lg:block">
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-bg/50 p-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/15 text-sm font-bold text-brand-2">
            {user.name.trim().slice(0, 1).toUpperCase() || "A"}
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-white">{user.name}</p>
            <p className="truncate text-[10px] text-muted">{user.email}</p>
          </div>
        </div>
        <Link
          href="/"
          className="mt-2 flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-muted transition hover:bg-white/[0.05] hover:text-white"
        >
          Voir le site public
          <ExternalLinkIcon className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
