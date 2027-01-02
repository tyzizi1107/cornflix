"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import {
  ClockIcon,
  GridIcon,
  LogoutIcon,
  PlusIcon,
  SettingsIcon,
  ShieldIcon,
  UserIcon,
} from "@/components/icons";
import { FigChevronDownIcon, FigListPlusIcon, FigUserIcon } from "@/components/figma-icons";
import { avatarImageSrc } from "@/lib/avatar";
import { cn } from "@/lib/utils";

export function AccountMenu() {
  const { user, loading, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (loading) {
    return <div className="h-9 w-9 animate-pulse rounded-full bg-white/10 max-[380px]:h-8 max-[380px]:w-8 sm:h-10 sm:w-10" aria-hidden="true" />;
  }

  if (!user) {
    return (
      <Link
        href="/connexion"
        aria-label="Se connecter"
        title="Se connecter"
        className="grid size-9 place-items-center rounded-full text-white/70 transition-colors duration-200 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-brand max-[380px]:size-8 sm:size-10"
      >
        <FigUserIcon className="size-5" />
      </Link>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="Ouvrir le menu du compte"
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-9 shrink-0 items-center gap-0.5 rounded-full pr-0.5 transition-colors duration-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-brand max-[380px]:h-8 sm:h-10 sm:pr-1.5"
      >
        <img
          src={avatarImageSrc(user.avatar)}
          alt=""
          className="size-8 rounded-full object-cover max-[380px]:size-7 sm:size-8"
        />
        <FigChevronDownIcon className={cn("hidden size-3.5 text-white/60 transition sm:block", open && "rotate-180")} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+8px)] w-64 animate-fade-in overflow-hidden rounded-2xl border border-line bg-panel/95 p-1.5 shadow-[0_30px_80px_-30px_rgba(0,0,0,1)] backdrop-blur-xl"
        >
          <div className="px-3 pb-2 pt-2.5">
            <p className="truncate text-sm font-semibold text-white">{user.name}</p>
            <p className="truncate text-[11px] text-muted">{user.email}</p>
            {user.role === "admin" && (
              <span className="mt-2 inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-white/70">
                <ShieldIcon className="h-3 w-3" />
                Administrateur
              </span>
            )}
          </div>

          <div className="my-1 h-px bg-line" />

          <MenuLink href="/compte" onSelect={() => setOpen(false)} icon={<UserIcon className="h-4 w-4" />}>
            Mon compte
          </MenuLink>
          <MenuLink
            href="/ma-liste"
            onSelect={() => setOpen(false)}
            icon={<FigListPlusIcon className="size-5" />}
          >
            Ma liste
          </MenuLink>
          <MenuLink
            href="/historique"
            onSelect={() => setOpen(false)}
            icon={<ClockIcon className="h-4 w-4" />}
          >
            Historique
          </MenuLink>
          <MenuLink
            href="/demandes"
            onSelect={() => setOpen(false)}
            icon={<PlusIcon className="h-4 w-4" />}
          >
            Demandes
          </MenuLink>
          <MenuLink
            href="/compte?tab=preferences"
            onSelect={() => setOpen(false)}
            icon={<SettingsIcon className="h-4 w-4" />}
          >
            Préférences
          </MenuLink>
          {user.role === "admin" && (
            <MenuLink
              href="/administration"
              onSelect={() => setOpen(false)}
              icon={<GridIcon className="h-4 w-4" />}
            >
              Gérer CornFlix
            </MenuLink>
          )}

          <div className="my-1 h-px bg-line" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void signOut();
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-red-300 transition hover:bg-white hover:text-brand"
          >
            <LogoutIcon className="h-4 w-4" />
            Se déconnecter
          </button>
        </div>
      )}
    </div>
  );
}

function MenuLink({
  href,
  icon,
  children,
  onSelect,
}: {
  href: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  onSelect: () => void;
}) {
  return (
    <Link
      href={href}
      role="menuitem"
      onClick={onSelect}
      className="group flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-white/80 transition hover:bg-white hover:text-brand"
    >
      <span className="text-muted transition group-hover:text-brand">{icon}</span>
      {children}
    </Link>
  );
}
