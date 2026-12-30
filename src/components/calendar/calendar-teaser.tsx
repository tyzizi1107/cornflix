"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SectionRow } from "@/components/section-row";
import { CalendarIcon } from "@/components/icons";
import { useAuth } from "@/components/auth/auth-provider";
import type { CalendarDay } from "@/lib/calendar";
import { loadCalendar } from "@/lib/load-calendar";
import { peekClientCache } from "@/lib/client-cache";
import { CalendarReleaseCard, calendarReleaseStatus } from "./calendar-release";

export function CalendarTeaser({ title }: { title?: string }) {
  const { user } = useAuth();
  const hideEpisodeImages = user?.preferences.hideEpisodeImages ?? false;
  const cached = peekClientCache<Awaited<ReturnType<typeof loadCalendar>>>("home-calendar");
  const [todayIndex, setTodayIndex] = useState(cached?.todayIndex ?? 0);
  const [days, setDays] = useState<CalendarDay[] | null>(cached?.days ?? null);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void loadCalendar().then(calendrier => {
        if (active && calendrier?.days) {
          setTodayIndex(calendrier.todayIndex);
          setDays(calendrier.days);
        }
      }).catch(() => undefined);
    };
    refresh();
    // Rafraîchissement rare : les sorties changent une fois par jour au plus.
    const timer = setInterval(refresh, 5 * 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (!days || days.length < 7 || days.every(day => day.vo.length === 0 && day.vf.length === 0)) return null;

  const today = days[todayIndex];
  if (!today) return null;

  const all = [
    ...today.vo.map((entry) => ({ entry, version: "VO" as const })),
    ...today.vf.map((entry) => ({ entry, version: "VF" as const })),
  ].sort((a, b) => a.entry.titre.localeCompare(b.entry.titre, "fr"));
  const entries = all.slice(0, 8);
  const cards = entries.map((release, index) => {
    const { entry, version } = release;
    return (
      <div
        key={`${version}-${entry.id}-${entry.season}-${entry.episode}-${index}`}
        className="min-w-0 w-[148px] shrink-0 snap-start sm:w-[190px] lg:w-[calc((100%-80px)/5)] xl:w-[calc((100%-100px)/6)]"
      >
        <CalendarReleaseCard
          entry={entry}
          version={entry.mangaLang?.toUpperCase() ?? entry.releaseLang?.toUpperCase() ?? ((!entry.mediaType || entry.mediaType === "anime") && entry.planningSource !== "tmdb" ? (version === "VO" ? "VOSTFR" : "VF") : "")}
          view="grid"
          past={false}
          status={calendarReleaseStatus(entry, false)}
          hideEpisodeImages={hideEpisodeImages}
        />
      </div>
    );
  });
  const available = all.filter(({ entry }) => entry.disponible).length;

  return (
    <SectionRow
      title={title || `Programme du ${today.day.toLocaleLowerCase("fr-FR")}`}
      subtitle={`${all.length} sortie${all.length !== 1 ? "s" : ""} au programme${available ? ` · ${available} disponible${available !== 1 ? "s" : ""}` : ""}`}
      href="/calendrier"
      showArrows={entries.length > 5}
    >
      {entries.length === 0 ? (
        <Link
          href="/calendrier"
          className="flex min-h-[112px] w-full shrink-0 items-center gap-3 rounded-xl border border-line bg-bg-soft px-5 text-sm text-muted transition hover:border-brand/40 sm:w-[420px]"
        >
          <CalendarIcon className="size-6 shrink-0 text-brand-2" /><span>Aucune sortie prévue aujourd&apos;hui. Voir le planning complet.</span>
        </Link>
      ) : cards}
    </SectionRow>
  );
}
