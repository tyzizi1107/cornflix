"use client";

/**
 * Fenêtre de recherche — vraie fenêtre superposée, façon palpe de recherche
 * (référence : la recherche de Miaw, capture du 26/11).
 *
 * Ce qu'on garde de la référence :
 * - une palpe étroite et centrée (max 700 px) qui flotte en haut de la page,
 *   pas un cadre plein écran ;
 * - en haut, la barre de saisie avec la loupe à gauche et une touche « Échap »
 *   à droite, sur fond `bg-panel` ;
 * - dessous, une rangée de filtres : « Tout », « Films », « Séries » ;
 * - puis « Recherches récentes » (horloge + croix par ligne, « Effacer » pour
 *   tout vider), les recherches étant gardées dans le navigateur ;
 * - puis « Tendances » : les titres du moment, affiche 40 × 56, titre et
 *   « Série · 2026 · Titre original » ;
 * - une barre de rappel en bas : « Navigue avec ↑↓, valide avec Entrée ».
 *
 * Ce qu'on reprend du site : ses couleurs (`bg-bg`, `bg-panel`, `border-line`,
 * `text-ink`, `text-muted`, `bg-brand`, `text-brand-2`) et ses composants
 * (affiches, progression de lecture). Les couleurs de la capture (vert) ne sont
 * pas reprises : l'identité du site est violette.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CloseIcon, SearchIcon } from "@/components/icons";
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
};

type Filter = "tout" | "film" | "serie";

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

  // À l'ouverture : champ vidé, curseur dedans, page derrière figée, et
  // « Tendances » chargées une seule fois.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setTotal(0);
    setCursor(-1);
    setRecent(readRecent());
    // Les tendances sont déjà chargées si la fenêtre a déjà été ouverte.
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!open || trending.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/recherche/tendances", { cache: "no-store" });
        if (!response.ok) return;
        const payload = (await response.json()) as { hits?: Hit[] };
        if (!cancelled) setTrending(payload.hits ?? []);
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
        const response = await fetch(`/api/recherche?q=${encodeURIComponent(value)}&limit=8`, {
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

  const visible = useMemo(
    () => (filter === "tout" ? hits : hits.filter((hit) => hit.type === filter)),
    [hits, filter],
  );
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

  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center px-3 pt-[8vh] sm:px-6">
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
        className="relative flex max-h-[84vh] w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-line bg-[#0f0b16] shadow-[0_40px_120px_-40px_rgba(0,0,0,0.95)]"
      >
        {/* En-tête du cadre, comme la fenêtre légale du site */}
        <header className="flex items-center justify-between gap-4 px-5 py-4 sm:px-7">
          <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">Recherche</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la recherche"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </header>

        {/* Barre de saisie : loupe à gauche, touche Échap à droite */}
        <div className="flex items-center gap-3 border-y border-line bg-panel/60 px-4 py-3 sm:px-5">
          <SearchIcon className="h-5 w-5 shrink-0 text-muted" />
          <form
            role="search"
            className="flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (cursor >= 0 && visible[cursor]) openHit(visible[cursor]);
              else goToCatalog();
            }}
          >
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Films, séries, animés, acteurs..."
              aria-label="Rechercher un film, une série, un animé"
              className="h-8 w-full appearance-none bg-transparent text-[15px] text-ink placeholder:text-muted/70 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
          </form>
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Effacer la saisie"
              className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-white/10 hover:text-white"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-muted transition hover:bg-white/10 hover:text-white"
            >
              Échap
            </button>
          )}
        </div>

        {/* Filtres */}
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          {(
            [
              ["tout", "Tout"],
              ["film", "Films"],
              ["serie", "Séries"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setFilter(value);
                setCursor(-1);
              }}
              className={cn(
                "rounded-lg px-3 py-1.5 text-[13px] font-medium transition",
                filter === value
                  ? "bg-brand text-white"
                  : "border border-line text-muted hover:bg-white/5 hover:text-white",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {showResults ? (
            <section className="px-4 py-3">
              <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                {loading ? "Recherche…" : `${total} résultat${total > 1 ? "s" : ""}`}
              </p>
              {visible.length === 0 && !loading ? (
                <p className="px-1 py-8 text-sm text-muted">Rien ne correspond à « {query.trim()} ».</p>
              ) : (
                <ul className="mt-1">
                  {visible.map((hit, index) => (
                    <li key={hit.id}>
                      <button
                        type="button"
                        onMouseEnter={() => setCursor(index)}
                        onClick={() => openHit(hit)}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition",
                          cursor === index ? "bg-white/10" : "hover:bg-white/5",
                        )}
                      >
                        <div className="relative h-14 w-10 shrink-0 overflow-hidden rounded-md bg-panel">
                          <PosterImage src={hit.poster} alt={hit.title} className="object-cover" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-semibold text-ink">{hit.title}</p>
                          <p className="truncate text-[12px] text-muted">
                            {hit.type === "film" ? "Film" : "Série"}
                            {hit.year ? ` · ${hit.year}` : ""}
                            {hit.genres.length > 0 ? ` · ${hit.genres.slice(0, 2).join(", ")}` : ""}
                          </p>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={() => goToCatalog()}
                className="mt-2 w-full rounded-lg border border-line px-3 py-2 text-[13px] font-medium text-brand-2 transition hover:bg-white/5 hover:text-white"
              >
                Tout voir&nbsp;&nbsp;→
              </button>
            </section>
          ) : (
            <>
              {recent.length > 0 && (
                <section className="border-b border-line px-4 py-3">
                  <div className="flex items-center justify-between px-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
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
                  <ul className="mt-1">
                    {recent.map((value) => (
                      <li key={value} className="group flex items-center rounded-lg hover:bg-white/5">
                        <button
                          type="button"
                          onClick={() => {
                            setQuery(value);
                            inputRef.current?.focus();
                          }}
                          className="flex flex-1 items-center gap-3 px-2 py-2 text-left"
                        >
                          <span className="grid h-5 w-5 place-items-center rounded-full border border-line text-muted">
                            <ClockGlyph />
                          </span>
                          <span className="truncate text-[14px] text-ink">{value}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => forget(value)}
                          aria-label={`Retirer « ${value} »`}
                          className="mr-1 grid h-7 w-7 place-items-center rounded-md text-muted opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
                        >
                          <CloseIcon className="h-3 w-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section className="px-4 py-3">
                <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  Tendances
                </p>
                <ul className="mt-1">
                  {trending.map((hit) => (
                    <li key={hit.id}>
                      <button
                        type="button"
                        onClick={() => openHit(hit)}
                        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-white/5"
                      >
                        <div className="relative h-14 w-10 shrink-0 overflow-hidden rounded-md bg-panel">
                          <PosterImage src={hit.poster} alt={hit.title} className="object-cover" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-semibold text-ink">{hit.title}</p>
                          <p className="truncate text-[12px] text-muted">
                            {hit.type === "film" ? "Film" : "Série"}
                            {hit.year ? ` · ${hit.year}` : ""}
                          </p>
                        </div>
                        {progress[hit.id] && (
                          <span className="shrink-0 rounded-md bg-brand/20 px-2 py-1 text-[10px] font-semibold text-brand-2">
                            Repris
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>

        <div className="border-t border-line bg-panel px-4 py-2">
          <p className="text-[11px] text-muted">
            Navigue avec <Key>↑</Key> <Key>↓</Key>, valide avec <Key>Entrée</Key>
          </p>
        </div>
      </div>
    </div>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-line bg-white/5 px-1 py-0.5 text-[10px] font-medium text-muted">
      {children}
    </kbd>
  );
}

function ClockGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" strokeLinecap="round" />
    </svg>
  );
}
