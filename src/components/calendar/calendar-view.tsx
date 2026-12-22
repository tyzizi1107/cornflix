"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CalendarIcon, ChevronRightIcon, ClockIcon, CloseIcon, GridIcon, SearchIcon } from "@/components/icons";
import { PosterImage } from "@/components/poster-image";
import { useAuth } from "@/components/auth/auth-provider";
import { detailHref, typeLabel } from "@/lib/anime-types";
import type { CalendarDay, CalendarEntry, WeekDay } from "@/lib/calendar";
import { normalizeTitle } from "@/lib/title-search";
import { cn } from "@/lib/utils";

import { loadCalendar } from "@/lib/load-calendar";
import { peekClientCache, rememberClientValue } from "@/lib/client-cache";

export type CalendarData = { days: CalendarDay[]; todayIndex: number; week: WeekDay[] };
type Release = { entry: CalendarEntry; version: string };
const kinds = [
  ["all", "Tous"],
  ["film", "Films"],
  ["serie", "Séries"],
  ["anime", "Animés"],
] as const;

export function CalendarView({ preview = false, generatedAt = 0, ...initial }: CalendarData & { preview?: boolean; generatedAt?: number }) {
  const [updated, setUpdated] = useState<CalendarData | null>(() =>
    !preview && Date.now() - generatedAt > 60_000 ? peekClientCache<CalendarData>("home-calendar") ?? null : null
  );
  useEffect(() => {
    if (preview) return;
    if (Date.now() - generatedAt < 60_000) {
      rememberClientValue("home-calendar", initial, 30_000);
      setUpdated(null);
      return;
    }
    let active = true;
    void loadCalendar().then(data => {
      if (active && data?.days.length === 7) setUpdated(data);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [generatedAt, preview]);
  const { days, todayIndex, week } = updated ?? initial;
  const { user } = useAuth();
  const [selected, setSelected] = useState(todayIndex);
  const [mode, setMode] = useState<"timeline" | "grid" | null>(null);
  const view = mode ?? user?.preferences.calendarView ?? "grid";
  const [kind, setKind] = useState<(typeof kinds)[number][0]>("all");
  const [query, setQuery] = useState("");
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const update = () => {
      const [hour, minute] = new Date().toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris" }).split(":").map(Number);
      setNow(hour * 60 + minute);
    };
    update();
    const timer = setInterval(update, 30000);
    return () => clearInterval(timer);
  }, []);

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
          releases.push({ entry, version: type === "anime" ? (source === "vf" ? "VF" : "VOSTFR") : "" });
        }
      }
      return releases.sort(
        (a, b) => a.entry.startMinutes - b.entry.startMinutes || a.entry.titre.localeCompare(b.entry.titre, "fr"),
      );
    });
  }, [week, days, kind, query]);

  const total = schedule.reduce((sum, releases) => sum + releases.length, 0);
  const day = week[selected];
  const entries = schedule[selected] ?? [];
  const filtered = Boolean(query.trim() || kind !== "all");
  const otherDay = schedule.findIndex((list) => list.length > 0);
  const first = week[0],
    last = week[week.length - 1];
  const next =
    selected === todayIndex && now !== null
      ? entries.findIndex(({ entry }) => entry.time && entry.startMinutes > now)
      : -1;
  const pill =
    "rounded-full px-3 py-2 text-sm font-semibold text-muted transition hover:text-ink aria-pressed:bg-brand aria-pressed:text-white sm:px-6 sm:py-2.5";

  return (
    <>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">Calendrier</h1>
        <div className="flex items-center gap-2 text-sm text-muted">
          <CalendarIcon className="size-4 text-brand-2" />
          <span>
            {first.date} {first.month === last.month ? "" : first.month} – {last.date} {last.month}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {total} sortie{total > 1 && "s"}
          </span>
        </div>
      </header>
      <section
        aria-label="Planning de la semaine"
        className="rounded-3xl border border-line bg-bg-soft shadow-xl shadow-black/10"
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-4 focus-within:border-brand/70 sm:px-7 sm:py-5">
          <SearchIcon className="size-6 shrink-0 text-brand-2" />
          <input
            type="search"
            aria-label="Rechercher dans le calendrier"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Rechercher une sortie…"
            className="h-10 min-w-0 flex-1 bg-transparent text-lg font-semibold text-ink outline-none placeholder:text-muted/70 sm:text-2xl [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              aria-label="Effacer la recherche"
              onClick={() => setQuery("")}
              className="grid size-9 place-items-center rounded-full bg-panel hover:bg-panel-2"
            >
              <CloseIcon className="size-5" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-4 sm:px-7">
          <div className="flex rounded-full bg-panel p-1">
            {kinds.map(([key, label]) => (
              <button key={key} aria-pressed={kind === key} className={pill} onClick={() => setKind(key)}>
                {label}
              </button>
            ))}
          </div>
          <button
            onClick={() => setSelected(todayIndex)}
            className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2 text-sm font-semibold text-ink hover:border-brand/60 hover:bg-panel"
          >
            <CalendarIcon className="size-4 text-brand-2" />
            Aujourd’hui
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 px-2 pb-3 sm:gap-2 sm:px-7 sm:pb-6">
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
                  "relative flex min-w-0 flex-col items-center gap-1 rounded-xl border py-3 transition sm:rounded-2xl sm:py-4",
                  active
                    ? "border-brand bg-brand text-white"
                    : "border-transparent bg-panel/65 text-muted hover:bg-panel-2",
                )}
              >
                <span className="text-[11px] font-medium sm:text-sm">
                  <span className="lg:hidden">{info.short}</span>
                  <span className="hidden lg:inline">{info.day}</span>
                </span>
                <span
                  className={cn(
                    "font-display text-xl font-bold tabular-nums sm:text-3xl",
                    active ? "text-inherit" : "text-ink",
                  )}
                >
                  {info.date}
                </span>
                <span className="text-[11px] tabular-nums sm:text-xs">
                  {count}
                  <span className="hidden sm:inline"> sortie{count > 1 && "s"}</span>
                </span>
                {info.isToday && <span className="absolute -bottom-px h-1 w-5 rounded-full bg-brand sm:w-10" />}
              </button>
            );
          })}
        </div>
      </section>
      <div className="mt-8 flex items-center justify-between gap-2">
        <div aria-live="polite">
          <h2 className="font-display text-xl font-semibold tracking-tight text-ink sm:text-2xl">
            {day.day} {day.date} {day.month}
          </h2>
          <p className="mt-1 text-xs text-muted sm:text-sm">
            {entries.length} sortie{entries.length > 1 && "s"} au programme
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
          className={
            view === "grid"
              ? "mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 xl:gap-x-5"
              : "mt-5 space-y-3"
          }
        >
          {entries.map(({ entry, version }, index) => {
            const id = entry.tmdbId ?? entry.id;
            const href = /^(tv|movie)-\d+$/.test(id)
              ? detailHref(id)
              : "/catalogue?q=" + encodeURIComponent(entry.titre);
            const past =
              selected < todayIndex || (day.isToday && now !== null && !!entry.time && entry.startMinutes <= now);
            const status = entry.disponible ? "Disponible" : index === next ? "À suivre" : "";
            const meta =
              entry.eventType === "added"
                ? "Ajout au catalogue"
                : [entry.season, entry.episode && `Épisode ${entry.episode}`].filter(Boolean).join(" · ") ||
                  typeLabel(entry.mediaType ?? "anime");
            const poster = (
              <PosterImage
                src={entry.affiche?.replace("/t/p/original/", "/t/p/w342/") ?? null}
                alt={entry.titre}
                className={cn(
                  "motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-105",
                  user?.preferences.hideEpisodeImages && "blur-md",
                )}
              />
            );
            const badge = status && (
              <span
                className="cf-tag rounded-lg px-2 py-1 text-[11px] font-semibold"
              >
                {status}
              </span>
            );
            return (
              <li key={`${entry.id}-${version}-${index}`} className="min-w-0">
                {view === "grid" ? (
                  <Link href={href} prefetch={false} className="group block">
                    <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-line bg-panel transition group-hover:border-brand/70 sm:rounded-2xl">
                      {poster}
                      <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-1">
                        <span className="inline-flex items-center gap-1 rounded-lg cf-tag px-2 py-1 text-xs font-semibold tabular-nums text-white">
                          <ClockIcon className="size-3" />
                          {entry.time || "À préciser"}
                        </span>
                        {version && (
                          <span className="rounded-lg cf-tag px-1.5 py-1 text-[10px] font-bold text-white">
                            {version}
                          </span>
                        )}
                      </div>
                      {badge && <div className="absolute bottom-3 left-2">{badge}</div>}
                    </div>
                    <h3
                      title={entry.titre}
                      className="mt-2.5 truncate text-sm font-bold text-ink transition group-hover:text-brand-2"
                    >
                      {entry.titre}
                    </h3>
                    <p className="mt-1 truncate text-xs text-muted">{meta}</p>
                  </Link>
                ) : (
                  <div className="relative grid grid-cols-[3rem_1rem_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[5rem_1.5rem_minmax(0,1fr)] sm:gap-4">
                    <span
                      className={cn(
                        "text-right text-sm font-semibold tabular-nums sm:text-base",
                        past ? "text-muted" : "text-ink",
                      )}
                    >
                      {entry.time || "—"}
                    </span>
                    <span className="relative flex h-full items-center justify-center">
                      <span
                        className={cn(
                          "absolute -inset-y-1.5 w-0.5 bg-brand",
                          index === 0 && "top-1/2",
                          index === entries.length - 1 && "bottom-1/2",
                        )}
                      />
                      <span
                        className={cn(
                          "relative rounded-full bg-brand ring-4 ring-bg",
                          index === next ? "size-4" : "size-2.5",
                        )}
                      />
                    </span>
                    <Link
                      prefetch={false}
                      href={href}
                      className="group flex min-w-0 items-center gap-3 rounded-2xl border border-line bg-panel p-2.5 transition hover:border-brand/60 sm:gap-5 sm:p-3"
                    >
                      <div className="aspect-[2/3] w-12 shrink-0 overflow-hidden rounded-lg sm:w-16">{poster}</div>
                      <div className="min-w-0 flex-1">
                        <h3 className="line-clamp-2 text-sm font-bold group-hover:text-brand-2 sm:text-base">
                          {entry.titre}
                        </h3>
                        <p className="mt-1 text-xs text-muted">
                          {[meta, version, !entry.time && "Heure à préciser"].filter(Boolean).join(" · ")}
                        </p>
                        {entry.synopsis && (
                          <p className="mt-2 hidden truncate text-sm text-muted md:block">{entry.synopsis}</p>
                        )}
                        {badge && <div className="mt-2 sm:hidden">{badge}</div>}
                      </div>
                      <div className="hidden sm:block">{badge}</div>
                      <ChevronRightIcon className="hidden size-5 shrink-0 text-muted sm:block" />
                    </Link>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-8 text-right text-xs text-muted">
        Horaires des séries fournis par{" "}
        <a
          href="https://www.tvmaze.com/"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          TVmaze
        </a>
      </p>
    </>
  );
}
