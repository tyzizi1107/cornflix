"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ProfilePanel } from "@/components/account/profile-panel";
import { PreferencesPanel } from "@/components/account/preferences-panel";
import { SecurityPanel } from "@/components/account/security-panel";
import { useAuth } from "@/components/auth/auth-provider";
import { FigListPlusIcon } from "@/components/figma-icons";
import { ProfilePlaceholder } from "@/components/page-placeholders";
import { BellIcon, CalendarIcon, ChevronRightIcon, EyeIcon, HomeIcon, ListVideoIcon, PlayIcon, SettingsIcon, ShieldIcon, UserIcon } from "@/components/icons";
import { avatarImageSrc } from "@/lib/avatar";
import type { HomeSectionOption } from "@/lib/home-sections";
import { cn, formatDate } from "@/lib/utils";

type Tab = "profil" | "preferences" | "securite";

const TABS: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
  { id: "profil", label: "Profil", icon: <UserIcon className="h-4 w-4" /> },
  { id: "preferences", label: "Préférences", icon: <SettingsIcon className="h-4 w-4" /> },
  { id: "securite", label: "Sécurité", icon: <ShieldIcon className="h-4 w-4" /> },
];

const PREFERENCE_SECTIONS: Array<{ id: string; label: string; icon: React.ReactNode }> = [
  { id: "pref-confort", label: "Confort d’affichage", icon: <EyeIcon className="h-4 w-4" /> },
  { id: "pref-notifications", label: "Notifications", icon: <BellIcon className="h-4 w-4" /> },
  { id: "pref-langue", label: "Langue et épisodes", icon: <PlayIcon className="h-4 w-4" /> },
  { id: "pref-lecteur", label: "Lecteur vidéo CornFlix", icon: <ListVideoIcon className="h-4 w-4" /> },
  { id: "pref-accueil", label: "Personnaliser l’accueil", icon: <HomeIcon className="h-4 w-4" /> },
  { id: "pref-catalogue", label: "Catalogue et calendrier", icon: <CalendarIcon className="h-4 w-4" /> },
];

export function AccountView({
  initialTab = "profil",
  homeSectionOptions,
}: {
  initialTab?: Tab;
  homeSectionOptions?: HomeSectionOption[];
}) {
  const { user, loading } = useAuth();
  const [tab, setTab] = useState<Tab>(initialTab);

  useEffect(() => setTab(initialTab), [initialTab]);

  const [preview, setPreview] = useState<{ name: string; avatar: string } | null>(null);
  useEffect(() => setPreview(null), [tab, user?.id]);

  function selectTab(value: Tab) {
    setTab(value);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", value);
    window.history.replaceState(null, "", url);
  }

  if (loading && !user) return <ProfilePlaceholder />;
  if (!user) return null;

  const activeTab = TABS.find((item) => item.id === tab)!;

  return (
    <div className="account-view space-y-5 sm:space-y-7">
      <header className="relative isolate flex min-h-36 items-center justify-between gap-3 overflow-hidden rounded-3xl border border-line bg-panel p-5 sm:min-h-44 sm:px-8">
        <div
          className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 overflow-hidden sm:w-[46%]"
          aria-hidden="true"
        >
          <img
            src={avatarImageSrc(preview?.avatar ?? user.avatar)}
            alt=""
            className="absolute inset-0 size-full object-cover object-[50%_42%] opacity-50 sm:opacity-70"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-panel via-panel/60 to-panel/20" />
        </div>
        <div className="min-w-0">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-muted">
            <span className="h-4 w-1 rounded-full bg-brand" />
            Mon compte
            {user.role === "admin" && (
              <span className="rounded-full bg-brand px-2.5 py-1 text-[10px] text-white">Administrateur</span>
            )}
          </div>
          <h1 className="truncate font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl lg:text-5xl">
            Bienvenue, {preview?.name.trim() || user.name}
          </h1>
          <p className="mt-2 text-xs text-muted sm:text-sm">
            Membre depuis {formatDate(user.createdAt, { month: "long", year: "numeric" })}
          </p>
        </div>
        <Link
          href="/ma-liste"
          aria-label="Ma liste"
          title="Ma liste"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-white sm:size-12"
        >
          <FigListPlusIcon className="size-6" />
        </Link>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[278px_minmax(0,1fr)] lg:gap-7">
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-24">
          <div className="rounded-full border border-line bg-panel p-1 lg:rounded-3xl lg:p-4">
            <p className="mb-3 hidden px-4 pt-2 text-xs font-bold uppercase tracking-widest text-muted lg:block">
              Paramètres
            </p>
            <nav className="flex gap-1 lg:flex-col lg:gap-2" aria-label="Sections du compte">
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  aria-current={tab === item.id ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 flex-1 items-center justify-center gap-3 rounded-full px-1 text-xs font-semibold transition-colors sm:px-4 sm:text-sm lg:justify-start",
                    tab === item.id ? "bg-brand text-white" : "text-muted hover:bg-white hover:text-brand",
                  )}
                >
                  <span className="hidden sm:inline">{item.icon}</span>
                  {item.label}
                  <ChevronRightIcon className="ml-auto hidden size-4 lg:block" />
                </button>
              ))}
            </nav>
          </div>
          {tab === "preferences" && (
            <div className="hidden rounded-3xl border border-line bg-panel p-4 lg:block">
              <p className="mb-3 px-4 pt-2 text-xs font-bold uppercase tracking-widest text-muted">
                Accès rapide
              </p>
              <nav className="flex flex-col gap-1" aria-label="Sections des préférences">
                {PREFERENCE_SECTIONS.map((section) => (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => document.getElementById(section.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                    className="flex min-h-10 w-full items-center gap-3 rounded-full px-4 text-left text-sm font-semibold text-muted transition-colors hover:bg-white hover:text-brand"
                  >
                    <span className="shrink-0">{section.icon}</span>
                    {section.label}
                  </button>
                ))}
              </nav>
            </div>
          )}
        </aside>

        <section className="min-w-0" aria-label={activeTab.label}>
          {tab === "profil" && <ProfilePanel key={user.id} onPreview={setPreview} />}
          {tab === "preferences" && <PreferencesPanel options={homeSectionOptions} />}
          {tab === "securite" && <SecurityPanel />}
        </section>
      </div>
    </div>
  );
}
