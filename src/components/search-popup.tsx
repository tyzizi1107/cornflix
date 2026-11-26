"use client";

/**
 * Fenêtre de recherche, d'après la maquette Figma « Recherche pop up » (257:183).
 *
 * Mesures reprises du design :
 * - panneau plein cadre, fond `#15121E` ;
 * - croix de fermeture : cercle 40 px `#221D30`, icône 12 px blanche ;
 * - barre : hauteur 48, fond `#221D30`, bord `#36303F`, rayon 8, loupe à droite,
 *   texte indicatif Inter 300 14 `#BBB5CA` ;
 * - « Tout voir → » : Inter 500 13 `#CBB9E6`, à droite, au-dessus de la liste ;
 * - lignes : affiche 164 × 200 (rayon 8), badge violet `#41009A` en haut à droite,
 *   titre Inter 600 24, ligne type/année Inter 500 13 `#B3A8C2`, genres en
 *   `#B3A8C2` à 20 %, synopsis Poppins 300 16 `#BBB5CA` sur 3 lignes, état blanc
 *   « Saison 1 · Ép. 01 » en bas de l'affiche, séparateur 1 px `#544D60`.
 *
 * La maquette est un cadre de 1121 px de large ; ici la fenêtre prend la page
 * entière et garde les mêmes proportions et couleurs.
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
  synopsis: string;
};

export function SearchPopup({ initialQuery = "" }: { initialQuery?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [hits, setHits] = useState<Hit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { progress } = useLibrary();

  const close = useCallback(() => {
    // Retour à la page d'où l'on vient ; sans historique, l'accueil.
    if (window.history.length > 1) router.back();
    else router.push("/");
  }, [router]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Échap ferme la fenêtre, comme la croix.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  // Recherche au fil de la frappe, avec un court délai.
  useEffect(() => {
    const value = query.trim();
    if (value.length < 2) {
      setHits([]);
      setTotal(0);
      setLoading(false);
      setReady(true);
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
        setReady(true);
      }
    }, 220);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  const value = query.trim();

  return (
    <div className="fixed inset-0 z-[150] overflow-y-auto bg-[#15121E]">
      <div className="mx-auto w-full max-w-[1121px] px-4 pb-16 pt-[30px] sm:px-12">
        <button
          type="button"
          onClick={close}
          aria-label="Fermer la recherche"
          className="ml-auto grid h-10 w-10 place-items-center rounded-full bg-[#221D30] text-white transition hover:bg-[#2c2540]"
        >
          <CloseIcon className="h-3 w-3" />
        </button>

        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            if (value) router.push(`/catalogue?q=${encodeURIComponent(value)}`);
          }}
          className="relative mt-[18px] h-12 w-full rounded-lg border border-[#36303F] bg-[#221D30]"
        >
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Recherche un film, une série, un anime..."
            aria-label="Rechercher un film, une série, un anime"
            className="h-full w-full appearance-none rounded-lg bg-transparent pl-6 pr-14 text-sm font-light text-white placeholder:text-[#BBB5CA] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          <button
            type="submit"
            aria-label="Lancer la recherche"
            className="absolute right-3 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center text-white transition hover:text-[#CBB9E6]"
          >
            <SearchIcon className="h-5 w-5" />
          </button>
        </form>

        {value.length >= 2 && (
          <div className="mt-[18px] flex items-center justify-between gap-4">
            <p className="text-[13px] font-medium text-[#B3A8C2]">
              {loading && !ready
                ? "Recherche…"
                : `${total} résultat${total > 1 ? "s" : ""} pour « ${value} »`}
            </p>
            <Link
              href={`/catalogue?q=${encodeURIComponent(value)}`}
              className="shrink-0 text-[13px] font-medium text-[#CBB9E6] transition hover:text-white"
            >
              Tout voir&nbsp;&nbsp;→
            </Link>
          </div>
        )}

        {value.length < 2 ? (
          <p className="mt-16 text-center text-sm text-[#BBB5CA]">
            Tape au moins deux lettres pour chercher dans le catalogue.
          </p>
        ) : hits.length === 0 && !loading ? (
          <p className="mt-16 text-center text-sm text-[#BBB5CA]">
            Rien ne correspond à « {value} ».
          </p>
        ) : (
          <ul className="mt-[34px] divide-y divide-[#544D60]">
            {hits.map((hit) => (
              <SearchRow key={hit.id} hit={hit} entry={progress[hit.id]} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function SearchRow({
  hit,
  entry,
}: {
  hit: Hit;
  entry?: { seasonName?: string; season?: string | number; episode: number };
}) {
  const year = hit.year ? String(hit.year) : "";
  const isNew = hit.year !== null && hit.year >= new Date().getFullYear();
  return (
    <li>
      <Link
        href={`/anime/${hit.id}`}
        className="group flex items-center gap-[30px] py-[31px] transition"
      >
        <div className="relative h-[200px] w-[164px] shrink-0 overflow-hidden rounded-lg bg-[#221D30]">
          <PosterImage src={hit.poster} alt={hit.title} className="object-cover" />
          {isNew && (
            <span className="absolute right-[11px] top-[15px] rounded-[3px] bg-[#41009A] px-[10px] py-[3px] text-[9px] font-bold uppercase text-white">
              Nouveauté
            </span>
          )}
          {entry && (
            <span className="absolute inset-x-0 bottom-0 h-[18px] bg-white text-center text-[8px] leading-[18px] text-[#41009A]">
              {entry.seasonName ?? `Saison ${entry.season ?? 1}`} · Ép. {padEpisode(entry.episode)}
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <h3 className="text-[24px] font-semibold leading-[29px] text-white transition group-hover:text-[#CBB9E6]">
            {hit.title}
          </h3>
          <p className="mt-[3px] text-[13px] font-medium leading-[15.7px] text-[#B3A8C2]">
            {hit.type === "film" ? "Film" : "Série"}
            {year ? ` • ${year}` : ""}
          </p>
          {hit.synopsis && (
            <p className="mt-[5px] line-clamp-3 max-w-[808px] text-[16px] font-light leading-[18px] text-[#BBB5CA]">
              {hit.synopsis}
            </p>
          )}
        </div>
      </Link>
    </li>
  );
}
