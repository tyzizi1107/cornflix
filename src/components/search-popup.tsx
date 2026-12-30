"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { SearchSelect } from "@/components/search-select";
import { useAuth } from "@/components/auth/auth-provider";
import { distinctDiscovery } from "@/lib/search-recommendations";
import { ChevronRightIcon, CalendarIcon, GridIcon, CloseIcon, SearchIcon } from "@/components/icons";
import { TitlePoster } from "@/components/title-poster";
import { PosterImage } from "@/components/poster-image";
import { detailHref, typeLabel } from "@/lib/anime-types";
import { useLibrary } from "@/lib/library";
import { cn } from "@/lib/utils";

type Hit = {
  id: string;
  title: string;
  poster: string | null;
  type: "film" | "serie" | "anime";
  year: number | null;
  score: number | null;
  genres: string[];
  synopsis: string;
  episodes?: number | null;
  hd?: boolean;
};

type Filter = "tout" | "film" | "serie" | "anime";

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "tout", label: "Tout" },
  { value: "film", label: "Films" },
  { value: "serie", label: "Séries" },
  { value: "anime", label: "Animes" },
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
type Recommendations = { because: { title: string; hits: Hit[] } | null; random: Hit[] };
const cache = new Map<string, { at: number; data: Results }>();
const TRENDS_TTL = 5 * 60_000;
let trendsCache: { at: number; hits: Hit[]; tracked: boolean } | null = null;
function thumbnail(src: string | null, size: number) {
  return (
    src?.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/(original|w\d+)\//, `https://image.tmdb.org/t/p/w${size}/`) ??
    null
  );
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
  const [expanded, setExpanded] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [trends, setTrends] = useState<Hit[] | null>(null);
  const [tracked, setTracked] = useState(false);
  const [recommendations, setRecommendations] = useState<{ key: string; data: Recommendations } | null>(null);
  const [cursor, setCursor] = useState(-1);
  const [response, setResponse] = useState<{ key: string; data?: Results }>();
  const [retry, setRetry] = useState(0);
  const value = query.trim();
  const searching = value.length >= 2;

  useEffect(() => {
    const previous = document.title;
    document.title = searching ? `CornFlix · Recherche · « ${value} »` : "CornFlix · Recherche";
    return () => { document.title = previous; };
  }, [searching, value]);
  const params = new URLSearchParams({ q: value, type: kind, sort });
  if (genre) params.set("genre", genre);
  if (year) params.set("year", year);
  const key = searching ? params.toString() : "";
  const result = response?.key === key ? response.data : undefined;
  const watchedKey = user && !authLoading
    ? Object.entries(progress)
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
        .slice(0, 100)
        .map(([id]) => id).join(",")
    : "";
  const recommendationsKey = `${user?.id ?? "guest"}:${watchedKey}`;
  const discovery = recommendations?.key === recommendationsKey ? recommendations.data : null;
  const sections = distinctDiscovery(trends ?? [], discovery?.because?.hits ?? [], discovery?.random ?? []);
  const hits = searching ? (result?.hits ?? []) : [...sections.popular, ...sections.personal, ...sections.random];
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

  // Le catalogue n'est pas téléchargé dans le navigateur. Les deux nouvelles
  // sections se chargent en parallèle des tendances, une fois par ouverture.
  useEffect(() => {
    if (authLoading) return;
    const abort = new AbortController();
    fetch("/api/recherche/recommandations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ watchedIds: watchedKey ? watchedKey.split(",") : [] }),
      signal: abort.signal,
      cache: "no-store",
    }).then(res => res.ok ? res.json() as Promise<Recommendations> : null)
      .then(data => {
        if (!abort.signal.aborted) setRecommendations({
          key: recommendationsKey, data: data ?? { because: null, random: [] },
        });
      })
      .catch(() => {
        if (!abort.signal.aborted) setRecommendations({ key: recommendationsKey, data: { because: null, random: [] } });
      });
    return () => abort.abort();
  }, [authLoading, watchedKey, recommendationsKey]);

  useEffect(() => { setCursor(-1); }, [visibleKey]);

  useEffect(() => {
    setCursor(-1);
    list.current?.scrollTo(0, 0);
    if (!key) return;
    const saved = cache.get(key);
    if (saved && Date.now() - saved.at < 120000) {
      setResponse({ key, data: saved.data });
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/recherche?limit=16&" + key, { signal: abort.signal });
        if (!res.ok) throw new Error();
        const data: Results = await res.json();
        if (abort.signal.aborted) return;
        if (cache.size >= 24) cache.delete(cache.keys().next().value!);
        cache.set(key, { data, at: Date.now() });
        setResponse({ key, data });
      } catch {
        if (!abort.signal.aborted) setResponse({ key });
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [key, retry]);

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
      setExpanded(false);
    }
    input.current?.focus();
  }
  function open(hit: Hit) {
    remember();
    if (searching) {
      void fetch("/api/recherche/tendances", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...hit, synopsis: undefined }),
      }).catch(() => undefined);
    }
    onClose();
    router.push(detailHref(hit.id, hit.type));
  }
  function catalogue() {
    remember();
    onClose();
    router.push("/catalogue?" + params.toString());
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
      className="fixed inset-x-0 top-[max(4dvh,calc(50dvh-395px))] bottom-auto mx-auto my-0 max-h-none w-[min(900px,calc(100%-1.5rem))] max-w-none overflow-hidden rounded-3xl border border-line bg-bg-soft p-0 text-ink shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm"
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
            aria-label="Rechercher un film, une série ou un anime"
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
            <button type="button" onClick={() => change("")} className="text-xs font-semibold text-brand-2">
              Effacer
            </button>
          )}
          <button
            type="button"
            aria-label="Fermer la recherche"
            onClick={onClose}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-panel hover:bg-panel-2"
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
                    <button onClick={() => history([])} className="text-xs text-muted hover:text-brand-2">
                      Tout effacer
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {recent.map((item) => (
                      <div key={item} className="flex max-w-full items-center rounded-full bg-panel text-sm">
                        <button className="truncate py-2 pl-4 hover:text-brand-2" onClick={() => change(item)}>
                          {item}
                        </button>
                        <button
                          aria-label={`Supprimer ${item}`}
                          onClick={() => history(recent.filter((term) => term !== item))}
                          className="px-3 py-2 text-muted"
                        >
                          <CloseIcon className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <DiscoverySection
                title={tracked ? "Les plus populaires" : "Les mieux notés"}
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
              {(!discovery || sections.random.length > 0) && (
                <DiscoverySection
                  title="Recommandations aléatoires"
                  hits={sections.random}
                  loading={!discovery}
                  cursor={cursor - sections.popular.length - sections.personal.length}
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
                      onClick={() => {
                        setKind(f.value);
                        setGenre("");
                        setYear("");
                      }}
                      className="rounded-full px-3 py-2 text-xs font-semibold text-muted aria-pressed:bg-brand aria-pressed:text-white sm:px-5 sm:text-sm"
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => setExpanded(!expanded)}
                  aria-expanded={expanded}
                  className="ml-auto rounded-full border border-line px-3 py-2 text-xs font-semibold hover:bg-panel"
                >
                  Filtres{genre || year || sort !== "populaire" ? " •" : ""}
                </button>
              </div>
              {expanded && (
                <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                  <SearchSelect
                    label="Genre"
                    icon={<GridIcon className="size-4" />}
                    value={genre}
                    onChange={setGenre}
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
                    options={[
                      { value: "", label: "Toutes les années" },
                      ...((result ?? response?.data)?.years ?? []).map((y) => ({ value: y, label: y })),
                    ]}
                  />
                  <SearchSelect
                    label="Trier par"
                    value={sort}
                    onChange={setSort}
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
                    className="rounded-xl px-3 text-xs font-semibold text-brand-2 transition hover:bg-brand/10"
                  >
                    Réinitialiser
                  </button>
                </div>
              )}
              <section aria-label="Résultats de recherche">
                <div role="status" className="mb-3 text-sm text-muted">
                  {result
                    ? `${result.total} résultat${result.total > 1 ? "s" : ""}`
                    : response?.key === key
                      ? "Recherche indisponible"
                      : "Recherche en cours…"}
                </div>
                {result ? (
                  <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-4 sm:gap-x-5">
                    {hits.map((hit, i) => (
                      <li key={hit.id} className="min-w-0">
                        <button
                          data-result
                          aria-label={hit.title}
                          data-prefetch-href={detailHref(hit.id, hit.type)} onClick={() => open(hit)}
                          className={cn(
                            "group block w-full rounded-2xl text-left focus-visible:ring-2 focus-visible:ring-brand",
                            cursor === i && "ring-2 ring-brand ring-offset-4 ring-offset-bg-soft",
                          )}
                        >
                          <TitlePoster
                            {...hit}
                            poster={thumbnail(hit.poster, 342)}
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
                  <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-5">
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
                  className="ml-auto mt-4 grid size-10 place-items-center rounded-full bg-brand text-white"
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
    <section className="pt-6" aria-label={title}>
      <h2 className="mb-4 break-words font-display text-xl font-bold">{title}</h2>
      <ul className="no-scrollbar -mx-1 grid auto-cols-[44%] grid-flow-col grid-rows-1 gap-3 overflow-x-auto px-1 py-1 snap-x snap-mandatory sm:mx-0 sm:auto-cols-auto sm:grid-flow-row sm:grid-cols-5 sm:grid-rows-none sm:gap-4 sm:overflow-visible sm:px-0">
        {loading && Array.from({ length: 5 }, (_, i) => (
          <li key={i} aria-hidden="true" className="aspect-[2/3] rounded-xl bg-black" />
        ))}
        {hits.map((hit, i) => (
          <li key={hit.id} className="min-w-0 snap-start">
            <button
              data-result
              aria-label={hit.title}
              data-prefetch-href={detailHref(hit.id, hit.type)}
              onClick={() => onOpen(hit)}
              title={hit.title}
              className={cn("group w-full rounded-xl text-left focus-visible:ring-2 focus-visible:ring-brand", cursor === i && "ring-2 ring-brand")}
            >
              <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-line bg-panel group-hover:border-brand/70">
                <PosterImage
                  src={thumbnail(hit.poster, 342)}
                  alt={hit.title}
                  sizes="(max-width: 640px) 44vw, 160px"
                  className="motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-105"
                />
                {ranking && <span className="home-rank-number" aria-hidden="true">{i + 1}</span>}
              </div>
              <p className="mt-2 truncate text-sm font-bold group-hover:text-brand-2">{hit.title}</p>
              <p className="mt-1 truncate text-xs text-muted">
                {typeLabel(hit.type)}{hit.year ? " · " + hit.year : ""}
              </p>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
