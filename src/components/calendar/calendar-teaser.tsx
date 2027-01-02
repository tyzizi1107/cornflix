"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useHomeCardDisplay } from "../home-card-display";
import { CalendarIcon, ChevronRightIcon } from "@/components/icons";
import { useAuth } from "@/components/auth/auth-provider";
import type { CalendarDay, CalendarEntry } from "@/lib/calendar";
import { loadCalendar } from "@/lib/load-calendar";
import { peekClientCache } from "@/lib/client-cache";
import { cn } from "@/lib/utils";
import { CalendarReleaseCard, calendarReleaseStatus } from "./calendar-release";

const MAX_RELEASES = 4;

function releaseVersion(entry: CalendarEntry, source: "vo" | "vf") {
  const type = entry.mediaType ?? "anime";
  if (entry.mangaSlug || type === "scan" || type === "webcomic") return "";
  return entry.releaseLang?.toUpperCase() ?? (type === "anime" && entry.planningSource !== "tmdb" ? (source === "vf" ? "VF" : "VOSTFR") : "");
}

export function CalendarTeaser({ title }: { title?: string }) {
  const display = useHomeCardDisplay();
  const { user } = useAuth();
  const hideEpisodeImages = user?.preferences.hideEpisodeImages ?? false;
  const cached = peekClientCache<Awaited<ReturnType<typeof loadCalendar>>>("home-calendar");
  const [todayIndex, setTodayIndex] = useState(cached?.todayIndex ?? 0);
  const [days, setDays] = useState<CalendarDay[] | null>(cached?.days ?? null);
  const [selected, setSelected] = useState<number | null>(null);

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

  const current = selected ?? todayIndex;
  const day = days[current] ?? days[todayIndex];
  if (!day) return null;

  const releases = [
    ...day.vo.map(entry => ({ entry, source: "vo" as const })),
    ...day.vf.map(entry => ({ entry, source: "vf" as const })),
  ]
    .map(release => ({ entry: release.entry, version: releaseVersion(release.entry, release.source) }))
    .sort((a, b) => (a.entry.startMinutes - b.entry.startMinutes) || a.entry.titre.localeCompare(b.entry.titre, "fr"));
  const visible = releases.slice(0, MAX_RELEASES);
  const available = releases.filter(({ entry }) => entry.disponible).length;
  const weekTotal = days.reduce((sum, item) => sum + item.vo.length + item.vf.length, 0);

  const parisNow = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  const dateAt = (index: number) => {
    const date = new Date(parisNow);
    date.setDate(parisNow.getDate() + index - todayIndex);
    return date;
  };
  const dayNumber = (index: number) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", timeZone: "Europe/Paris" }).format(dateAt(index));
  const monthShort = (index: number) => new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "Europe/Paris" }).format(dateAt(index)).replace(".", "");
  const isToday = current === todayIndex;

  return (
    <section className="group/row relative" aria-label={title || "Calendrier"}>
      <div className="overflow-hidden rounded-3xl border border-line bg-bg-soft shadow-[0_28px_70px_-48px_rgba(0,0,0,.95)]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-4 py-4 sm:px-6 sm:py-5">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-2xl bg-brand text-white shadow-lg shadow-brand/25">
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/20 via-transparent to-black/25" />
              <CalendarIcon className="relative size-6" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-2">
                Planning de la semaine
              </p>
              <h2 className="mt-0.5 truncate font-display text-2xl font-semibold tracking-tight text-ink sm:text-[30px]">
                {title || "Calendrier"}
              </h2>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="hidden rounded-full border border-line bg-panel px-3 py-1.5 text-xs font-semibold tabular-nums text-muted sm:inline-flex">
              {weekTotal} sortie{weekTotal !== 1 ? "s" : ""} cette semaine
            </span>
            <Link
              href="/calendrier"
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-panel px-4 text-sm font-bold text-ink transition hover:border-brand hover:bg-brand hover:text-white"
            >
              Tout le planning
              <ChevronRightIcon className="size-4" />
            </Link>
          </div>
        </div>

        <div className="grid lg:grid-cols-[230px_minmax(0,1fr)]">
          <div className="no-scrollbar flex gap-2 overflow-x-auto border-b border-line p-2.5 lg:flex-col lg:gap-1.5 lg:overflow-visible lg:border-b-0 lg:border-r lg:p-3.5">
            {days.map((item, index) => {
              const active = index === current;
              const count = item.vo.length + item.vf.length;
              return (
                <button
                  key={item.day}
                  type="button"
                  onClick={() => setSelected(index)}
                  aria-pressed={active}
                  className={cn(
                    "flex min-w-[86px] shrink-0 items-center justify-between gap-3 rounded-2xl border px-3 py-2.5 text-left transition duration-200 focus-visible:outline-2 focus-visible:outline-brand lg:w-full lg:min-w-0 lg:px-3.5",
                    active
                      ? "border-brand bg-brand text-white shadow-[0_16px_34px_-18px_rgba(165,17,32,1)]"
                      : "border-transparent bg-panel/60 text-muted hover:border-line hover:bg-panel-2 hover:text-ink",
                  )}
                >
                  <span className="flex flex-col leading-tight">
                    <span className={cn("text-[10px] font-bold uppercase tracking-[0.12em]", active ? "text-white/80" : index === todayIndex ? "text-brand-2" : "text-muted")}>
                      {item.day.slice(0, 3)}
                    </span>
                    <span className={cn("font-display text-xl font-extrabold tabular-nums", active ? "text-white" : "text-ink")}>
                      {dayNumber(index)}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "grid min-w-7 place-items-center rounded-full px-2 py-1 text-[11px] font-bold tabular-nums",
                      active
                        ? "bg-white/15 text-white"
                        : count > 0
                          ? "bg-brand/10 text-brand-2"
                          : "bg-panel-2 text-muted/70",
                    )}
                    title={`${count} sortie${count !== 1 ? "s" : ""}`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="min-w-0 p-3 sm:p-5">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2 px-1">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-2">
                  {isToday ? "Aujourd’hui" : "Jour sélectionné"}
                </p>
                <h3 className="mt-1 font-display flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                  {day.day} {dayNumber(current)} {monthShort(current)}
                  {isToday && (
                    <span className="rounded-full bg-brand/15 px-2.5 py-1 font-sans text-[10px] font-semibold tracking-normal text-brand-2">
                      Aujourd’hui
                    </span>
                  )}
                </h3>
              </div>
              <p className="text-xs text-muted sm:text-sm">
                {releases.length} sortie{releases.length !== 1 ? "s" : ""} au programme
                {available > 0 ? ` · ${available} disponible${available !== 1 ? "s" : ""}` : ""}
              </p>
            </div>

            {!visible.length ? (
              <Link
                href="/calendrier"
                className="flex min-h-[132px] items-center justify-center gap-3 rounded-2xl border border-dashed border-line bg-panel/40 px-5 text-center text-sm text-muted transition hover:border-brand/40 hover:text-ink"
              >
                <CalendarIcon className="size-5 shrink-0 text-brand-2" />
                <span>Aucune sortie prévue ce jour-là. Voir le planning complet.</span>
              </Link>
            ) : (
              <>
                <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                  {visible.map(({ entry, version }, index) => (
                    <li key={`${entry.id}-${version}-${index}`} className="min-w-0">
                      <CalendarReleaseCard
                        entry={entry}
                        version={version}
                        view="grid"
                        homeDisplay={display ?? undefined}
                        past={current < todayIndex}
                        status={calendarReleaseStatus(entry, current > todayIndex)}
                        hideEpisodeImages={hideEpisodeImages}
                      />
                    </li>
                  ))}
                </ul>
                {releases.length > MAX_RELEASES && (
                  <div className="mt-4 flex justify-center">
                    <Link
                      href="/calendrier"
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-2 transition hover:text-brand"
                    >
                      Voir les {releases.length} sorties du jour
                      <ChevronRightIcon className="size-4" />
                    </Link>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
