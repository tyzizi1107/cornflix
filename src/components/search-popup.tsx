"use client";

import { PosterHover } from "./poster-hover";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { SearchSelect } from "@/components/search-select";
import { useAuth } from "@/components/auth/auth-provider";
import { distinctDiscovery } from "@/lib/search-recommendations";
import { ChevronRightIcon, CalendarIcon, GridIcon, CloseIcon, SearchIcon, TrashIcon } from "@/components/icons";
import { TitlePoster } from "@/components/title-poster";
import { PosterImage } from "@/components/poster-image";
import { detailHref, typeLabel } from "@/lib/anime-types";
import { useLibrary } from "@/lib/library";
import { getClientCached } from "@/lib/client-cache";
import { cn } from "@/lib/utils";

type Hit = {
  id: string;
  title: string;
  poster: string | null;
  type: "film" | "serie" | "anime" | "manga";
  year: number | null;
  score: number | null;
  genres: string[];
  synopsis: string;
  episodes?: number | null;
  hd?: boolean;
};

type Filter = "tout" | "film" | "serie" | "anime" | "manga";

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "tout", label: "Tout" },
  { value: "film", label: "Films" },
  { value: "serie", label: "Séries" },
  { value: "anime", label: "Animes" },
  { value: "manga", label: "Mangas" },
];

/** Recherches récentes, gardées dans le navigateur (jamais envoyées). */
const RECENT_KEY = "animevision.recherches";
const RECENT_MAX = 6;

function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list)
      ? [
          ...new Set(
            list
              .filter((item): item is string => typeof item === "string")
              .map((item) => item.trim())
              .filter(Boolean),
          ),
        ].slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

function writeRecent(list: string[]) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    /* navigation privée : la liste reste en mémoire */
  }
}

type Results = { hits: Hit[]; total: number; genres: string[]; years: string[] };
type Recommendations = { because: { title: string; hits: Hit[] } | null };
const cache = new Map<string, { at: number; data: Results }>();
const pendingSearch = new Map<string, Promise<Results | null>>();
const SEARCH_CACHE_TTL = 120_000;
const TRENDS_TTL = 5 * 60_000;

function searchKeyFor(query: string, kind: Filter, genre: string, year: string, sort: string) {
  const params = new URLSearchParams({ q: query.trim(), type: kind, sort });
  if (genre) params.set("genre", genre);
  if (year) params.set("year", year);
  return params.toString();
}

/** Charge une recherche, en partageant la requête si elle est déjà en cours. */
function loadSearchResults(key: string): Promise<Results | null> {
  const saved = cache.get(key);
  if (saved && Date.now() - saved.at < SEARCH_CACHE_TTL) return Promise.resolve(saved.data);
  const existing = pendingSearch.get(key);
  if (existing) return existing;
  const request = fetch("/api/recherche?limit=16&" + key)
    .then((res) => (res.ok ? res.json() as Promise<Results> : null))
    .then((data) => {
      if (data) {
        if (cache.size >= 24) cache.delete(cache.keys().next().value!);
        cache.set(key, { data, at: Date.now() });
      }
      return data;
    })
    .catch(() => null)
    .finally(() => {
      if (pendingSearch.get(key) === request) pendingSearch.delete(key);
    });
  pendingSearch.set(key, request);
  return request;
}

function warmSearchKey(key: string) {
  if (!key) return;
  void loadSearchResults(key);
}
let trendsCache: { at: number; hits: Hit[]; tracked: boolean } | null = null;
function thumbnail(src: string | null, size: number) {
  return (
    src?.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/(original|w\d+)\//, `https://image.tmdb.org/t/p/w${size}/`) ??
    null
  );
}

function hitHref(hit: Pick<Hit, "id" | "type">) {
  const slug = hit.id.startsWith("manga:") ? hit.id.slice("manga:".length) : "";
  if (hit.type === "manga" && slug) return `/mangas/${encodeURIComponent(slug)}`;
  return detailHref(hit.id, hit.type);
}

export function SearchPopup({ initialQuery, onClose }: { initialQuery: string; onClose: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { progress } = useLibrary();
  const { user, loading: authLoading } = useAuth();
  const [query, setQuery] = useState(initialQuery);
  const [kind, setKind] = useState<Filter>("tout");
  const [genre, setGenre] = useState("");
  const [year, setYear] = useState("");
  const [sort, setSort] = useState("populaire");
  const [recent, setRecent] = useState<string[]>([]);
  const [trends, setTrends] = useState<Hit[] | null>(null);
  const [tracked, setTracked] = useState(false);
  const [recommendations, setRecommendations] = useState<{ key: string; data: Recommendations } | null>(null);
  const [cursor, setCursor] = useState(-1);
  const [response, setResponse] = useState<{ key: string; data?: Results }>();
  const [mangaCovers, setMangaCovers] = useState<Record<string, string>>({});
  const [retry, setRetry] = useState(0);
  const previousValue = useRef(initialQuery.trim());
  const value = query.trim();
  const searching = value.length >= 2;

  useEffect(() => {
    const previous = document.title;
    document.title = searching ? `CornFlix · Recherche · « ${value} »` : "CornFlix · Recherche";
    return () => { document.title = previous; };
  }, [searching, value]);
  const key = searching ? searchKeyFor(value, kind, genre, year, sort) : "";
  const result = response?.key === key ? response.data : undefined;
  const watchedKey = user && !authLoading
    ? Object.entries(progress)
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
        .slice(0, 100)
        .map(([id]) => id).join(",")
    : "";
  const recommendationsKey = `${user?.id ?? "guest"}:${watchedKey}`;
  const discovery = recommendations?.key === recommendationsKey ? recommendations.data : null;
  const sections = distinctDiscovery(trends ?? [], discovery?.because?.hits ?? []);
  const hits = searching ? (result?.hits ?? []) : [...sections.popular, ...sections.personal];
  const visibleKey = searching ? key : hits.map(hit => hit.id).join(",");
  const filtered = Boolean(genre || year || kind !== "tout" || sort !== "populaire");

  useEffect(() => {
    const node = dialog.current!;
    const previous = document.body.style.overflow;
    node.showModal();
    setRecent(readRecent());
    document.body.style.overflow = "hidden";
    input.current?.focus();
    return () => {
      node.close();
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    if (trendsCache && Date.now() - trendsCache.at < TRENDS_TTL) {
      setTrends(trendsCache.hits);
      setTracked(trendsCache.tracked);
      return;
    }
    const abort = new AbortController();
    fetch("/api/recherche/tendances", { signal: abort.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (abort.signal.aborted) return;
        const hits: Hit[] = data?.hits?.slice(0, 10) ?? [];
        const tracked = Boolean(data?.tracked);
        if (data) trendsCache = { at: Date.now(), hits, tracked };
        setTrends(hits);
        setTracked(tracked);
      })
      .catch(() => {
        if (!abort.signal.aborted) setTrends([]);
      });
    return () => abort.abort();
  }, []);

  // Les recommandations liées au visionnage se chargent en parallèle des tendances,
  // uniquement si un historique existe.
  useEffect(() => {
    if (authLoading || !watchedKey) return;
    const abort = new AbortController();
    fetch("/api/recherche/recommandations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ watchedIds: watchedKey.split(",") }),
      signal: abort.signal,
      cache: "no-store",
    }).then(res => res.ok ? res.json() as Promise<Recommendations> : null)
      .then(data => {
        if (!abort.signal.aborted) setRecommendations({
          key: recommendationsKey, data: data ?? { because: null },
        });
      })
      .catch(() => {
        if (!abort.signal.aborted) setRecommendations({ key: recommendationsKey, data: { because: null } });
      });
    return () => abort.abort();
  }, [authLoading, watchedKey, recommendationsKey]);

  useEffect(() => { setCursor(-1); }, [visibleKey]);

  const mangaSlugsKey = result
    ? result.hits
      .filter((hit) => hit.type === "manga")
      .map((hit) => hit.id.replace(/^manga:/, ""))
      .join(",")
    : "";
  useEffect(() => {
    if (!mangaSlugsKey) return;
    let active = true;
    void getClientCached(`manga-search-art-v1:${mangaSlugsKey}`, 120_000, async () => {
      const response = await fetch(`/api/mangas/progress-details?slugs=${encodeURIComponent(mangaSlugsKey)}&cover=first-v5`);
      if (!response.ok) throw new Error("Couvertures indisponibles");
      return await response.json() as { items?: Array<{ slug: string; firstChapterImage?: string | null }> };
    }).then((data) => {
      if (!active || !data?.items) return;
      const found = Object.fromEntries(
        data.items.flatMap((entry) =>
          entry.slug && entry.firstChapterImage ? [[entry.slug, entry.firstChapterImage] as const] : [],
        ),
      );
      if (Object.keys(found).length) setMangaCovers((previous) => ({ ...previous, ...found }));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [mangaSlugsKey]);

  useEffect(() => {
    setCursor(-1);
    list.current?.scrollTo(0, 0);
    const queryChanged = previousValue.current !== value;
    previousValue.current = value;
    if (!key) return;
    const saved = cache.get(key);
    if (saved && Date.now() - saved.at < SEARCH_CACHE_TTL) {
      setResponse({ key, data: saved.data });
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void loadSearchResults(key).then((data) => {
        if (!active) return;
        setResponse(data ? { key, data } : { key });
      });
    }, queryChanged ? 150 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key, retry, value]);

  // Préchauffe les autres onglets de type après une pause dans la saisie.
  useEffect(() => {
    if (!searching) return;
    const timer = window.setTimeout(() => {
      for (const f of FILTERS) {
        if (f.value === kind) continue;
        warmSearchKey(searchKeyFor(value, f.value, "", "", sort));
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [searching, value, kind, sort]);

  useEffect(() => {
    if (cursor >= 0) list.current?.querySelectorAll("[data-result]")[cursor]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [cursor]);

  function history(next: string[]) {
    setRecent(next);
    writeRecent(next);
  }
  function remember() {
    if (searching)
      history(
        [value, ...recent.filter((item) => item.toLowerCase() !== value.toLowerCase())].slice(0, RECENT_MAX),
      );
  }
  function reset() {
    setKind("tout");
    setGenre("");
    setYear("");
    setSort("populaire");
  }
  function change(text: string) {
    setQuery(text);
    setCursor(-1);
    setGenre("");
    setYear("");
    if (text.trim().length < 2) {
      reset();
    }
    input.current?.focus();
  }
  function open(hit: Hit) {
    remember();
    if (searching && hit.type !== "manga") {
      void fetch("/api/recherche/tendances", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...hit, synopsis: undefined }),
      }).catch(() => undefined);
    }
    onClose();
    router.push(hitHref(hit));
  }
  function catalogue() {
    remember();
    onClose();
    router.push("/catalogue?" + searchKeyFor(value, kind, genre, year, sort));
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Recherche"
      onCancel={onClose}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onClose();
        }
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
      className="fixed inset-x-0 top-[max(4dvh,calc(50dvh-395px))] bottom-auto mx-auto my-0 max-h-none w-[min(1480px,calc(100%-1.5rem))] max-w-none animate-fade-in overflow-hidden rounded-3xl border border-line bg-bg-soft p-0 text-ink shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm"
    >
      <div className="flex max-h-[min(790px,92dvh)] flex-col">
        <form
          role="search"
          className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-4 sm:px-7 sm:py-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (hits[cursor]) open(hits[cursor]);
            else if (searching && hits.length) open(hits[0]);
            else if (searching) catalogue();
          }}
        >
          <SearchIcon className="size-6 shrink-0 text-brand-2" />
          <input
            ref={input}
            value={query}
            type="search"
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            aria-label="Rechercher un film, une série, un anime ou un manga"
            placeholder="Rechercher un titre…"
            onChange={(event) => change(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !hits.length) return;
              const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
              if (horizontal && cursor < 0) return;
              if (!horizontal && event.key !== "ArrowDown" && event.key !== "ArrowUp") {
                setCursor(-1);
                return;
              }
              event.preventDefault();
              const grid = list.current?.querySelectorAll("[data-result]")[Math.max(0, cursor)]?.closest("ul");
              const columns = grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 1;
              const step = horizontal ? 1 : columns;
              const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
              if (cursor < 0) setCursor(forward ? 0 : hits.length - 1);
              else if (forward) setCursor(cursor + step < hits.length ? cursor + step : 0);
              else setCursor(cursor >= step ? cursor - step : hits.length - 1);
            }}
            className="h-10 min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none placeholder:text-muted/70 sm:text-2xl [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => change("")}
              aria-label="Effacer la recherche"
              title="Effacer la recherche"
              className="grid size-9 shrink-0 place-items-center rounded-full text-brand-2 transition duration-300 ease-out hover:bg-white/10 hover:text-white"
            >
              <TrashIcon className="size-5" />
            </button>
          )}
          <button
            type="button"
            aria-label="Fermer la recherche"
            onClick={onClose}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-panel transition duration-300 ease-out hover:bg-panel-2"
          >
            <CloseIcon className="size-5" />
          </button>
        </form>
        <div ref={list} className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-6 sm:px-7">
          {!searching ? (
            <>
              {value && <p className="pt-4 text-sm text-muted">Saisissez au moins deux caractères.</p>}
              {recent.length > 0 && (
                <section className="pt-5">
                  <div className="flex items-center justify-between">
                    <h2 className="font-semibold">Recherches récentes</h2>
                    <button
                      type="button"
                      onClick={() => history([])}
                      aria-label="Effacer les recherches récentes"
                      title="Tout effacer"
                      className="grid size-8 place-items-center rounded-full text-muted transition duration-300 ease-out hover:bg-white/10 hover:text-brand-2"
                    >
                      <TrashIcon className="size-4" />
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {recent.map((item) => (
                      <div key={item} className="flex max-w-full items-center rounded-full bg-panel text-sm">
                        <button className="truncate py-2 pl-4 transition-colors duration-200 hover:text-brand-2" onClick={() => change(item)}>
                          {item}
                        </button>
                        <button
                          aria-label={`Supprimer ${item}`}
                          onClick={() => history(recent.filter((term) => term !== item))}
                          className="px-3 py-2 text-muted transition-colors duration-200 hover:text-white"
                        >
                          <CloseIcon className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <DiscoverySection
                title={!trends ? "" : tracked ? "Populaire sur CornFlix" : "Les mieux notés"}
                hits={sections.popular}
                loading={!trends}
                ranking
                cursor={cursor}
                onOpen={open}
              />
              {trends && !sections.popular.length && (
                <button onClick={catalogue} aria-label="Explorer le catalogue" title="Explorer le catalogue" className="mt-4 grid size-10 place-items-center rounded-full bg-brand text-white">
                  <ChevronRightIcon className="size-5" />
                </button>
              )}
              {discovery?.because && sections.personal.length > 0 && (
                <DiscoverySection
                  title={`Parce que vous avez regardé « ${discovery.because.title} »`}
                  hits={sections.personal}
                  cursor={cursor - sections.popular.length}
                  onOpen={open}
                />
              )}

            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 py-4">
                <div className="flex rounded-full bg-panel p-1">
                  {FILTERS.map((f) => (
                    <button
                      key={f.value}
                      aria-pressed={kind === f.value}
                      onPointerEnter={() => warmSearchKey(searchKeyFor(value, f.value, "", "", sort))}
                      onFocus={() => warmSearchKey(searchKeyFor(value, f.value, "", "", sort))}
                      onClick={() => {
                        setKind(f.value);
                        setGenre("");
                        setYear("");
                      }}
                      className="rounded-full px-3 py-2 text-xs font-semibold text-muted transition duration-300 ease-out hover:bg-white hover:text-brand aria-pressed:bg-brand aria-pressed:text-white sm:px-5 sm:text-sm"
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mb-4 grid animate-fade-in grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                  <SearchSelect
                    label="Genre"
                    icon={<GridIcon className="size-4" />}
                    value={genre}
                    onChange={setGenre}
                    onOptionPrefetch={(next) => warmSearchKey(searchKeyFor(value, kind, next, year, sort))}
                    options={[
                      { value: "", label: "Tous les genres" },
                      ...((result ?? response?.data)?.genres ?? []).map((g) => ({ value: g, label: g })),
                    ]}
                  />
                  <SearchSelect
                    label="Année"
                    icon={<CalendarIcon className="size-4" />}
                    value={year}
                    onChange={setYear}
                    onOptionPrefetch={(next) => warmSearchKey(searchKeyFor(value, kind, genre, next, sort))}
                    options={[
                      { value: "", label: "Toutes les années" },
                      ...((result ?? response?.data)?.years ?? []).map((y) => ({ value: y, label: y })),
                    ]}
                  />
                  <SearchSelect
                    label="Trier par"
                    value={sort}
                    onChange={setSort}
                    onOptionPrefetch={(next) => warmSearchKey(searchKeyFor(value, kind, genre, year, next))}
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
                    options={[
                      { value: "populaire", label: "Pertinence" },
                      { value: "note", label: "Meilleures notes" },
                      { value: "recent", label: "Plus récents" },
                    ]}
                  />
                  <button
                    onClick={reset}
                    className="rounded-xl px-3 text-xs font-semibold text-brand-2 transition duration-300 ease-out hover:bg-brand/10"
                  >
                    Réinitialiser
                  </button>
                </div>
              <section aria-label="Résultats de recherche">
                <div role="status" className="mb-3 text-sm text-muted">
                  {result
                    ? `${result.total} résultat${result.total > 1 ? "s" : ""}`
                    : response?.key === key
                      ? "Recherche indisponible"
                      : "Recherche en cours…"}
                </div>
                {result ? (
                  <ul key={key} className="cf-poster-grid animate-fade-in">
                    {hits.map((hit, i) => (
                      <li key={hit.id} className="min-w-0">
                        <button
                          data-result
                          aria-label={hit.title}
                          data-prefetch-href={hitHref(hit)} onClick={() => open(hit)}
                          className={cn(
                            "group block w-full rounded-2xl text-left focus-visible:ring-2 focus-visible:ring-brand",
                            cursor === i && "ring-2 ring-brand ring-offset-4 ring-offset-bg-soft",
                          )}
                        >
                          <TitlePoster
                            {...hit}
                            poster={thumbnail(hit.type === "manga" ? mangaCovers[hit.id.replace(/^manga:/, "")] ?? hit.poster : hit.poster, 500)}
                            showScore={sort === "note"}
                            started={Boolean(progress[hit.id])}
                            hd={Boolean(hit.hd)}
                          />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : response?.key === key ? (
                  <button
                    className="py-5 text-brand-2"
                    onClick={() => {
                      setResponse(undefined);
                      setRetry(retry + 1);
                    }}
                  >
                    Réessayer
                  </button>
                ) : (
                  <div aria-hidden="true" className="cf-poster-grid">
                    {Array.from({ length: 8 }, (_, i) => <div key={i} className="aspect-[2/3] rounded-xl bg-black" />)}
                  </div>
                )}
                {result?.total === 0 && (
                  <div className="py-8 text-center">
                    <p className="break-words font-semibold">Aucun titre trouvé pour « {value} ».</p>
                    {filtered ? (
                      <button className="mt-2 text-sm text-brand-2" onClick={reset}>
                        Retirer les filtres
                      </button>
                    ) : (
                      <p className="mt-2 text-sm text-muted">Essayez un autre titre ou moins de mots.</p>
                    )}
                  </div>
                )}
                <button
                  onClick={catalogue}
                  aria-label="Continuer dans le catalogue" title="Continuer dans le catalogue"
                  className="ml-auto mt-4 grid size-10 place-items-center rounded-full bg-brand text-white transition duration-300 ease-out"
                >
                  <ChevronRightIcon className="size-5" />
                </button>
              </section>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

function DiscoverySection({ title, hits, cursor, onOpen, ranking = false, loading = false }: {
  title: string;
  hits: Hit[];
  cursor: number;
  onOpen: (hit: Hit) => void;
  ranking?: boolean;
  loading?: boolean;
}) {
  return (
    <section className="pt-6" aria-label={title || "Suggestions"}>
      {title && <h2 className="mb-4 break-words font-display text-xl font-bold">{title}</h2>}
      <ul className={cn("-mx-1 grid grid-flow-col grid-rows-1 gap-3 overflow-x-auto px-1 py-1 snap-x snap-mandatory sm:mx-0 sm:gap-4 sm:px-0", ranking ? "search-ranked-list pb-2" : "no-scrollbar search-discovery-list")}>
        {loading && Array.from({ length: 5 }, (_, i) => (
          <li key={i} aria-hidden="true" className={ranking ? "ranked-card snap-start" : undefined}>
            <div className={ranking ? "ranked-card-visual" : undefined}>
              <div className="aspect-[2/3] rounded-xl bg-black" />
            </div>
          </li>
        ))}
        {hits.map((hit, i) => (
          <li key={hit.id} className="min-w-0 snap-start">
            <button
              data-result
              aria-label={hit.title}
              data-prefetch-href={hitHref(hit)}
              onClick={() => onOpen(hit)}
              title={hit.title}
              className={cn("group w-full rounded-xl text-left focus-visible:ring-2 focus-visible:ring-brand", ranking && "ranked-card", cursor === i && "ring-2 ring-brand")}
            >
              <div className={ranking ? "ranked-card-visual" : undefined}>
                {ranking && <span className="home-rank-number" data-rank={i + 1} aria-hidden="true">{i + 1}</span>}
                <div className={cn("relative cf-hover-poster cf-poster-media overflow-hidden rounded-xl border border-line bg-panel group-hover:border-brand/70", ranking && "ranked-card-poster")}>
                  <PosterImage
                    src={thumbnail(hit.poster, 500)}
                    alt={hit.title}
                    sizes="(max-width: 640px) 46vw, 250px"
                    className="motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-105"
                  />
                  <PosterHover />
                </div>
              </div>
              <div className={ranking ? "ranked-card-caption" : undefined}>
                <p className="mt-2 truncate text-sm font-bold group-hover:text-brand-2">{hit.title}</p>
                <p className="mt-1 truncate text-xs text-muted">
                  {typeLabel(hit.type)}{hit.year ? " · " + hit.year : ""}
                </p>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
