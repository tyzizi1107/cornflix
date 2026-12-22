"use client";

import { PosterImage } from "@/components/poster-image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { SectionRow } from "@/components/section-row";
import { ClockIcon } from "@/components/icons";
import { useAuth } from "@/components/auth/auth-provider";
import { LanguageFlags } from "@/components/language-flags";
import type { CalendarDay } from "@/lib/calendar";
import { detailHref } from "@/lib/anime-types";
import { loadCalendar } from "@/lib/load-calendar";
import { peekClientCache } from "@/lib/client-cache";

export function CalendarTeaser({ title }: { title?: string }) {
  const { user } = useAuth();
  const hideEpisodeImages = user?.preferences.hideEpisodeImages ?? false;
  const cached = peekClientCache<Awaited<ReturnType<typeof loadCalendar>>>("home-calendar");
  const [todayIndex, setTodayIndex] = useState(cached?.todayIndex ?? 0);
  const [days, setDays] = useState<CalendarDay[] | null>(cached?.days ?? null);

  useEffect(() => {
    let active = true;
    loadCalendar()
      .then((calendrier) => {
        if (active && calendrier?.days) {
          setTodayIndex(calendrier.todayIndex);
          setDays(calendrier.days);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (!days || days.length < 7) return null;

  const today = days[todayIndex];
  if (!today) return null;

  const [hour, minute] = new Date().toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris" }).split(":").map(Number);
  const nowMinutes = hour * 60 + minute;
  const all = [
    ...today.vo.map((entry) => ({ entry, version: "VO" as const })),
    ...today.vf.map((entry) => ({ entry, version: "VF" as const })),
  ].sort((a, b) => a.entry.startMinutes - b.entry.startMinutes);
  // Les sorties déjà passées d'abord (les plus récentes en tête) : à 22 h, on
  // ne montre pas une diffusion annoncée à 02:44 comme si elle arrivait.
  const upcoming = all.filter(({ entry }) => !entry.time || entry.startMinutes > nowMinutes);
  const past = all.filter(({ entry }) => Boolean(entry.time) && entry.startMinutes <= nowMinutes).reverse();
  const entries = [...past, ...upcoming].slice(0, 8);

  return (
    <SectionRow
      title={title || `Programme du ${today.day.toLocaleLowerCase("fr-FR")}`}
      subtitle={
        upcoming.length > 0
          ? `${past.length} déjà sortie${past.length > 1 ? "s" : ""} · ${upcoming.length} à venir aujourd'hui.`
          : `${past.length} sortie${past.length > 1 ? "s" : ""} aujourd'hui, toutes déjà en ligne.`
      }
      href="/calendrier"
    >
      {entries.length === 0 ? (
        <Link
          href="/calendrier"
          className="flex min-h-[92px] w-full shrink-0 items-center rounded-xl border border-dashed border-line bg-panel/30 px-5 text-sm text-muted transition hover:border-brand/40 hover:text-white sm:w-[420px]"
        >
          Aucune sortie prévue pour aujourd&apos;hui. Consulte le planning complet.
        </Link>
      ) : entries.map(({ entry, version }) => (
        <Link
          key={`${version}-${entry.id}-${entry.season}-${entry.episode}`}
          href={(entry.tmdbId ?? entry.id).startsWith("tv-") || (entry.tmdbId ?? entry.id).startsWith("movie-") ? detailHref((entry.tmdbId ?? entry.id)) : "/calendrier"}
          className="group group/calendar w-[148px] shrink-0 snap-start sm:w-[190px] lg:w-[calc((100%-80px)/5)]"
        >
          <div className="relative aspect-[246.4/300] overflow-hidden rounded-lg bg-panel transition duration-300">
            <PosterImage
                src={entry.affiche}
                alt=""
                className={`h-full w-full object-cover object-top transition duration-700 ease-out group-hover/calendar:scale-[1.06] ${hideEpisodeImages ? "blur-md" : ""}`}

              />
            <div className="absolute inset-0 bg-gradient-to-t from-bg/95 via-bg/5 to-transparent" />
            {entry.mediaType === "anime" && <LanguageFlags languages={[version === "VO" ? "vostfr" : "vf"]} enabled />}
            <p className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 font-mono text-[10px] tabular-nums text-white backdrop-blur-sm">
              <ClockIcon className="h-2.5 w-2.5" />
              {entry.time ?? "—"}
            </p>
          </div>
          <div className="mt-3 px-0.5">
            <h3 className="truncate text-base font-bold text-white transition-colors group-hover/calendar:text-brand-2">
              {entry.titre}
            </h3>
            <p className="mt-1 truncate text-[13px] font-medium text-muted">
              {entry.season ? entry.season : entry.mediaType === "film" ? "Film" : entry.mediaType === "serie" ? "Série" : "Animé"}{entry.episode ? ` · Ép. ${entry.episode}` : ""}
            </p>
          </div>
        </Link>
      ))}
    </SectionRow>
  );
}
