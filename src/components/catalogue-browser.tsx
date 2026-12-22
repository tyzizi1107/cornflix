"use client";

import Link from "next/link";
import { PendingPage } from "./pending-page";
import { useEffect, useMemo, useState } from "react";

import { SearchSelect } from "@/components/search-select";
import { CalendarIcon, GridIcon, StarIcon, CloseIcon, ChevronDownIcon, SearchIcon } from "@/components/icons";
import { TitlePoster } from "@/components/title-poster";
import { detailHref, hasAnimationGenre, isAnimeType, isFilm, type AnimeSummary } from "@/lib/anime-types";
import { titleMatcher } from "@/lib/title-search";
import { useLibrary } from "@/lib/library";

type Kind = "tout" | "film" | "serie" | "anime";

const KINDS: Array<{ value: Kind; label: string }> = [
  { value: "tout", label: "Tous" },
  { value: "film", label: "Films" },
  { value: "serie", label: "Séries" },
  { value: "anime", label: "Animés" },
];

const SORTS = [
  { value: "populaire", label: "Popularité" },
  { value: "note", label: "Les mieux notés" },
  { value: "recent", label: "Les plus récents" },
  { value: "az", label: "De A à Z" },
] as const;

const PAGE_SIZE = 30;

export type CatalogueBrowserItem = Pick<
  AnimeSummary,
  "id" | "titre" | "autresNoms" | "type" | "affiche" | "genres" | "date" | "score"
>;

function yearOf(item: Pick<CatalogueBrowserItem, "date">): number | null {
  const match = /^(\d{4})/.exec(item.date ?? "");
  return match ? Number(match[1]) : null;
}

function isAnimated(item: Pick<CatalogueBrowserItem, "type" | "genres">): boolean {
  return isAnimeType(item.type) || hasAnimationGenre(item.genres);
}

export function CatalogueBrowser({
  items,
  initialRating,
  initialQuery,
  initialGenre,
  initialYear = "",
  initialKind,
  initialSort,
}: {
  items: CatalogueBrowserItem[];
  initialRating: string;
  initialQuery: string;
  initialGenre: string;
  initialYear?: string;
  initialKind: Kind;
  initialSort: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [genre, setGenre] = useState(initialGenre);
  const [year, setYear] = useState(initialYear);
  const [rating, setRating] = useState(initialRating);
  const [sort, setSort] = useState(
    SORTS.some((option) => option.value === initialSort) ? initialSort : "populaire",
  );
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [searchPopularity, setSearchPopularity] = useState<Record<string, number>>({});
  const { progress } = useLibrary();

  useEffect(() => {
    let active = true;
    fetch("/api/recherche/tendances?mode=counts", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<{ counts?: Record<string, number> }>) : null))
      .then((payload) => {
        if (active && payload?.counts) setSearchPopularity(payload.counts);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Chaque menu tient compte des autres critères, sans exclure ses propres alternatives.
  const { filtered, genres, years, ratings } = useMemo(() => {
    const match = titleMatcher(query);
    const genreCounts = new Map<string, number>();
    const years = new Set<string>();
    const ratings = new Set<string>();
    const ids = new Set<string>();
    const matches: { item: CatalogueBrowserItem; rank: number }[] = [];
    for (const item of items) {
      if (ids.has(item.id)) continue;
      const type = isFilm(item.type) ? "film" : isAnimated(item) ? "anime" : "serie";
      if (kind !== "tout" && kind !== type) continue;
      const rank = query.trim() ? match(item) : 1;
      if (!rank) continue;
      ids.add(item.id);
      const date = item.date?.slice(0, 4);
      const hasYear = !year || date === year;
      const hasGenre = !genre || item.genres.includes(genre);
      const hasRating = !rating || item.score >= Number(rating);
      if (hasYear && hasRating) {
        for (const name of item.genres) genreCounts.set(name, (genreCounts.get(name) ?? 0) + 1);
      }
      if (hasGenre && hasRating && date) years.add(date);
      if (hasGenre && hasYear) {
        for (let n = 5; n <= 9 && n <= item.score; n++) ratings.add(String(n));
      }
      if (hasYear && hasGenre && hasRating) matches.push({ item, rank });
    }
    matches.sort(({ item: a, rank: ra }, { item: b, rank: rb }) => {
      const byScore = (b.score || 0) - (a.score || 0);
      const byDate = (b.date || "").localeCompare(a.date || "");
      if (sort === "az") return a.titre.localeCompare(b.titre, "fr");
      if (sort === "recent") return byDate || byScore;
      if (sort === "note") return byScore || byDate;
      return rb - ra || (searchPopularity[b.id] ?? 0) - (searchPopularity[a.id] ?? 0) || byScore || byDate;
    });
    return {
      filtered: matches.map(({ item }) => item),
      genres: [...genreCounts.keys()].sort((a, b) => genreCounts.get(b) - genreCounts.get(a)),
      years: [...years].sort().reverse(),
      ratings: [...ratings],
    };
  }, [items, kind, query, genre, year, rating, sort, searchPopularity]);

  useEffect(() => {
    setVisible(PAGE_SIZE);
    const url = new URL(location.href);
    const filters = {
      q: query.trim(),
      type: kind === "tout" ? "" : kind,
      genre,
      year,
      rating,
      sort: sort === "populaire" ? "" : sort,
    };
    for (const [key, value] of Object.entries(filters)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    url.searchParams.delete("lang");
    url.searchParams.delete("page");
    if (url.href !== location.href) window.history.replaceState(null, "", url);
  }, [query, kind, genre, year, rating, sort]);

  const reset = () => {
    setQuery("");
    setKind("tout");
    setGenre("");
    setYear("");
    setRating("");
    setSort("populaire");
  };
  const advanced = [
    {
      short: "Genre",
      icon: <GridIcon className="size-4" />,
      label: "Tous les genres",
      value: genre,
      change: setGenre,
      options: genres,
      format: (v: string) => v,
    },
    {
      short: "Année",
      icon: <CalendarIcon className="size-4" />,
      label: "Toutes les années",
      value: year,
      change: setYear,
      options: years,
      format: (v: string) => v,
    },
    {
      short: "Note",
      icon: <StarIcon className="size-4" />,
      label: "Toutes les notes",
      value: rating,
      change: setRating,
      options: ratings,
      format: (v: string) => `★ ${v}/10 et plus`,
    },
  ];
  const active = advanced.filter((f) => f.value);
  const hasFilters = Boolean(active.length || query || kind !== "tout" || sort !== "populaire");
  const currentYear = new Date().getFullYear();
  return (
    <div className="relative mx-auto max-w-[1480px] px-4 pb-24 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <h1 className="mb-6 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">Catalogue</h1>
      <section
        aria-label="Recherche et filtres"
        className="rounded-3xl border border-line bg-bg-soft shadow-xl shadow-black/10"
      >
        <div className="relative flex items-center gap-3 border-b border-line px-4 py-4 focus-within:border-brand/70 sm:px-7 sm:py-5">
          <SearchIcon className="size-6 shrink-0 text-brand-2" />
          <input
            type="search"
            aria-label="Rechercher dans le catalogue"
            placeholder="Rechercher un titre…"
            maxLength={120}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-10 min-w-0 flex-1 bg-transparent text-lg font-semibold text-ink outline-none placeholder:text-muted/70 sm:text-2xl [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              aria-label="Effacer la recherche"
              onClick={() => setQuery("")}
              className="grid size-9 place-items-center rounded-full bg-panel text-muted hover:bg-panel-2"
            >
              <CloseIcon className="size-5" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-7">
          <div className="flex max-w-full rounded-full bg-panel p-1">
            {KINDS.map((option) => (
              <button
                key={option.value}
                onClick={() => setKind(option.value)}
                aria-pressed={kind === option.value}
                className="rounded-full px-3 py-2 text-sm font-semibold text-muted transition hover:text-ink aria-pressed:bg-brand aria-pressed:text-white sm:px-6 sm:py-2.5"
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 max-sm:w-full">
            <button
              onClick={() => setMoreFiltersOpen(!moreFiltersOpen)}
              aria-controls="catalogue-filters"
              aria-expanded={moreFiltersOpen}
              className="flex h-12 items-center gap-2 rounded-xl border border-line bg-panel px-4 text-sm font-semibold hover:border-brand/60 aria-expanded:border-brand aria-expanded:bg-brand/10 aria-expanded:text-brand-2"
            >
              <FilterSlidersIcon />
              Filtres
              {active.length > 0 && (
                <span className="rounded-full bg-brand px-1.5 text-xs text-white">{active.length}</span>
              )}
            </button>
            <div className="min-w-0 flex-1 sm:w-56">
              <SearchSelect
                label="Trier par"
                icon={
                  <svg
                    className="size-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7 20V4m-4 4 4-4 4 4M17 4v16m-4-4 4 4 4-4" />
                  </svg>
                }
                value={sort}
                onChange={setSort}
                options={SORTS.map((o) => ({
                  value: o.value,
                  label: query.trim() && o.value === "populaire" ? "Pertinence" : o.label,
                }))}
              />
            </div>
          </div>
        </div>
        <div id="catalogue-filters" hidden={!moreFiltersOpen} className="px-4 pb-4 sm:px-7">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
            {advanced.map((f) => (
              <SearchSelect
                key={f.label}
                label={f.short}
                icon={f.icon}
                value={f.value}
                onChange={f.change}
                options={[
                  { value: "", label: f.label },
                  ...Array.from(new Set([f.value, ...f.options].filter(Boolean))).map((value) => ({
                    value,
                    label: f.format(value),
                  })),
                ]}
              />
            ))}
          </div>
        </div>
        <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-5 empty:hidden sm:px-7">
          {active.map((f) => (
            <button
              key={f.label}
              onClick={() => f.change("")}
              className="flex shrink-0 items-center gap-2 rounded-full bg-brand px-3 py-2 text-xs font-semibold text-white"
            >
              {f.format(f.value)}
              <CloseIcon className="size-3.5" />
            </button>
          ))}
          {genres
            .filter((name) => name !== genre)
            .slice(0, 8)
            .map((name) => (
              <button
                key={name}
                onClick={() => setGenre(name)}
                className="shrink-0 rounded-full border border-line px-3.5 py-2 text-xs font-medium text-muted hover:bg-panel hover:text-ink"
              >
                {name}
              </button>
            ))}
        </div>
      </section>
      <div className="mt-8 flex items-baseline justify-between gap-3">
        <h2 aria-live="polite" className="font-display text-xl font-semibold tracking-tight sm:text-2xl">
          {filtered.length.toLocaleString("fr-FR")} titre{filtered.length > 1 ? "s" : ""}
        </h2>
        {hasFilters && (
          <button onClick={reset} className="text-sm font-semibold text-brand-2 hover:underline">
            Tout effacer
          </button>
        )}
      </div>
      {!filtered.length ? (
        <div className="py-16 text-center">
          <p className="font-semibold">Aucun titre ne correspond à ces critères.</p>
          <button
            onClick={reset}
            className="mt-4 rounded-full bg-brand px-5 py-3 text-sm font-semibold text-white"
          >
            Réinitialiser les filtres
          </button>
        </div>
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 xl:gap-x-5">
          {filtered.slice(0, visible).map((item) => (
            <li key={item.id} className="min-w-0">
              <Link href={detailHref(item.id)} prefetch={false} className="group block" aria-label={item.titre}>
                <PendingPage href={detailHref(item.id)} />
                <TitlePoster
                  title={item.titre}
                  poster={item.affiche}
                  year={yearOf(item)}
                  type={item.type}
                  score={item.score}
                  started={Boolean(progress[item.id])}
                  fresh={yearOf(item) >= currentYear - 1}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {visible < filtered.length && (
        <div className="mt-10 flex justify-center">
          <button
            onClick={() => setVisible((count) => count + PAGE_SIZE)}
            aria-label="Afficher plus de titres"
            title="Afficher plus"
            className="grid size-12 place-items-center rounded-full bg-brand text-white hover:bg-white hover:text-brand"
          >
            <ChevronDownIcon className="size-6" />
          </button>
        </div>
      )}
    </div>
  );
}

function FilterSlidersIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ?? "h-4 w-4"}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <line x1="1" y1="14" x2="7" y2="14" />
      <line x1="9" y1="8" x2="15" y2="8" />
      <line x1="17" y1="16" x2="23" y2="16" />
    </svg>
  );
}
