"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";

import { SearchSelect } from "@/components/search-select";
import { CalendarIcon, GridIcon, StarIcon, CloseIcon, SearchIcon } from "@/components/icons";
import { TitlePoster } from "@/components/title-poster";
import { detailHref, type AnimeSummary } from "@/lib/anime-types";
import { PendingPage } from "./pending-page";
import { useLibrary } from "@/lib/library";

type Kind = "tout" | "film" | "serie" | "anime";

const KINDS: Array<{ value: Kind; label: string }> = [
  { value: "tout", label: "Tous" },
  { value: "film", label: "Films" },
  { value: "serie", label: "Séries" },
  { value: "anime", label: "Animes" },
];

const SORTS = [
  { value: "populaire", label: "Popularité" },
  { value: "note", label: "Les mieux notés" },
  { value: "recent", label: "Dernières mises à jour" },
  { value: "az", label: "De A à Z" },
] as const;

export type CatalogueBrowserItem = Pick<
  AnimeSummary,
  "id" | "titre" | "autresNoms" | "type" | "affiche" | "genres" | "date" | "score" | "sourceUpdatedAt" | "animeSource" | "hd"
>;

export type CatalogueBrowserFilters = {
  q: string;
  kind: Kind;
  genre: string;
  year: string;
  rating: string;
  sort: string;
};

function yearOf(item: Pick<CatalogueBrowserItem, "date">): number | null {
  const match = /^(\d{4})/.exec(item.date ?? "");
  return match ? Number(match[1]) : null;
}

export function CatalogueBrowser({
  items,
  total,
  page,
  pages,
  filters,
  genres,
  years,
  ratings,
}: {
  items: CatalogueBrowserItem[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  filters: CatalogueBrowserFilters;
  genres: string[];
  years: string[];
  ratings: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [queryInput, setQueryInput] = useState(filters.q);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const { progress } = useLibrary();

  useEffect(() => {
    setQueryInput(filters.q);
  }, [filters.q]);

  function hrefFor(patch: Partial<CatalogueBrowserFilters & { page: number }>) {
    const next = { ...filters, page, ...patch };
    const params = new URLSearchParams();
    const q = next.q.trim();
    if (q) params.set("q", q);
    if (next.kind !== "tout") params.set("type", next.kind);
    if (next.genre) params.set("genre", next.genre);
    if (next.year) params.set("year", next.year);
    if (next.rating) params.set("rating", next.rating);
    if (next.sort && next.sort !== "populaire") params.set("sort", next.sort);
    if (next.page > 1) params.set("page", String(next.page));
    const search = params.toString();
    return `${pathname}${search ? `?${search}` : ""}`;
  }

  function navigate(patch: Partial<CatalogueBrowserFilters & { page: number }>, scroll = false) {
    startTransition(() => {
      router.push(hrefFor(patch), { scroll });
    });
  }

  // Recherche automatique pendant la saisie, sans recharger toute la page.
  useEffect(() => {
    if (queryInput.trim() === filters.q.trim()) return;
    const timer = setTimeout(() => {
      navigate({ q: queryInput, page: 1 });
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    queryInput,
    filters.q,
    filters.kind,
    filters.genre,
    filters.year,
    filters.rating,
    filters.sort,
    page,
  ]);

  const clearQuery = () => {
    setQueryInput("");
    navigate({ q: "", page: 1 });
  };

  const reset = () => {
    setQueryInput("");
    navigate({ q: "", kind: "tout", genre: "", year: "", rating: "", sort: "populaire", page: 1 });
  };

  const advanced: Array<{
    key: "genre" | "year" | "rating";
    short: string;
    icon: ReactNode;
    label: string;
    value: string;
    change: (value: string) => void;
    options: string[];
    format: (v: string) => string;
  }> = [
    {
      key: "genre",
      short: "Genre",
      icon: <GridIcon className="size-4" />,
      label: "Tous les genres",
      value: filters.genre,
      change: (value) => navigate({ genre: value, page: 1 }),
      options: genres,
      format: (v: string) => v,
    },
    {
      key: "year",
      short: "Année",
      icon: <CalendarIcon className="size-4" />,
      label: "Toutes les années",
      value: filters.year,
      change: (value) => navigate({ year: value, page: 1 }),
      options: years,
      format: (v: string) => v,
    },
    {
      key: "rating",
      short: "Note",
      icon: <StarIcon className="size-4" />,
      label: "Toutes les notes",
      value: filters.rating,
      change: (value) => navigate({ rating: value, page: 1 }),
      options: ratings,
      format: (v: string) => `★ ${v}/10 et plus`,
    },
  ];
  const active = advanced.filter((f) => f.value);
  const hasFilters = Boolean(
    active.length || filters.q || filters.kind !== "tout" || filters.sort !== "populaire",
  );
  const currentYear = new Date().getFullYear();
  const currentPage = Math.min(page, pages);
  const goToPage = (next: number) => {
    const target = Math.max(1, Math.min(pages, next));
    if (target === currentPage) return;
    navigate({ page: target }, true);
  };

  return (
    <div
      className={
        "relative mx-auto max-w-[1480px] px-4 pb-24 pt-24 sm:px-6 lg:px-10 lg:pt-28" +
        (pending ? " opacity-70 transition-opacity" : "")
      }
      aria-busy={pending}
    >
      <h1 className="mb-6 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">Catalogue</h1>
      <div className="mb-6 flex items-center gap-3 text-sm font-semibold">
        <span className="rounded-full bg-brand px-5 py-2.5 text-white">Catalogue CornFlix</span>
      </div>
      <section
        aria-label="Recherche et filtres"
        className="rounded-3xl border border-line bg-bg-soft shadow-xl shadow-black/10"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            navigate({ q: queryInput, page: 1 });
          }}
          className="relative flex items-center gap-3 border-b border-line px-4 py-4 focus-within:border-brand/70 sm:px-7 sm:py-5"
        >
          <SearchIcon className="size-6 shrink-0 text-brand-2" />
          <input
            type="search"
            aria-label="Rechercher dans le catalogue"
            placeholder="Rechercher un titre…"
            maxLength={120}
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            className="h-10 min-w-0 flex-1 bg-transparent text-lg font-semibold text-ink outline-none placeholder:text-muted/70 sm:text-2xl [&::-webkit-search-cancel-button]:hidden"
          />
          {queryInput && (
            <button
              type="button"
              aria-label="Effacer la recherche"
              onClick={clearQuery}
              className="grid size-9 place-items-center rounded-full bg-panel text-muted hover:bg-panel-2"
            >
              <CloseIcon className="size-5" />
            </button>
          )}
        </form>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-7">
          <div className="flex max-w-full rounded-full bg-panel p-1">
            {KINDS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => navigate({ kind: option.value, page: 1 })}
                aria-pressed={filters.kind === option.value}
                className="rounded-full px-3 py-2 text-sm font-semibold text-muted transition hover:text-ink aria-pressed:bg-brand aria-pressed:text-white sm:px-6 sm:py-2.5"
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 max-sm:w-full">
            <button
              type="button"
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
                value={filters.sort}
                onChange={(value) => navigate({ sort: value, page: 1 })}
                options={SORTS.map((o) => ({
                  value: o.value,
                  label: filters.q.trim() && o.value === "populaire" ? "Pertinence" : o.label,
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
              type="button"
              onClick={() => f.change("")}
              className="flex shrink-0 items-center gap-2 rounded-full bg-brand px-3 py-2 text-xs font-semibold text-white"
            >
              {f.format(f.value)}
              <CloseIcon className="size-3.5" />
            </button>
          ))}
          {genres
            .filter((name) => name !== filters.genre)
            .slice(0, 8)
            .map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => navigate({ genre: name, page: 1 })}
                className="shrink-0 rounded-full border border-line px-3.5 py-2 text-xs font-medium text-muted hover:bg-panel hover:text-ink"
              >
                {name}
              </button>
            ))}
        </div>
      </section>
      <div className="mt-8 flex items-baseline justify-between gap-3">
        <h2 aria-live="polite" className="font-display text-xl font-semibold tracking-tight sm:text-2xl">
          {total.toLocaleString("fr-FR")} titre{total > 1 ? "s" : ""}
        </h2>
        {hasFilters && (
          <button type="button" onClick={reset} className="text-sm font-semibold text-brand-2 hover:underline">
            Tout effacer
          </button>
        )}
      </div>
      {!items.length ? (
        <div className="py-16 text-center">
          <p className="font-semibold">Aucun titre ne correspond à ces critères.</p>
          <button
            type="button"
            onClick={reset}
            className="mt-4 rounded-full bg-brand px-5 py-3 text-sm font-semibold text-white"
          >
            Réinitialiser les filtres
          </button>
        </div>
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 xl:gap-x-5">
          {items.map((item, index) => (
            <li key={item.id} className="min-w-0">
              <Link href={detailHref(item.id, item.type)} prefetch={false} className="group block" aria-label={item.titre}>
                <PendingPage href={detailHref(item.id, item.type)} />
                <TitlePoster
                  priority={index < 6}
                  title={item.titre}
                  poster={item.affiche}
                  year={yearOf(item)}
                  type={item.type}
                  score={item.score}
                  started={Boolean(progress[item.id])}
                  fresh={yearOf(item) >= currentYear - 1}
                  hd={Boolean(item.hd)}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav aria-label="Pagination du catalogue" className="mt-10 flex flex-wrap items-center justify-center gap-2">
          <span className="mr-2 text-sm font-semibold text-muted">
            Page {currentPage} sur {pages}
          </span>
          <button
            type="button"
            onClick={() => goToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            className="h-10 rounded-full border border-line bg-panel px-4 text-sm font-semibold text-ink transition hover:border-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            Précédent
          </button>
          {Array.from({ length: pages }, (_, index) => index + 1)
            .filter((number) => number === 1 || number === pages || Math.abs(number - currentPage) <= 2)
            .map((number, index, list) => {
              const previous = list[index - 1];
              return (
                <span key={number} className="flex items-center gap-2">
                  {previous && number - previous > 1 && <span className="px-1 text-sm text-muted">…</span>}
                  <button
                    type="button"
                    onClick={() => goToPage(number)}
                    aria-current={number === currentPage ? "page" : undefined}
                    aria-label={`Page ${number}`}
                    className="grid size-10 place-items-center rounded-full text-sm font-bold transition aria-[current=page]:bg-brand aria-[current=page]:text-white hover:bg-panel"
                  >
                    {number}
                  </button>
                </span>
              );
            })}
          <button
            type="button"
            onClick={() => goToPage(currentPage + 1)}
            disabled={currentPage >= pages}
            className="h-10 rounded-full border border-line bg-panel px-4 text-sm font-semibold text-ink transition hover:border-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            Suivant
          </button>
        </nav>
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
      <line x1="2" y1="14" x2="6" y2="14" />
      <line x1="10" y1="8" x2="14" y2="8" />
      <line x1="18" y1="16" x2="22" y2="16" />
    </svg>
  );
}
