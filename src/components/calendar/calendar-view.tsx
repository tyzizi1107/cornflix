"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarIcon, ClockIcon, GridIcon, SearchIcon, TrashIcon } from "@/components/icons";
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
          const isManga = Boolean(entry.mangaSlug) || type === "scan" || type === "webcomic";
          releases.push({ entry, version: isManga ? "" : entry.releaseLang?.toUpperCase() ?? (type === "anime" && entry.planningSource !== "tmdb" ? (source === "vf" ? "VF" : "VOSTFR") : "") });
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
    "site-nav-item rounded-full px-3 py-2 text-sm font-semibold text-muted hover:bg-white hover:text-brand aria-pressed:bg-brand aria-pressed:text-white sm:px-5 sm:py-2.5";

  return (
    <>
      <header className="mb-7 flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-brand-2">
            <CalendarIcon className="size-3.5" />
            Planning hebdomadaire
          </p>
          <h1 className="mt-4 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">Calendrier</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Toutes les sorties de films, séries, animes, scans et webcomics, jour par jour.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSelected(todayIndex)}
          className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-5 text-sm font-bold text-white shadow-lg shadow-brand/25"
        >
          <CalendarIcon className="size-4" /> Aujourd’hui
        </button>
      </header>

      {!preview && days.every(day => day.vo.length === 0 && day.vf.length === 0) && (
        <p className="mb-5 rounded-2xl border border-line bg-panel p-4 text-sm text-muted">
          Aucune sortie n’est programmée pour cette semaine.
        </p>
      )}

      <section
        aria-label="Planning de la semaine"
        className="overflow-hidden rounded-3xl border border-line bg-bg-soft shadow-[0_28px_70px_-48px_rgba(0,0,0,.95)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-6 sm:py-5">
          <p className="flex items-center gap-2.5 text-sm font-semibold text-ink sm:text-base">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-2">
              <CalendarIcon className="size-4" />
            </span>
            Du {first.date} {first.month === last.month ? "" : first.month} au {last.date} {last.month}
          </p>
          <span className="rounded-full border border-line bg-panel px-3 py-1.5 text-xs font-semibold tabular-nums text-muted sm:text-sm">
            {total} sortie{total !== 1 ? "s" : ""} cette semaine
          </span>
        </div>
        <div className="grid grid-cols-7 gap-1 p-1.5 sm:gap-2.5 sm:p-4 lg:gap-3 lg:p-5">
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
                  "group/day relative flex min-w-0 flex-col items-center gap-1 rounded-xl border px-1 py-2.5 transition duration-200 focus-visible:outline-2 focus-visible:outline-brand sm:gap-1.5 sm:rounded-[1.25rem] sm:px-2 sm:py-4",
                  active
                    ? "border-brand bg-brand text-white shadow-[0_16px_34px_-18px_rgba(165,17,32,1)]"
                    : info.isToday
                      ? "border-brand/40 bg-brand/[.08] text-ink hover:border-brand/70 hover:bg-brand/15"
                      : "border-line bg-panel/50 text-muted hover:-translate-y-0.5 hover:border-brand/30 hover:bg-panel-2 hover:text-ink",
                )}
              >
                <span
                  className={cn(
                    "truncate text-[10px] font-bold uppercase tracking-[0.1em] sm:text-xs",
                    active ? "text-white/85" : info.isToday ? "text-brand-2" : "text-muted",
                  )}
                >
                  <span className="lg:hidden">{info.short}</span>
                  <span className="hidden lg:inline">{info.day}</span>
                </span>
                <span
                  className={cn(
                    "font-display grid size-8 place-items-center rounded-full text-lg font-extrabold tabular-nums sm:size-12 sm:text-2xl",
                    active
                      ? "bg-white/15 text-white"
                      : info.isToday
                        ? "bg-brand/15 text-brand-2"
                        : "text-ink",
                  )}
                >
                  {info.date}
                </span>
                <span
                  className={cn(
                    "flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums sm:px-2 sm:py-1 sm:text-[11px]",
                    active ? "bg-white/15 text-white" : count > 0 ? "bg-panel text-ink" : "text-muted/70",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 rounded-full",
                      active ? "bg-white" : count > 0 ? "bg-brand-2" : "bg-muted/40",
                    )}
                  />
                  {count}
                  <span className="hidden sm:inline"> sortie{count > 1 && "s"}</span>
                </span>
                {info.isToday && !active && (
                  <span aria-hidden="true" className="absolute right-2 top-2 hidden size-1.5 rounded-full bg-brand sm:block" />
                )}
              </button>
            );
          })}
        </div>
      </section>

      <div className="mt-6 flex flex-col gap-3 rounded-3xl border border-line bg-bg-soft p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
        <div
          role="group"
          aria-label="Type de contenu"
          className="no-scrollbar flex w-full gap-1 overflow-x-auto rounded-full bg-panel p-1 sm:w-auto"
        >
          {kinds.map(([key, label]) => (
            <button key={key} aria-pressed={kind === key} className={cn(pill, "shrink-0")} onClick={() => setKind(key)}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-panel px-4 transition focus-within:border-brand/70 sm:max-w-xs">
          <SearchIcon className="size-4 shrink-0 text-brand-2" />
          <input
            type="search"
            aria-label="Rechercher dans le calendrier"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Rechercher une sortie…"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              aria-label="Effacer la recherche"
              onClick={() => setQuery("")}
              className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-panel-2"
            >
              <TrashIcon className="size-4" />
            </button>
          )}
        </div>
      </div>

      <div className="mt-7 flex flex-wrap items-center justify-between gap-3 sm:mt-9">
        <div aria-live="polite">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-2">
            {day.isToday ? "Aujourd’hui" : "Jour sélectionné"}
          </p>
          <h2 className="mt-1 font-display flex flex-wrap items-center gap-2.5 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {day.day} {day.date} {day.month}
            {day.isToday && (
              <span className="rounded-full bg-brand/15 px-2.5 py-1 font-sans text-[10px] font-semibold tracking-normal text-brand-2 sm:text-xs">
                Aujourd’hui
              </span>
            )}
          </h2>
          <p className="mt-1 text-xs text-muted sm:text-sm">
            {entries.length} sortie{entries.length !== 1 && "s"} au programme
            {availableCount > 0 && ` · ${availableCount} disponible${availableCount !== 1 ? "s" : ""}`}
          </p>
        </div>
        <div role="group" aria-label="Affichage" className="flex rounded-full border border-line bg-panel p-1">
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
                className="inline-flex h-9 items-center gap-2 rounded-full px-3 text-sm font-semibold text-muted transition hover:bg-white hover:text-brand aria-pressed:bg-brand aria-pressed:text-white sm:px-4"
              >
                <Icon className="size-4" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {!entries.length ? (
        <div className="mt-5 flex flex-col items-center rounded-3xl border border-dashed border-line bg-bg-soft px-4 py-14 text-center">
          <span className="grid size-14 place-items-center rounded-2xl bg-brand/10 text-brand-2">
            <CalendarIcon className="size-7" />
          </span>
          <p className="mt-4 font-semibold">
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
              aria-label="Tout effacer"
              title="Tout effacer"
              className="mx-auto mt-4 grid size-9 place-items-center rounded-full text-brand-2 transition duration-300 ease-out hover:bg-white/10"
            >
              <TrashIcon className="size-4" />
            </button>
          )}
        </div>
      ) : (
        <ul
          className={
            view === "grid"
              ? "mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
              : "mt-6 space-y-3"
          }
        >
          {entries.map(({ entry, version }, index) => {
            const past = selected < todayIndex;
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
        </a>{" "}
        · Planning des animes, scans et webcomics :{" "}
        <a
          href="https://anime-sama.tv/planning/"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          Anime-Sama
        </a>
      </p>
    </>
  );
}
