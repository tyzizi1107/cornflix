"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";

import { SearchSelect } from "@/components/search-select";
import { HomeCardDisplayScope } from "@/components/home-card-display";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, GridIcon, SearchIcon, StarIcon, TrashIcon } from "@/components/icons";
import { PosterHover } from "@/components/poster-hover";
import { PosterImage } from "@/components/poster-image";
import { ScrollRow } from "@/components/scroll-row";
import { StarRating } from "@/components/star-rating";
import { detailHref, typeLabel } from "@/lib/anime-types";
import { getClientCached } from "@/lib/client-cache";
import { CARD_DEFAULTS, type CardFormat, type HomeCardDisplay } from "@/lib/card-display";
import { PendingPage } from "./pending-page";
import { useLibrary } from "@/lib/library";
import { useMangaProgress } from "@/lib/manga-library";
import { cn } from "@/lib/utils";
import type { CatalogueQueryItem } from "@/lib/catalogue-query";

type Kind = "tout" | "film" | "serie" | "anime" | "manga";
const CATALOGUE_FORMAT_KEY = "cornflix.catalogue.format";

function AnimatedCount({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const current = useRef(value);

  useEffect(() => {
    const from = current.current;
    if (from === value) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      current.current = value;
      setDisplay(value);
      return;
    }
    const startedAt = performance.now();
    const duration = 480;
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = Math.round(from + (value - from) * eased);
      current.current = next;
      setDisplay(next);
      if (progress < 1) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [value]);

  return (
    <>
      <span aria-hidden="true" className="tabular-nums">{display.toLocaleString("fr-FR")}</span>
      <span className="sr-only">{value.toLocaleString("fr-FR")}</span>
    </>
  );
}

function catalogueViewKey(filters: { q: string; kind: string; genre: string; year: string; rating: string; sort: string; lang?: string; page: number }) {
  return JSON.stringify([
    filters.q.trim(),
    filters.kind,
    filters.genre,
    filters.year,
    filters.rating,
    filters.sort,
    filters.lang ?? "",
    filters.page,
  ]);
}
const catalogueWarmCache = new Map<string, number>();
const CATALOGUE_WARM_TTL = 25_000;

/** Demande le résultat en arrière-plan pour que le clic soit instantané. */
function warmCatalogueHref(href: string) {
  if (typeof window === "undefined") return;
  const now = Date.now();
  const last = catalogueWarmCache.get(href);
  if (last && now - last < CATALOGUE_WARM_TTL) return;
  catalogueWarmCache.set(href, now);
  const url = href.startsWith("/catalogue") ? `/api/catalogue${href.slice("/catalogue".length)}` : href;
  void fetch(url, { cache: "no-store" })
    .then((response) => { if (!response.ok) catalogueWarmCache.delete(href); })
    .catch(() => { catalogueWarmCache.delete(href); });
}

const KINDS: Array<{ value: Kind; label: string }> = [
  { value: "tout", label: "Tout" },
  { value: "film", label: "Films" },
  { value: "serie", label: "Séries" },
  { value: "anime", label: "Animes" },
  { value: "manga", label: "Mangas" },
];

const SORTS = [
  { value: "az", label: "De A à Z" },
  { value: "populaire", label: "Popularité" },
  { value: "note", label: "Les mieux notés" },
  { value: "recent", label: "Dernières mises à jour" },
  { value: "za", label: "De Z à A" },
] as const;

export type CatalogueBrowserItem = CatalogueQueryItem;

export type CatalogueBrowserFilters = {
  q: string;
  kind: Kind;
  genre: string;
  year: string;
  rating: string;
  sort: string;
  lang: string;
};

function yearOf(item: Pick<CatalogueBrowserItem, "date">): number | null {
  const match = /^(\d{4})/.exec(item.date ?? "");
  return match ? Number(match[1]) : null;
}

function backdropSource(item: CatalogueBrowserItem): string | null {
  const src = item.affiche || item.manga?.fallbackPoster || null;
  if (!src) return null;
  return src.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/original\//, "https://image.tmdb.org/t/p/w500/");
}

/** Même carte, mêmes dimensions et mêmes transitions que l'accueil. */
function CatalogueCard({
  item,
  display,
  landscape,
  showScore,
  mangaCover,
}: {
  item: CatalogueBrowserItem;
  display: HomeCardDisplay;
  landscape: boolean;
  showScore: boolean;
  mangaCover?: string | null;
}) {
  const { progress } = useLibrary();
  const { progress: mangaProgress } = useMangaProgress();
  const year = yearOf(item);
  const currentYear = new Date().getFullYear();
  const href = item.manga ? `/mangas/${item.manga.slug}` : detailHref(item.id, item.type);
  const videoEntry = progress[item.id];
  const mangaEntry = item.manga ? mangaProgress[item.manga.slug] : undefined;
  const started = Boolean(item.manga ? mangaEntry : videoEntry);
  let watchedPercent: number | null = null;
  if (mangaEntry) {
    if (typeof mangaEntry.page === "number" && mangaEntry.page >= 1) {
      const total = mangaEntry.pageCount && mangaEntry.pageCount > 0 ? mangaEntry.pageCount : 0;
      watchedPercent = total ? Math.min(100, Math.max(2, (mangaEntry.page / total) * 100)) : 2;
    }
  } else if (videoEntry && typeof videoEntry.position === "number" && videoEntry.position >= 5) {
    watchedPercent = videoEntry.duration && videoEntry.duration > 0
      ? Math.min(100, Math.max(2, (videoEntry.position / videoEntry.duration) * 100))
      : 2;
  }
  const fresh = item.manga ? item.manga.addedAt >= Date.now() - 7 * 86400000 : year !== null && year >= currentYear - 1;
  const fallback = mangaCover || item.affiche || item.manga?.fallbackPoster || null;
  const poster = item.manga ? fallback || item.banniere : landscape ? item.banniere || fallback : fallback;

  return (
    <Link href={href} prefetch={false} className="group/card block" aria-label={item.titre}>
      <PendingPage href={href} />
      <div
        data-default-format={landscape ? "landscape" : undefined}
        className="relative cf-hover-poster cf-home-card-media overflow-hidden rounded-xl border border-line bg-panel transition duration-300 group-hover/card:border-brand/45 sm:rounded-2xl"
      >
        <PosterImage
          src={poster}
          fallbackSrc={landscape ? fallback : null}
          landscape={landscape}
          alt={item.titre}
          sizes={`(max-width: 640px) ${landscape ? "90vw" : "46vw"}, ${display.width}px`}
          className="transition-transform duration-700 ease-out group-hover/card:scale-[1.06]"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent" />
        <PosterHover />

        <div className="absolute right-2.5 top-2.5 flex flex-col items-end gap-1">
          {item.hd && (
            <span className="rounded-md bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand shadow-sm">
              HD
            </span>
          )}
          {fresh && !started && (
            <span className="rounded-[3px] border border-white/15 cf-tag px-3 py-1 text-[9px] font-semibold uppercase text-white">
              Nouveauté
            </span>
          )}
          {showScore && Number(item.score) > 0 && (
            <span className="inline-flex items-center rounded-full border border-white/20 bg-white/90 px-2 py-1 shadow-sm backdrop-blur-sm">
              <StarRating score={item.score} size="text-[11px]" emptyClassName="text-black/20" />
            </span>
          )}
          {started && (
            <span className="rounded-[3px] border border-white/15 bg-white px-3 py-1 text-[9px] font-semibold uppercase text-brand shadow-sm">
              Reprendre
            </span>
          )}
        </div>

        {watchedPercent !== null && (
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
            <div className="h-full rounded-r-full bg-brand" style={{ width: `${watchedPercent}%` }} />
          </div>
        )}
      </div>

      <div className="mt-3 px-0.5">
        <h3 className="truncate font-display text-base font-semibold text-ink transition-colors group-hover/card:text-brand-2">
          {item.titre}
        </h3>
        <p className="mt-1 truncate text-[13px] font-medium text-muted">
          {item.manga?.label ?? typeLabel(item.type)}{year ? ` • ${year}` : ""}
        </p>
      </div>
    </Link>
  );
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
  mangaLanguages: Array<{ code: string; label: string }>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [selectedKind, setSelectedKind] = useOptimistic(filters.kind);
  const [queryInput, setQueryInput] = useState(filters.q);
  const [format, setFormat] = useState<CardFormat>("portrait");

  useEffect(() => {
    setQueryInput(filters.q);
  }, [filters.q]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(CATALOGUE_FORMAT_KEY);
      if (stored === "portrait" || stored === "landscape") setFormat(stored);
    } catch {
      /* mode privé */
    }
  }, []);

  const changeFormat = (next: CardFormat) => {
    setFormat(next);
    try {
      window.localStorage.setItem(CATALOGUE_FORMAT_KEY, next);
    } catch {
      /* mode privé */
    }
  };
  const display = CARD_DEFAULTS[format];
  const landscape = format === "landscape";

  const currentViewKey = catalogueViewKey({ ...filters, page });
  const [pendingView, setPendingView] = useState<string | null>(null);
  const loadingResults = pending || (pendingView !== null && pendingView !== currentViewKey);
  useEffect(() => {
    if (!loadingResults) return;
    const timer = window.setTimeout(() => setPendingView(null), 8000);
    return () => window.clearTimeout(timer);
  }, [loadingResults, pendingView]);

  const [suggestions, setSuggestions] = useState<CatalogueQueryItem[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(true);
  const [suggestionsBasis, setSuggestionsBasis] = useState<string | null>(null);
  const loadSuggestions = useCallback(async () => {
    setSuggestionsLoading(true);
    try {
      const response = await fetch("/api/catalogue/suggestions", { cache: "no-store" });
      if (!response.ok) throw new Error("Suggestions indisponibles");
      const data = await response.json() as { items?: CatalogueQueryItem[]; basedOn?: string | null };
      setSuggestions(Array.isArray(data.items) ? data.items : []);
      setSuggestionsBasis(typeof data.basedOn === "string" && data.basedOn ? data.basedOn : null);
    } catch {
      setSuggestions([]);
      setSuggestionsBasis(null);
    } finally {
      setSuggestionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSuggestions();
  }, [loadSuggestions]);

  const [mangaCovers, setMangaCovers] = useState<Record<string, string>>({});
  const mangaCoverSlugsKey = [...new Set(
    [...items, ...suggestions].flatMap((item) => item.manga ? [item.manga.slug] : []),
  )].join(",");
  useEffect(() => {
    if (!mangaCoverSlugsKey) return;
    let active = true;
    const slugs = mangaCoverSlugsKey.split(",");
    void (async () => {
      for (let index = 0; active && index < slugs.length; index += 8) {
        const batch = slugs.slice(index, index + 8).join(",");
        const result = await getClientCached(`manga-catalogue-art-v1:${batch}`, 120_000, async () => {
          const response = await fetch(`/api/mangas/progress-details?slugs=${encodeURIComponent(batch)}&cover=first-v5`);
          if (!response.ok) throw new Error("Couvertures indisponibles");
          return await response.json() as { items?: Array<{ slug: string; firstChapterImage?: string | null }> };
        }).catch(() => null);
        if (!active || !result?.items) continue;
        const found = Object.fromEntries(
          result.items.flatMap((entry) =>
            entry.slug && entry.firstChapterImage ? [[entry.slug, entry.firstChapterImage] as const] : [],
          ),
        );
        if (Object.keys(found).length) setMangaCovers((previous) => ({ ...previous, ...found }));
      }
    })();
    return () => { active = false; };
  }, [mangaCoverSlugsKey]);

  const resultsRef = useRef<HTMLDivElement>(null);
  const lastScrolledQuery = useRef<string | null>(null);
  useEffect(() => {
    const search = filters.q.trim();
    if (!search || suggestionsLoading || lastScrolledQuery.current === search) return;
    lastScrolledQuery.current = search;
    const timer = window.setTimeout(() => {
      resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [filters.q, suggestionsLoading]);

  function nextFiltersFor(patch: Partial<CatalogueBrowserFilters & { page: number }>) {
    return { ...filters, kind: selectedKind, page, ...patch };
  }

  function hrefFor(patch: Partial<CatalogueBrowserFilters & { page: number }>) {
    const next = nextFiltersFor(patch);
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
    const targetHref = hrefFor(patch);
    if (targetHref === hrefFor({})) return;
    setPendingView(catalogueViewKey(nextFiltersFor(patch)));
    startTransition(() => {
      if (patch.kind) setSelectedKind(patch.kind);
      router.push(targetHref, { scroll });
    });
  }

  function warmFilter(key: "genre" | "year" | "rating", value: string) {
    warmCatalogueHref(hrefFor(
      key === "genre" ? { genre: value, page: 1 }
        : key === "year" ? { year: value, page: 1 }
          : { rating: value, page: 1 },
    ));
  }

  // Préchauffe les autres familles du catalogue après l'affichage de la page.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const option of KINDS) {
        if (option.value === filters.kind) continue;
        warmCatalogueHref(hrefFor({ kind: option.value, lang: "", page: 1 }));
      }
    }, 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    filters.lang,
    page,
  ]);

  const clearQuery = () => {
    setQueryInput("");
    navigate({ q: "", page: 1 });
  };

  const reset = () => {
    setQueryInput("");
    navigate({ q: "", kind: "tout", lang: "", genre: "", year: "", rating: "", sort: "populaire", page: 1 });
  };

  type FilterOption = { value: string; label: ReactNode; text?: string };
  const advanced: Array<{
    key: "genre" | "year" | "rating";
    short: string;
    icon: ReactNode;
    label: string;
    value: string;
    change: (value: string) => void;
    options: FilterOption[];
  }> = [
    {
      key: "genre",
      short: "Genre",
      icon: <GridIcon className="size-4" />,
      label: "Tous les genres",
      value: filters.genre,
      change: (value) => navigate({ genre: value, page: 1 }),
      options: genres.map((value) => ({ value, label: value })),
    },
    {
      key: "year",
      short: "Année",
      icon: <CalendarIcon className="size-4" />,
      label: "Toutes les années",
      value: filters.year,
      change: (value) => navigate({ year: value, page: 1 }),
      options: years.map((value) => ({ value, label: value })),
    },
    {
      key: "rating",
      short: "Note",
      icon: <StarIcon className="size-4" />,
      label: "Toutes les notes",
      value: filters.rating,
      change: (value) => navigate({ rating: value, page: 1 }),
      options: ratings.map((value) => ({
        value,
        label: <StarRating score={Number(value)} size="text-base" className="cf-rating-menu" />,
        text: `${value}/10 et plus`,
      })),
    },
  ];
  const active = advanced.filter((f) => f.value);
  const hasActiveFilters = active.length > 0 || Boolean(filters.q.trim());
  const currentPage = Math.min(page, pages);
  const goToPage = (requested: number) => {
    const target = Math.max(1, Math.min(pages, requested));
    if (target === currentPage) return;
    navigate({ page: target }, true);
  };
  const warmPage = (target: number) => {
    if (target < 1 || target > pages || target === currentPage) return;
    warmCatalogueHref(hrefFor({ page: target }));
  };

  const collage = Array.from({ length: 24 }, (_, index) => {
    const item = items[index % Math.max(1, items.length)];
    return item ? backdropSource(item) : null;
  }).filter((src): src is string => Boolean(src));

  const headingBottom = filters.q || active.length
    ? "selon tes filtres"
    : selectedKind === "manga"
      ? "à lire dès maintenant"
      : "à regarder dès maintenant";

  return (
    <div className="relative isolate min-h-screen bg-bg pb-24" aria-busy={pending}>
      <section className="relative isolate overflow-hidden border-b border-white/[0.06] bg-bg">
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-bg">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(165,17,32,0.28),transparent_58%)]" />
          {collage.length > 0 && (
            <div className="absolute left-1/2 top-0 flex w-max -translate-x-1/2 items-start gap-3 opacity-50 saturate-[0.85] sm:gap-4 lg:gap-5">
              {collage.slice(0, 10).map((src, index) => {
                const tilts = [-11, 7, -4, 10, -8, 5, -12, 9, -3, 8];
                const offsets = [-24, 18, -38, 10, -18, 28, -30, 14, 32, -12];
                return (
                  <div
                    key={`${src}-${index}`}
                    className="relative -mx-2 h-[310px] w-[190px] shrink-0 overflow-hidden rounded-lg border border-white/10 bg-panel shadow-[0_24px_60px_rgba(0,0,0,0.55)] sm:h-[380px] sm:w-[235px] lg:h-[420px] lg:w-[265px]"
                    style={{ transform: `translateY(${offsets[index]}px) rotate(${tilts[index]}deg)` }}
                  >
                    <img
                      src={src}
                      alt=""
                      className="size-full object-cover"
                      loading={index < 5 ? "eager" : "lazy"}
                    />
                    <span className="absolute inset-0 bg-black/25" />
                  </div>
                );
              })}
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-r from-bg via-bg/60 to-bg/25" />
          <div className="absolute inset-0 bg-gradient-to-t from-bg via-bg/45 to-black/55" />
          <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-bg to-transparent" />
        </div>

        <div className="mx-auto max-w-[1480px] px-4 pb-7 pt-24 sm:px-6 sm:pt-28 lg:px-10 lg:pb-9 lg:pt-32">
          <h1
            aria-live="polite"
            className="max-w-4xl text-balance font-display text-[clamp(2.65rem,5.6vw,4.7rem)] font-extrabold leading-[0.95] tracking-[-0.035em] drop-shadow-[0_8px_28px_rgba(0,0,0,0.65)]"
          >
            <span className="block text-white">
              <AnimatedCount value={total} /> titre{total > 1 ? "s" : ""}
            </span>
            <span className="block text-[#A51120]">{headingBottom}</span>
          </h1>

          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
            <div role="group" aria-label="Type de contenu" className="no-scrollbar flex h-10 w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-full border border-white/10 bg-black/45 p-1 backdrop-blur-md sm:w-auto">
              {KINDS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => navigate({ kind: option.value, lang: "", page: 1 })}
                  onPointerEnter={() => warmCatalogueHref(hrefFor({ kind: option.value, lang: "", page: 1 }))}
                  onFocus={() => warmCatalogueHref(hrefFor({ kind: option.value, lang: "", page: 1 }))}
                  aria-pressed={selectedKind === option.value}
                  className={cn(
                    "h-8 min-w-0 flex-1 rounded-full px-3 text-xs font-semibold transition duration-300 ease-out sm:flex-none sm:px-4",
                    selectedKind === option.value
                      ? "bg-brand text-white shadow-[0_4px_16px_rgba(165,17,32,0.4)]"
                      : "text-white/70 hover:bg-white/10 hover:text-white",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="grid w-full grid-cols-3 gap-2 sm:contents">
              {advanced.map((f) => (
                <div key={f.key} className="min-w-0 sm:w-[130px] sm:shrink-0">
                  <SearchSelect
                    pill
                    label={f.short}
                    icon={f.icon}
                    value={f.value}
                    onChange={f.change}
                    onOptionPrefetch={(value) => warmFilter(f.key, value)}
                    options={[
                      { value: "", label: f.label },
                      ...Array.from(new Set([f.value, ...f.options.map((option) => option.value)].filter(Boolean))).map((value) =>
                        f.options.find((option) => option.value === value) ?? { value, label: value },
                      ),
                    ]}
                  />
                </div>
              ))}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                navigate({ q: queryInput, page: 1 });
              }}
              className="flex h-10 w-full shrink-0 items-center gap-2 rounded-full border border-white/10 bg-black/45 px-4 backdrop-blur-md transition duration-300 ease-out focus-within:border-brand/60 sm:w-[200px]"
            >
              <SearchIcon className="size-4 shrink-0 text-white/55" />
              <input
                type="search"
                aria-label="Rechercher dans le catalogue"
                placeholder="Rechercher un titre…"
                maxLength={120}
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                className="h-full min-w-0 flex-1 bg-transparent text-xs font-medium text-white outline-none placeholder:text-white/40 [&::-webkit-search-cancel-button]:hidden"
              />
              {queryInput && (
                <button
                  type="button"
                  aria-label="Effacer la recherche"
                  onClick={clearQuery}
                  className="grid size-5 shrink-0 place-items-center rounded-full bg-white/10 text-white/70 transition duration-300 ease-out hover:bg-white hover:text-black"
                >
                  <TrashIcon className="size-3.5" />
                </button>
              )}
            </form>
            <div className="flex w-full shrink-0 items-center gap-2 sm:ml-auto sm:w-auto">
              <div className="min-w-0 flex-1 sm:w-[190px] sm:flex-none">
              <SearchSelect
                pill
                prefix="Trier :"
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
                onOptionPrefetch={(value) => warmCatalogueHref(hrefFor({ sort: value, page: 1 }))}
                options={SORTS.map((o) => ({
                  value: o.value,
                  label:
                    filters.kind === "manga" && o.value === "populaire"
                      ? "Derniers ajouts"
                      : filters.q.trim() && o.value === "populaire"
                        ? "Pertinence"
                        : o.label,
                }))}
              />
              </div>
              <div role="group" aria-label="Format d’affichage" className="flex h-10 shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-black/45 p-1 backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => changeFormat("portrait")}
                  aria-pressed={!landscape}
                  title="Affiche verticale · 250 × 375 px, comme sur l’accueil"
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-[11px] font-semibold transition duration-300 ease-out sm:px-3 sm:text-xs",
                    !landscape
                      ? "bg-brand text-white shadow-[0_4px_16px_rgba(165,17,32,0.4)]"
                      : "text-white/70 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <span aria-hidden="true" className="block h-4 w-[11px] rounded-[2px] border border-current" />
                  Affiche
                </button>
                <button
                  type="button"
                  onClick={() => changeFormat("landscape")}
                  aria-pressed={landscape}
                  title="Poster horizontal · 440 × 248 px, comme sur l’accueil"
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-[11px] font-semibold transition duration-300 ease-out sm:px-3 sm:text-xs",
                    landscape
                      ? "bg-brand text-white shadow-[0_4px_16px_rgba(165,17,32,0.4)]"
                      : "text-white/70 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <span aria-hidden="true" className="block h-[11px] w-4 rounded-[2px] border border-current" />
                  Poster
                </button>
              </div>
            </div>
          </div>
          {hasActiveFilters && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {filters.q.trim() && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white/75">
                  « {filters.q.trim()} »
                </span>
              )}
              {active.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => f.change("")}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black transition duration-300 ease-out hover:bg-white/85"
                >
                  {f.key === "rating" ? (
                    <StarRating score={Number(f.value)} size="text-base" emptyClassName="text-black/20" />
                  ) : (
                    f.options.find((option) => option.value === f.value)?.label ?? f.value
                  )}
                  <CloseIcon className="size-3.5" />
                </button>
              ))}
              <button
                type="button"
                onClick={reset}
                aria-label="Tout effacer"
                title="Tout effacer"
                className="grid size-8 place-items-center rounded-full text-brand-2 transition duration-300 ease-out hover:bg-white/10"
              >
                <TrashIcon className="size-4" />
              </button>
            </div>
          )}
        </div>
      </section>

      <div className="mx-auto max-w-[1480px] px-4 sm:px-6 lg:px-10">
        {!suggestionsLoading && suggestions.length > 0 && (
          <section aria-label="Titres suggérés" className="pt-6">
            <div className="mb-4">
              <h2 className="font-display text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                {suggestionsBasis ? (
                  <>Parce que vous avez regardé <span className="text-brand-2">{suggestionsBasis}</span></>
                ) : (
                  "À découvrir"
                )}
              </h2>
            </div>

            <HomeCardDisplayScope display={CARD_DEFAULTS.landscape}>
              <ScrollRow label={suggestionsBasis ? `Parce que vous avez regardé ${suggestionsBasis}` : "À découvrir"} mobileGutter>
                {suggestions.map((item) => (
                  <div
                    key={item.id}
                    className="cf-card-rail"
                    data-default-format="landscape"
                  >
                    <CatalogueCard
                      item={item}
                      display={CARD_DEFAULTS.landscape}
                      landscape
                      showScore={false}
                      mangaCover={item.manga ? mangaCovers[item.manga.slug] : undefined}
                    />
                  </div>
                ))}
              </ScrollRow>
            </HomeCardDisplayScope>
          </section>
        )}

        <div ref={resultsRef} className="scroll-mt-24">
        {loadingResults ? (
          <HomeCardDisplayScope display={display}>
            <div
              aria-hidden="true"
              className={cn(
                "cf-catalogue-home-grid mt-5 animate-fade-in motion-reduce:animate-none",
                landscape && "cf-catalogue-landscape-grid",
              )}
            >
              {Array.from({ length: landscape ? 6 : 10 }, (_, index) => (
                <div key={index} className="min-w-0 animate-pulse">
                  <div className={cn(
                    "rounded-xl border border-line bg-panel/80 sm:rounded-2xl",
                    landscape ? "aspect-[440/248]" : "aspect-[2/3]",
                  )} />
                  <div className="mt-3 h-4 w-3/4 rounded-full bg-white/10" />
                  <div className="mt-2 h-3 w-2/5 rounded-full bg-white/[0.06]" />
                </div>
              ))}
            </div>
          </HomeCardDisplayScope>
        ) : !items.length ? (
          <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] px-6 py-16 text-center animate-fade-in motion-reduce:animate-none">
            <p className="font-display text-xl font-bold text-white">Aucun titre ne correspond à ces critères.</p>
            <button
              type="button"
              onClick={reset}
              className="mt-4 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-black transition duration-300 ease-out hover:bg-white/90"
            >
              Réinitialiser les filtres
            </button>
          </div>
        ) : (
          <HomeCardDisplayScope display={display}>
            <ul
              key={`${currentViewKey}:${format}`}
              className={cn(
                "cf-catalogue-home-grid mt-5 animate-fade-in motion-reduce:animate-none",
                landscape && "cf-catalogue-landscape-grid",
              )}
            >
              {items.map((item) => (
                <li key={item.id} className="min-w-0">
                  <CatalogueCard
                    item={item}
                    display={display}
                    landscape={landscape}
                    showScore={filters.sort === "note"}
                    mangaCover={item.manga ? mangaCovers[item.manga.slug] : undefined}
                  />
                </li>
              ))}
            </ul>
          </HomeCardDisplayScope>
        )}

        {pages > 1 && (
          <nav aria-label="Pagination du catalogue" className="mt-10 flex flex-wrap items-center justify-center gap-2">
            <span className="mr-2 text-sm font-semibold text-muted">
              Page {currentPage} sur {pages}
            </span>
            <button
              type="button"
              onClick={() => goToPage(currentPage - 1)}
              onPointerEnter={() => warmPage(currentPage - 1)}
              onFocus={() => warmPage(currentPage - 1)}
              disabled={currentPage <= 1}
              aria-label="Page précédente"
              title="Page précédente"
              className="grid size-10 place-items-center rounded-full border border-white bg-white text-brand shadow-[0_4px_16px_rgba(165,17,32,0.35)] transition duration-300 ease-out hover:border-brand hover:bg-brand hover:text-white focus-visible:border-brand focus-visible:bg-brand focus-visible:text-white disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-white disabled:hover:bg-white disabled:hover:text-brand"
            >
              <ChevronLeftIcon className="h-5 w-5" />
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
                      onPointerEnter={() => warmPage(number)}
                      onFocus={() => warmPage(number)}
                      aria-current={number === currentPage ? "page" : undefined}
                      aria-label={`Page ${number}`}
                      className="grid size-10 place-items-center rounded-full text-sm font-bold text-white/75 transition duration-300 ease-out hover:bg-white hover:text-black aria-[current=page]:bg-white aria-[current=page]:text-black"
                    >
                      {number}
                    </button>
                  </span>
                );
              })}
            <button
              type="button"
              onClick={() => goToPage(currentPage + 1)}
              onPointerEnter={() => warmPage(currentPage + 1)}
              onFocus={() => warmPage(currentPage + 1)}
              disabled={currentPage >= pages}
              aria-label="Page suivante"
              title="Page suivante"
              className="grid size-10 place-items-center rounded-full border border-white bg-white text-brand shadow-[0_4px_16px_rgba(165,17,32,0.35)] transition duration-300 ease-out hover:border-brand hover:bg-brand hover:text-white focus-visible:border-brand focus-visible:bg-brand focus-visible:text-white disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-white disabled:hover:bg-white disabled:hover:text-brand"
            >
              <ChevronRightIcon className="h-5 w-5" />
            </button>
          </nav>
        )}
        </div>
      </div>
    </div>
  );
}
