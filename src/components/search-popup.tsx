"use client";

/**
 * Fenêtre de recherche — une vraie fenêtre superposée, dans l'identité du site.
 *
 * La structure et les mesures viennent de la maquette Figma « Recherche pop up »
 * (257:183) : cadre large et centré, croix ronde en haut à droite, barre de
 * recherche avec la loupe à droite, « Tout voir → » au-dessus de la liste, puis
 * des lignes (affiche 164 × 200, badge nouveauté, titre, type • année, genres,
 * synopsis, état de lecture) séparées par un filet.
 *
 * Les couleurs, elles, sont celles du site — mêmes jetons que le reste des
 * pages (`bg-bg`, `bg-panel`, `border-line`, `text-ink`, `text-muted`,
 * `bg-brand`), pour que la fenêtre ne jure pas avec l'en-tête et le catalogue :
 * - cadre `bg-bg` avec la lueur violette du catalogue en haut ;
 * - barre `bg-panel`, filet `border-line`, focus `border-brand/50` ;
 * - croix `bg-panel` → `bg-white/10` au survol ;
 * - badge « Nouveauté » `bg-brand`, « Tout voir → » en `text-brand-2` ;
 * - titres en `text-ink`, type • année en `text-muted`, synopsis `text-muted`.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { CloseIcon, SearchIcon } from "@/components/icons";
import { PosterImage } from "@/components/poster-image";
import { useLibrary } from "@/lib/library";
import { padEpisode } from "@/lib/utils";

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

export function SearchPopup({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { progress } = useLibrary();

  // À l'ouverture : champ vidé, curseur dedans, page derrière figée.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setTotal(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Échap ferme la fenêtre, comme la croix.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Recherche au fil de la frappe, avec un court délai.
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

  const goToCatalog = useCallback(() => {
    const value = query.trim();
    if (!value) return;
    onClose();
    router.push(`/catalogue?q=${encodeURIComponent(value)}`);
  }, [query, onClose, router]);

  if (!open) return null;
  const value = query.trim();

  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center overflow-y-auto p-4 sm:p-6">
      {/* Fond assombri : un clic ferme la fenêtre */}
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
        className="relative my-auto w-full max-w-[1121px] overflow-hidden rounded-[var(--radius-card)] border border-line bg-bg shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)]"
      >
        {/* La lueur violette des pages du site, en haut de la fenêtre */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[260px] bg-[radial-gradient(ellipse_at_20%_-20%,rgba(65,0,154,0.55),transparent_60%)]"
        />

        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer la recherche"
          className="absolute right-6 top-6 grid h-10 w-10 place-items-center rounded-full border border-line bg-panel text-muted transition hover:bg-white/10 hover:text-white sm:right-9 sm:top-[30px]"
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>

        <div className="relative px-5 pt-20 sm:px-12">
          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              goToCatalog();
            }}
            className="relative h-12 rounded-xl border border-line bg-panel transition focus-within:border-brand/50"
          >
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Recherche un film, une série, un anime..."
              aria-label="Rechercher un film, une série, un anime"
              className="h-full w-full appearance-none rounded-xl bg-transparent pl-5 pr-14 text-sm text-ink placeholder:text-muted/70 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            <button
              type="submit"
              aria-label="Lancer la recherche"
              className="absolute right-2.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-muted transition hover:bg-brand hover:text-white"
            >
              <SearchIcon className="h-[18px] w-[18px]" />
            </button>
          </form>

          {value.length >= 2 && (
            <div className="mt-4 flex items-center justify-between gap-4">
              <p className="text-[13px] font-medium text-muted">
                {loading ? "Recherche…" : `${total} résultat${total > 1 ? "s" : ""} pour « ${value} »`}
              </p>
              <Link
                href={`/catalogue?q=${encodeURIComponent(value)}`}
                onClick={onClose}
                className="shrink-0 text-[13px] font-semibold text-brand-2 transition hover:text-white"
              >
                Tout voir&nbsp;&nbsp;→
              </Link>
            </div>
          )}
        </div>

        <div className="relative mt-3 px-5 pb-10 sm:px-9">
          {value.length < 2 ? (
            <p className="py-16 text-center text-sm text-muted">
              Tape au moins deux lettres pour chercher dans le catalogue.
            </p>
          ) : hits.length === 0 && !loading ? (
            <p className="py-16 text-center text-sm text-muted">Rien ne correspond à « {value} ».</p>
          ) : (
            <ul className="divide-y divide-line">
              {hits.map((hit) => (
                <SearchRow key={hit.id} hit={hit} entry={progress[hit.id]} onNavigate={onClose} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function SearchRow({
  hit,
  entry,
  onNavigate,
}: {
  hit: Hit;
  entry?: { seasonName?: string; season?: string | number; episode: number };
  onNavigate: () => void;
}) {
  const year = hit.year ? String(hit.year) : "";
  const isNew = hit.year !== null && hit.year >= new Date().getFullYear();
  return (
    <li>
      <Link
        href={`/anime/${hit.id}`}
        onClick={onNavigate}
        className="group flex items-center gap-5 py-6 transition sm:gap-[30px] sm:py-[31px]"
      >
        <div className="relative aspect-[164/200] w-[104px] shrink-0 overflow-hidden rounded-lg bg-panel sm:w-[164px]">
          <PosterImage src={hit.poster} alt={hit.title} className="object-cover" />
          {isNew && (
            <span className="absolute right-2.5 top-3.5 rounded-[3px] bg-brand px-2.5 py-[3px] text-[9px] font-bold uppercase text-white">
              Nouveauté
            </span>
          )}
          {entry && (
            <span className="absolute inset-x-0 bottom-0 h-[18px] bg-white text-center text-[8px] leading-[18px] text-brand">
              {entry.seasonName ?? `Saison ${entry.season ?? 1}`} · Ép. {padEpisode(entry.episode)}
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[19px] font-semibold leading-tight text-ink transition group-hover:text-brand-2 sm:text-[24px] sm:leading-[29px]">
            {hit.title}
          </h3>
          <p className="mt-1 text-[13px] font-medium text-muted">
            {hit.type === "film" ? "Film" : "Série"}
            {year ? ` • ${year}` : ""}
          </p>
          {hit.genres.length > 0 && (
            <p className="mt-0.5 truncate text-[13px] font-medium text-muted/60">
              {hit.genres.slice(0, 3).join(", ")}
            </p>
          )}
          {hit.synopsis && (
            <p className="mt-1.5 line-clamp-3 max-w-[808px] text-[15px] font-light leading-[18px] text-muted sm:text-[16px]">
              {hit.synopsis}
            </p>
          )}
        </div>
      </Link>
    </li>
  );
}
