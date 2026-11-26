"use client";

/**
 * Fenêtre de recherche — une fenêtre superposée, dans le langage visuel de la
 * maquette « Trouvez votre prochaine histoire » (centre de recherche) et sur le
 * fond de la fenêtre légale du site.
 *
 * De la maquette on garde la structure :
 * - un en-tête en trois temps : petit label en majuscules et couleur de marque,
 *   grand titre, sous-titre ;
 * - une barre de saisie haute, bordée, dont le bord s'allume en violet ;
 * - une rangée « Populaires » de suggestions cliquables ;
 * - un compteur de résultats (« 1 résultat pour … ») ;
 * - des lignes en carte : affiche, titre, année · type · nombre d'épisodes,
 *   étiquettes de genres, note avec étoile, flèche au bout ;
 * - une séparation nette entre le haut et la liste.
 *
 * De la fenêtre légale, le cadre : fond `#0f0b16`, `rounded-2xl`, bord
 * `border-line`, ombre haute.
 *
 * À quoi s'ajoute ce qui était demandé : les **tendances du moment**, chargées
 * d'avance (préparées au chargement du site), et un **sélecteur de genre**
 * (Tout / Films / Séries / Animes) qui filtre les résultats comme le champ.
 */

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { CloseIcon, SearchIcon, StarIcon } from "@/components/icons";
import { PosterImage } from "@/components/poster-image";
import { useLibrary } from "@/lib/library";
import { cn } from "@/lib/utils";

type Hit = {
  id: string;
  title: string;
  poster: string | null;
  type: "film" | "serie";
  year: number | null;
  score: number | null;
  genres: string[];
  synopsis: string;
  episodes?: number | null;
};

type Filter = "tout" | "film" | "serie" | "anime";

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "tout", label: "Tout" },
  { value: "film", label: "Films" },
  { value: "serie", label: "Séries" },
  { value: "anime", label: "Animes" },
];

/** Suggestions de la rangée « Populaires ». */
const SUGGESTIONS = ["One Piece", "Naruto", "Mecha", "Isekai", "Film", "Shonen"];

/** Recherches récentes, gardées dans le navigateur (jamais envoyées). */
const RECENT_KEY = "animevision.recherches";
const RECENT_MAX = 6;

function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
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

function isAnimated(hit: Hit) {
  return hit.genres.some((genre) => /animation|anime|animé/i.test(genre));
}

export function SearchPopup({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("tout");
  const [hits, setHits] = useState<Hit[]>([]);
  const [total, setTotal] = useState(0);
  const [trending, setTrending] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [cursor, setCursor] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const { progress } = useLibrary();

  // À l'ouverture : champ vidé, curseur dedans, page derrière figée.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setTotal(0);
    setCursor(-1);
    setRecent(readRecent());
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Tendances : lues tout de suite si elles sont déjà préparées, sinon
  // chargées sans bloquer l'affichage.
  useEffect(() => {
    if (!open || trending.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/recherche/tendances", { cache: "force-cache" });
        if (!response.ok) return;
        const payload = (await response.json()) as { hits?: Hit[] };
        if (!cancelled && (payload.hits ?? []).length > 0) setTrending(payload.hits ?? []);
      } catch {
        /* pas de tendances : la fenêtre reste utilisable */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, trending.length]);

  // Recherche au fil de la frappe.
  useEffect(() => {
    if (!open) return;
    const value = query.trim();
    if (value.length < 2) {
      setHits([]);
      setTotal(0);
      setLoading(false);
      return;
    }
    setLoading(true);
    setCursor(-1);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/recherche?q=${encodeURIComponent(value)}&limit=12`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(String(response.status));
        const payload = (await response.json()) as { total: number; hits: Hit[] };
        setHits(payload.hits ?? []);
        setTotal(payload.total ?? 0);
      } catch (error) {
        if ((error as Error).name !== "AbortError") {
          setHits([]);
          setTotal(0);
        }
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, open]);

  /** Retient la recherche et ouvre la fiche. */
  const openHit = useCallback(
    (hit: Hit, text?: string) => {
      const value = (text ?? query).trim();
      if (value.length >= 2) {
        const next = [value, ...readRecent().filter((item) => item !== value)];
        writeRecent(next);
        setRecent(next);
      }
      onClose();
      router.push(`/anime/${hit.id}`);
    },
    [query, onClose, router],
  );

  const goToCatalog = useCallback(
    (value?: string) => {
      const text = (value ?? query).trim();
      if (!text) return;
      const next = [text, ...readRecent().filter((item) => item !== text)];
      writeRecent(next);
      onClose();
      router.push(`/catalogue?q=${encodeURIComponent(text)}`);
    },
    [query, onClose, router],
  );

  const forget = (value: string) => {
    const next = readRecent().filter((item) => item !== value);
    writeRecent(next);
    setRecent(next);
  };

  const clearRecent = () => {
    writeRecent([]);
    setRecent([]);
  };

  const matchesFilter = useCallback(
    (hit: Hit) => {
      if (filter === "tout") return true;
      if (filter === "anime") return hit.type === "serie" && isAnimated(hit);
      return hit.type === filter;
    },
    [filter],
  );

  const visible = hits.filter(matchesFilter);
  const showResults = query.trim().length >= 2;

  // ↑ ↓ pour parcourir, Entrée pour valider, Échap pour fermer.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (!showResults || visible.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setCursor((current) => (current + 1) % visible.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setCursor((current) => (current <= 0 ? visible.length - 1 : current - 1));
      } else if (event.key === "Enter" && cursor >= 0) {
        event.preventDefault();
        openHit(visible[cursor]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, showResults, visible, cursor, openHit]);

  if (!open) return null;
  const value = query.trim();

  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center overflow-y-auto px-3 py-[7vh] sm:px-6">
      <button
        type="button"
        aria-label="Fermer la recherche"
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-black/70 backdrop-blur-[2px]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Recherche"
        className="relative w-full max-w-[760px] overflow-hidden rounded-2xl border border-line bg-[#0f0b16] shadow-[0_40px_120px_-40px_rgba(0,0,0,0.95)]"
      >
        {/* En-tête : label, titre, sous-titre */}
        <div className="relative px-6 pt-6 sm:px-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[200px] bg-[radial-gradient(ellipse_at_15%_-30%,rgba(65,0,154,0.55),transparent_60%)]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la recherche"
            className="absolute right-5 top-5 grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-white/5 text-white/70 transition hover:bg-white/10 hover:text-white"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
          <p className="relative text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-2">
            Centre de recherche
          </p>
          <h2 className="relative mt-1.5 text-[26px] font-black tracking-tight text-white sm:text-[30px]">
            Trouvez votre prochaine histoire
          </h2>
          <p className="relative mt-1 text-[13px] text-muted">
            Explorez les mondes AnimeVision par titre, genre ou ambiance.
          </p>

          {/* Barre de saisie */}
          <form
            role="search"
            className="relative mt-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (cursor >= 0 && visible[cursor]) openHit(visible[cursor]);
              else goToCatalog();
            }}
          >
            <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-white" />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Un titre, un genre, une ambiance…"
              aria-label="Rechercher un film, une série, un anime"
              className="h-[46px] w-full appearance-none rounded-xl border border-brand/60 bg-[#17121f] pl-11 pr-11 text-[15px] text-ink placeholder:text-muted/70 focus:border-brand-2 focus:outline-none focus:ring-2 focus:ring-brand/40 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Effacer la saisie"
                className="absolute right-3 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-muted transition hover:bg-white/10 hover:text-white"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          {/* Genre affiché : Tout, Films, Séries, Animes */}
          <div className="relative mt-3 flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
              Afficher
            </span>
            {FILTERS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                onClick={() => {
                  setFilter(entry.value);
                  setCursor(-1);
                }}
                className={cn(
                  "rounded-full border px-3 py-1 text-[12px] font-medium transition",
                  filter === entry.value
                    ? "border-brand-2/70 bg-brand text-white"
                    : "border-line bg-white/5 text-muted hover:border-brand/50 hover:text-white",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>

          {/* Suggestions */}
          <div className="mt-3 flex flex-wrap items-center gap-2 pb-5">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
              Populaires
            </span>
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => {
                  setQuery(suggestion);
                  inputRef.current?.focus();
                }}
                className="rounded-full border border-line bg-white/10 px-3 py-1 text-[12px] text-ink/90 transition hover:border-brand/60 hover:text-white"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>

        <div className="border-t border-line" />

        <div className="max-h-[46vh] overflow-y-auto px-6 pb-6 pt-4 sm:px-7">
          {showResults ? (
            <>
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                {loading
                  ? "Recherche…"
                  : `${total} résultat${total > 1 ? "s" : ""} pour « ${value.toUpperCase()} »`}
              </p>
              {visible.length === 0 && !loading ? (
                <p className="py-8 text-sm text-muted">
                  Rien ne correspond à « {value} » avec ce filtre.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {visible.map((hit, index) => (
                    <li key={hit.id}>
                      <button
                        type="button"
                        onMouseEnter={() => setCursor(index)}
                        onClick={() => openHit(hit)}
                        className={cn(
                          "flex w-full items-center gap-4 rounded-xl border px-3 py-3 text-left transition",
                          cursor === index
                            ? "border-brand/60 bg-white/[0.07]"
                            : "border-line bg-white/[0.03] hover:border-brand/40 hover:bg-white/[0.06]",
                        )}
                      >
                        <div className="relative h-[68px] w-[46px] shrink-0 overflow-hidden rounded-md border border-line bg-panel-2">
                          <PosterImage src={hit.poster} alt={hit.title} className="object-cover" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[15px] font-semibold text-white">{hit.title}</p>
                          <p className="mt-0.5 truncate text-[12px] text-muted">
                            {hit.year ?? "—"} · {hit.type === "film" ? "Film" : "Série"}
                            {hit.episodes ? ` · ${hit.episodes} épisodes` : ""}
                          </p>
                          {hit.genres.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {hit.genres.slice(0, 3).map((genre) => (
                                <span
                                  key={genre}
                                  className="rounded-[4px] border border-brand/40 bg-brand/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-brand-2"
                                >
                                  {genre}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        {hit.score ? (
                          <span className="ml-2 flex shrink-0 items-center gap-1 rounded-full border border-line bg-black/40 px-2 py-1 text-[11px] font-semibold text-white">
                            <StarIcon className="h-3 w-3 text-[#f0c24b]" />
                            {hit.score.toFixed(1)}
                          </span>
                        ) : null}
                        <span className="ml-1 shrink-0 text-muted">→</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={() => goToCatalog()}
                className="mt-3 w-full rounded-xl border border-line px-3 py-2 text-[13px] font-medium text-brand-2 transition hover:bg-white/5 hover:text-white"
              >
                Tout voir&nbsp;&nbsp;→
              </button>
            </>
          ) : (
            <>
              {recent.length > 0 && (
                <section className="mb-4">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                      Recherches récentes
                    </p>
                    <button
                      type="button"
                      onClick={clearRecent}
                      className="text-[12px] font-medium text-muted transition hover:text-white"
                    >
                      Effacer
                    </button>
                  </div>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {recent.map((item) => (
                      <li key={item} className="group flex items-center rounded-full border border-line bg-white/5">
                        <button
                          type="button"
                          onClick={() => {
                            setQuery(item);
                            inputRef.current?.focus();
                          }}
                          className="max-w-[180px] truncate px-3 py-1 text-[12px] text-ink/90"
                        >
                          {item}
                        </button>
                        <button
                          type="button"
                          onClick={() => forget(item)}
                          aria-label={`Retirer « ${item} »`}
                          className="mr-1.5 grid h-4 w-4 place-items-center rounded-full text-muted opacity-60 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
                        >
                          <CloseIcon className="h-2.5 w-2.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                  Tendances du moment
                </p>
                <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                  {trending.map((hit) => (
                    <li key={hit.id}>
                      <button
                        type="button"
                        onClick={() => openHit(hit)}
                        className="flex w-full items-center gap-4 rounded-xl border border-line bg-white/[0.03] px-3 py-2.5 text-left transition hover:border-brand/40 hover:bg-white/[0.06]"
                      >
                        <div className="relative h-[62px] w-[42px] shrink-0 overflow-hidden rounded-md border border-line bg-panel-2">
                          <PosterImage src={hit.poster} alt={hit.title} className="object-cover" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-semibold text-white">{hit.title}</p>
                          <p className="mt-0.5 truncate text-[12px] text-muted">
                            {hit.year ?? "—"} · {hit.type === "film" ? "Film" : "Série"}
                            {hit.genres.length > 0 ? ` · ${hit.genres.slice(0, 2).join(", ")}` : ""}
                          </p>
                        </div>
                        {progress[hit.id] && (
                          <span className="shrink-0 rounded-md bg-brand/25 px-2 py-1 text-[10px] font-semibold text-brand-2">
                            Repris
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                  {trending.length === 0 && (
                    <li className="py-6 text-center text-sm text-muted sm:col-span-2">
                      Chargement des tendances…
                    </li>
                  )}
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
