/**
 * Le catalogue, en une page : genres, tri et fiches.
 *
 * La page serveur ne fournit que la liste complète du plan Miaw (une seule
 * lecture Mongo, mémorisée) ; le tri, le filtre par genre et la pagination se
 * font ici, dans le navigateur. Changer de genre ou de tri est donc immédiat,
 * au lieu de repasser par le serveur.
 */

"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { AnimeCard } from "@/components/anime-card";
import { CheckIcon, ChevronDownIcon, CloseIcon, SearchIcon } from "@/components/icons";
import type { AnimeSummary } from "@/lib/anime-types";
import { cn } from "@/lib/utils";

type Genre = { name: string; count: number };

const PAGE_SIZE = 24;

const SORTS = [
  { value: "note", label: "Les mieux notés" },
  { value: "recent", label: "Les plus récents" },
  { value: "az", label: "De A à Z" },
] as const;

export function CatalogueBrowser({
  items,
  genres,
  initialQuery,
  initialGenre,
  initialSort,
  initialPage,
}: {
  items: AnimeSummary[];
  genres: Genre[];
  initialQuery: string;
  initialGenre: string;
  initialSort: string;
  initialPage: number;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [genre, setGenre] = useState(initialGenre);
  const [sort, setSort] = useState(initialSort);
  const [page, setPage] = useState(initialPage);
  const [sortOpen, setSortOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  // Fermeture du menu de tri au clic dehors ou sur Échap.
  useEffect(() => {
    if (!sortOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!sortMenuRef.current?.contains(event.target as Node)) setSortOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSortOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [sortOpen]);

  // L'adresse garde les filtres, sans recharger la page.
  useEffect(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (genre) params.set("genre", genre);
    if (sort !== "note") params.set("sort", sort);
    if (page > 1) params.set("page", String(page));
    const target = `/catalogue${params.toString() ? `?${params.toString()}` : ""}`;
    if (`${window.location.pathname}${window.location.search}` !== target) {
      window.history.replaceState(null, "", target);
    }
  }, [query, genre, sort, page]);

  const filtered = useMemo(() => {
    const words = query
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    let list = items;
    if (genre) list = list.filter((item) => item.genres.includes(genre));
    if (words.length > 0) {
      list = list.filter((item) => {
        const haystack = `${item.titre} ${item.autresNoms.join(" ")}`
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase();
        return words.every((word) => haystack.includes(word));
      });
    }
    const sorted = [...list];
    if (sort === "az") sorted.sort((a, b) => a.titre.localeCompare(b.titre, "fr"));
    else if (sort === "recent") {
      sorted.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    } else sorted.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
    return sorted;
  }, [items, genre, query, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const slice = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const hasFilters = Boolean(query || genre || sort !== "note");

  const reset = () => {
    setQuery("");
    setGenre("");
    setSort("note");
    setPage(1);
  };

  return (
    <>
      {/* Barre de recherche et tri */}
      <div className="mt-6 rounded-[var(--radius-card)] border border-line bg-panel/60 p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-xl lg:flex-1">
            <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              inputMode="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="Rechercher un animé, un film…"
              aria-label="Rechercher dans le catalogue"
              className="h-12 w-full rounded-2xl border border-line bg-bg-soft pl-11 pr-11 text-sm text-ink placeholder:text-muted/70 transition focus:border-brand/70 focus:bg-panel focus:outline-none focus:ring-4 focus:ring-brand/25"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setPage(1);
                }}
                aria-label="Effacer la recherche"
                className="absolute right-3 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-muted transition hover:bg-white/10 hover:text-white"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[11px] uppercase tracking-[0.1em] text-muted">
              <span className="font-semibold text-brand-2">{filtered.length}</span> sur {items.length}
            </span>
            <div ref={sortMenuRef} className="relative z-20">
              <button
                type="button"
                aria-label="Trier les résultats"
                aria-haspopup="listbox"
                aria-expanded={sortOpen}
                onClick={() => setSortOpen((open) => !open)}
                className="flex h-11 min-w-[196px] items-center justify-between gap-4 rounded-xl border border-line bg-panel-2 px-4 text-left text-[13px] font-semibold text-ink transition hover:border-brand/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-2"
              >
                <span>{SORTS.find((entry) => entry.value === sort)?.label ?? SORTS[0].label}</span>
                <ChevronDownIcon
                  className={cn("h-4 w-4 shrink-0 text-muted transition-transform", sortOpen && "rotate-180")}
                />
              </button>
              {sortOpen && (
                <div
                  role="listbox"
                  aria-label="Options de tri"
                  className="absolute inset-x-0 top-full mt-2 rounded-xl border border-line bg-panel-2 p-1.5 shadow-[0_18px_45px_-15px_rgba(0,0,0,.9)]"
                >
                  {SORTS.map((option) => {
                    const selected = sort === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setSort(option.value);
                          setPage(1);
                          setSortOpen(false);
                        }}
                        className={cn(
                          "flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-sm font-medium transition",
                          selected ? "bg-brand text-white" : "text-white/80 hover:bg-white/[0.07] hover:text-white",
                        )}
                      >
                        {option.label}
                        {selected && <CheckIcon className="h-4 w-4" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="no-scrollbar mt-6 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap">
          <Pill
            active={!genre}
            onClick={() => {
              setGenre("");
              setPage(1);
            }}
          >
            Tous les genres
          </Pill>
          {genres.map((item) => (
            <Pill
              key={item.name}
              active={genre === item.name}
              onClick={() => {
                setGenre(item.name);
                setPage(1);
              }}
            >
              {item.name}
            </Pill>
          ))}
        </div>

        {hasFilters && (
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[11px] text-muted transition hover:border-brand/60 hover:text-brand-2"
            >
              <CloseIcon className="h-3 w-3" />
              Réinitialiser les filtres
            </button>
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="mt-8 flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-dashed border-line bg-panel/40 px-6 py-16 text-center">
          <div className="grid h-14 w-14 place-items-center rounded-2xl border border-brand/25 bg-brand/15 text-brand-2">
            <SearchIcon className="h-6 w-6" />
          </div>
          <h2 className="mt-5 text-lg font-bold">Aucun résultat</h2>
          <p className="mt-1.5 max-w-sm text-sm text-muted">
            Aucune fiche ne correspond à cette recherche. Essayez un autre titre ou retirez les
            filtres.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-6 inline-flex h-10 items-center rounded-full bg-brand px-5 text-sm font-bold text-white shadow-[0_8px_28px_-12px_rgba(65,0,154,0.8)] transition hover:brightness-110"
          >
            Réinitialiser
          </button>
        </div>
      ) : (
        <>
          <div className="mb-5 mt-10 flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink sm:text-xl">
              {genre ? genre : "Tout le catalogue"}
            </h2>
            <p className="rounded-full border border-line px-3.5 py-1.5 text-[11px] font-medium text-muted">
              <span className="font-semibold text-brand-2">{filtered.length.toLocaleString("fr-FR")}</span>{" "}
              résultat{filtered.length > 1 ? "s" : ""}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {slice.map((anime) => (
              <AnimeCard
                key={anime.id}
                anime={anime}
                fluid
                showYear
                showScore={sort === "note"}
              />
            ))}
          </div>

          {pages > 1 && (
            <nav
              aria-label="Pagination du catalogue"
              className="mt-12 flex flex-wrap items-center justify-center gap-1.5 rounded-[var(--radius-card)] border border-line bg-panel/50 p-3"
            >
              <button
                type="button"
                onClick={() => setPage(Math.max(1, current - 1))}
                disabled={current === 1}
                className={cn(
                  "inline-flex h-9 items-center rounded-lg border border-line px-3 text-xs font-medium transition",
                  current === 1
                    ? "pointer-events-none opacity-40"
                    : "text-white/80 hover:border-white/25 hover:text-white",
                )}
              >
                Précédent
              </button>
              {pageNumbers(current, pages).map((number) => (
                <button
                  key={number}
                  type="button"
                  onClick={() => setPage(number)}
                  aria-current={number === current ? "page" : undefined}
                  className={cn(
                    "inline-flex h-9 w-9 items-center justify-center rounded-lg border text-xs font-semibold transition",
                    number === current
                      ? "border-brand bg-brand text-white shadow-[0_10px_30px_-14px_rgba(65,0,154,0.95)]"
                      : "border-line text-muted hover:border-brand/50 hover:text-brand-2",
                  )}
                >
                  {number}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPage(Math.min(pages, current + 1))}
                disabled={current === pages}
                className={cn(
                  "inline-flex h-9 items-center rounded-lg border border-line px-3 text-xs font-medium transition",
                  current === pages
                    ? "pointer-events-none opacity-40"
                    : "text-white/80 hover:border-white/25 hover:text-white",
                )}
              >
                Suivant
              </button>
            </nav>
          )}
        </>
      )}

      <p className="mt-10 text-center text-xs text-muted">
        Une fiche manque ?{" "}
        <Link href="/" className="text-brand-2 underline underline-offset-4 hover:text-white">
          Retour à l'accueil
        </Link>
      </p>
    </>
  );
}

function pageNumbers(current: number, pages: number): number[] {
  const start = Math.max(1, current - 2);
  const end = Math.min(pages, current + 2);
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

function Pill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-medium transition",
        active
          ? "border-brand bg-brand text-white shadow-[0_8px_24px_-14px_rgba(65,0,154,0.9)]"
          : "border-white/[0.09] bg-white/[0.025] text-slate-400 hover:border-brand/40 hover:bg-brand/10 hover:text-white",
      )}
    >
      {children}
    </button>
  );
}
