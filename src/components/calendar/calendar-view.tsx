"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarIcon, ClockIcon, CloseIcon, GridIcon, SearchIcon } from "@/components/icons";
import { useAuth } from "@/components/auth/auth-provider";
import type { CalendarDay, CalendarEntry, WeekDay } from "@/lib/calendar";
import { normalizeTitle } from "@/lib/title-search";
import { cn } from "@/lib/utils";

import { loadCalendar } from "@/lib/load-calendar";
import { peekClientCache, rememberClientValue } from "@/lib/client-cache";
import { CalendarReleaseCard, calendarReleaseStatus } from "./calendar-release";

export type CalendarData = { days: CalendarDay[]; todayIndex: number; week: WeekDay[] };
type Release = { entry: CalendarEntry; version: string };
const kinds = [
  ["all", "Tous"],
  ["film", "Films"],
  ["serie", "Séries"],
  ["anime", "Animes"],
  ["scan", "Scans"],
  ["webcomic", "Webcomics"],
] as const;

export function CalendarView({ preview = false, generatedAt = 0, ...initial }: CalendarData & { preview?: boolean; generatedAt?: number }) {
  const [updated, setUpdated] = useState<CalendarData | null>(() =>
    !preview && Date.now() - generatedAt > 60_000 ? peekClientCache<CalendarData>("home-calendar") ?? null : null
  );
  useEffect(() => {
    if (preview) return;
    let active = true;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void loadCalendar().then(data => {
        if (active && data?.days.length === 7) setUpdated(data);
      }).catch(() => undefined);
    };
    if (Date.now() - generatedAt < 60_000) {
      rememberClientValue("home-calendar", initial, 30_000);
      setUpdated(null);
    } else refresh();
    // Rafraîchissement rare : les sorties changent une fois par jour au plus.
    const timer = setInterval(refresh, 5 * 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [generatedAt, preview]);
  const { days, todayIndex, week } = updated ?? initial;
  const { user } = useAuth();
  const [selected, setSelected] = useState(todayIndex);
  const [mode, setMode] = useState<"timeline" | "grid" | null>(null);
  const view = mode ?? user?.preferences.calendarView ?? "grid";
  const [kind, setKind] = useState<(typeof kinds)[number][0]>("all");
  const [query, setQuery] = useState("");
  const schedule = useMemo(() => {
    const words = normalizeTitle(query).split(" ").filter(Boolean);
    return week.map(({ index }) => {
      const day = days[index];
      if (!day) return [];
      const releases: Release[] = [];
      for (const source of ["vo", "vf"] as const) {
        for (const entry of day[source]) {
          const type = entry.mediaType ?? "anime";
          if (kind !== "all" && type !== kind) continue;
          if (words.length) {
            const text = normalizeTitle(
              [entry.titre, entry.episodeTitle, ...entry.genres, entry.synopsis].join(" "),
            );
            if (!words.every((word) => text.includes(word))) continue;
          }
          releases.push({ entry, version: entry.mangaLang?.toUpperCase() ?? entry.releaseLang?.toUpperCase() ?? (type === "anime" && entry.planningSource !== "tmdb" ? (source === "vf" ? "VF" : "VOSTFR") : "") });
        }
      }
      return releases.sort(
        (a, b) => a.entry.titre.localeCompare(b.entry.titre, "fr"),
      );
    });
  }, [week, days, kind, query]);

  const total = schedule.reduce((sum, releases) => sum + releases.length, 0);
  const day = week[selected];
  const entries = schedule[selected] ?? [];
  const availableCount = entries.filter(({ entry }) => entry.disponible).length;
  const filtered = Boolean(query.trim() || kind !== "all");
  const otherDay = schedule.findIndex((list) => list.length > 0);
  const first = week[0],
    last = week[week.length - 1];
  const pill =
    "rounded-full px-3 py-2 text-sm font-semibold text-muted transition hover:text-ink aria-pressed:bg-brand aria-pressed:text-white sm:px-6 sm:py-2.5";

  return (
    <>
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">Calendrier</h1>
        </div>
        <button type="button" onClick={() => setSelected(todayIndex)}
          className="inline-flex h-11 items-center gap-2 rounded-full border border-line bg-panel px-4 text-sm font-semibold text-ink transition hover:border-brand/60 hover:bg-panel-2">
          <CalendarIcon className="size-4 text-brand-2" /> Aujourd’hui
        </button>
      </header>
      {!preview && days.every(day => day.vo.length === 0 && day.vf.length === 0) && (
        <p className="mb-5 rounded-xl border border-line bg-panel p-4 text-sm text-muted">Aucune sortie n’est programmée pour cette semaine.</p>
      )}
      <section
        aria-label="Planning de la semaine"
        className="overflow-hidden rounded-2xl border border-line bg-bg-soft sm:rounded-3xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-4 pt-5 sm:px-6 sm:pt-6">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink sm:text-base">
            <CalendarIcon className="size-5 shrink-0 text-brand-2" />
            Du {first.date} {first.month === last.month ? "" : first.month} au {last.date} {last.month}
          </p>
          <span className="text-xs tabular-nums text-muted sm:text-sm">{total} sortie{total !== 1 ? "s" : ""}</span>
        </div>
        <div className="grid grid-cols-7 gap-1 px-2 pb-4 sm:gap-2 sm:px-6 sm:pb-6">
          {week.map((info) => {
            const count = schedule[info.index].length;
            const active = selected === info.index;
            return (
              <button
                key={info.index}
                aria-pressed={active}
                aria-current={info.isToday ? "date" : undefined}
                aria-label={`${info.day} ${info.date} ${info.month}, ${count} sorties`}
                onClick={() => setSelected(info.index)}
                className={cn(
                  "relative flex min-w-0 flex-col items-center gap-1.5 overflow-hidden rounded-xl border py-3 transition focus-visible:outline-2 focus-visible:outline-brand sm:gap-2 sm:rounded-2xl sm:py-4",
                  active
                    ? "border-brand bg-brand/15 text-ink"
                    : "border-line bg-panel/45 text-muted hover:bg-panel-2",
                )}
              >
                <span className={cn("text-[10px] font-semibold sm:text-sm", info.isToday && "text-brand-2")}>
                  <span className="lg:hidden">{info.short}</span>
                  <span className="hidden lg:inline">{info.day}</span>
                </span>
                <span
                  className={cn(
                    "font-display grid size-8 place-items-center rounded-full text-lg font-bold tabular-nums sm:size-11 sm:text-2xl",
                    active ? "bg-brand text-white" : "text-ink",
                  )}
                >
                  {info.date}
                </span>
                <span className="flex items-center gap-1 text-[10px] tabular-nums text-muted sm:text-xs">
                  {count > 0 && <span className={cn("hidden size-1.5 rounded-full sm:block", active ? "bg-brand-2" : "bg-muted/70")} />}{count}
                  <span className="hidden sm:inline"> sortie{count > 1 && "s"}</span>
                </span>
                {active && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-brand" />}
              </button>
            );
          })}
        </div>
      </section>
      <div className="mt-6 flex flex-wrap items-center gap-3 border-b border-line pb-5 sm:justify-between">
        <div role="group" aria-label="Type de contenu" className="flex w-full flex-wrap gap-1 rounded-2xl border border-line bg-bg-soft p-1 sm:w-auto sm:rounded-full">
          {kinds.map(([key, label]) => (
            <button key={key} aria-pressed={kind === key} className={cn(pill, "flex-1 sm:flex-none")} onClick={() => setKind(key)}>{label}</button>
          ))}
        </div>
        <div className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-panel px-3 transition focus-within:border-brand/70 sm:max-w-sm sm:px-4">
          <SearchIcon className="size-4 shrink-0 text-brand-2" />
          <input type="search" aria-label="Rechercher dans le calendrier" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher une sortie…" className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden" />
          {query && <button aria-label="Effacer la recherche" onClick={() => setQuery("")} className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-panel-2"><CloseIcon className="size-4" /></button>}
        </div>
      </div>
      <div className="mt-6 flex items-center justify-between gap-2 sm:mt-8">
        <div aria-live="polite">
          <h2 className="font-display flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight text-ink sm:text-3xl">
            {day.day} {day.date} {day.month}
            {day.isToday && <span className="rounded-full bg-brand/15 px-2.5 py-1 font-sans text-[10px] font-semibold tracking-normal text-brand-2 sm:text-xs">Aujourd’hui</span>}
          </h2>
          <p className="mt-1 text-xs text-muted sm:text-sm">
            {entries.length} sortie{entries.length !== 1 && "s"} au programme{availableCount > 0 && ` · ${availableCount} disponible${availableCount !== 1 ? "s" : ""}`}
          </p>
        </div>
        <div role="group" aria-label="Affichage" className="flex rounded-full bg-panel p-1">
          {(["grid", "timeline"] as const).map((key) => {
            const Icon = key === "grid" ? GridIcon : ClockIcon;
            const label = key === "grid" ? "Grille" : "Chronologie";
            return (
              <button
                key={key}
                aria-label={label}
                title={label}
                aria-pressed={view === key}
                onClick={() => setMode(key)}
                className="inline-flex h-10 items-center gap-2 rounded-full px-3 text-sm font-semibold text-muted transition hover:text-ink aria-pressed:bg-brand aria-pressed:text-white sm:px-4"
              >
                <Icon className="size-4" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>
      </div>
      {!entries.length ? (
        <div className="mt-5 rounded-2xl border border-line bg-bg-soft px-4 py-12 text-center">
          <CalendarIcon className="mx-auto mb-4 size-7 text-brand-2" />
          <p className="font-semibold">
            {filtered
              ? "Aucune sortie ne correspond à ces critères ce jour-là."
              : "Aucune sortie prévue ce jour-là."}
          </p>
          {otherDay >= 0 && (
            <button
              onClick={() => setSelected(otherDay)}
              className="mt-4 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white"
            >
              Voir les sorties du {week[otherDay].day.toLowerCase()}
            </button>
          )}
          {filtered && (
            <button
              onClick={() => {
                setQuery("");
                setKind("all");
              }}
              className="mx-auto mt-4 block text-sm font-semibold text-brand-2"
            >
              Tout effacer
            </button>
          )}
        </div>
      ) : (
        <ul
          className={view === "grid" ? "mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6" : "mt-5 space-y-3"}
        >
          {entries.map(({ entry, version }, index) => {
            const past =
              selected < todayIndex;
            return (
              <li key={`${entry.id}-${version}-${index}`} className="min-w-0">
                <CalendarReleaseCard
                  entry={entry}
                  version={version}
                  view={view}
                  past={past}
                  status={calendarReleaseStatus(entry, selected > todayIndex)}
                  first={index === 0}
                  last={index === entries.length - 1}
                  hideEpisodeImages={user?.preferences.hideEpisodeImages}
                />
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-8 text-right text-xs text-muted">
        Métadonnées des films et séries :{" "}
        <a
          href="https://www.themoviedb.org/"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          TMDB
        </a> · Planning des animes, scans et webcomics : <a href="https://anime-sama.tv/planning/" target="_blank" rel="noreferrer" className="underline underline-offset-2">Anime-Sama</a>
      </p>
    </>
  );
}
