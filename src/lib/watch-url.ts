import { detailHref, type AnimeDetail } from "./anime-types";

export type WatchKind = "anime" | "serie" | "film";

/** Titre de la fiche dans le lecteur et dans l’onglet du navigateur. */
export function watchDisplayTitle(anime: Pick<AnimeDetail, "titre" | "date">): string {
  const title = anime.titre.trim();
  const year = /^\d{4}(?=-|$)/.exec(anime.date?.trim() ?? "")?.[0];
  return year && !title.endsWith(`(${year})`) ? `${title} (${year})` : title;
}

/** Type d'URL de lecture (`anime`, `serie`, `film`), déduit de la fiche. */
export function watchKind(anime: Pick<AnimeDetail, "id" | "type">): WatchKind {
  const segment = detailHref(anime.id, anime.type).split("/")[1];
  return segment === "film" ? "film" : segment === "serie" ? "serie" : "anime";
}

/** Numéro TMDB d'une fiche (`tv-670` → `670`, `movie-497` → `497`). */
export function watchNumber(animeId: string, fallback?: string): string | null {
  for (const value of [animeId, fallback ?? ""]) {
    const id = value.trim();
    const match = /^(?:tv|movie|film|series)[-:/](\d+)$/i.exec(id);
    if (match) return match[1]!;
    if (/^\d+$/.test(id)) return id;
  }
  return null;
}

/** Adresse de lecture canonique : `/watch/anime/670/1/1`. */
export function watchUrl(
  anime: Pick<AnimeDetail, "id" | "type">,
  seasonSlug: string,
  seasonNumber: number,
  episodeNumber: number,
  fallback?: string,
): string {
  const kind = watchKind(anime);
  const number = watchNumber(anime.id, fallback);
  if (!number) {
    return `/regarder/${encodeURIComponent(anime.id)}/${encodeURIComponent(seasonSlug)}/${episodeNumber}`;
  }
  return `/watch/${kind}/${number}/${kind === "film" ? 1 : seasonNumber}/${episodeNumber}`;
}

/** Numéro de saison à partir du slug (`saison-2` → 2, `film` → 1). */
export function seasonNumberOfSlug(slug: string, fallback = 1): number {
  if (slug === "film") return 1;
  const value = Number(/(\d+)$/.exec(slug)?.[1]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
