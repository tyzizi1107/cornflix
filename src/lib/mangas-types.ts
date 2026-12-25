/** Types partagés entre le serveur (Anime-Sama / TMDB / Mongo) et les composants de lecture. */

export type MangaLanguage = { code: string; label: string };

export type MangaVariant = { key: string; label: string; langs: MangaLanguage[] };

export type MangaInfoSource = "db" | "tmdb" | "anime-sama";

/**
 * Métadonnées d'une œuvre scannée. Priorité :
 *  1. la fiche du catalogue (`catalogue`) ;
 *  2. TMDB (série/film animé correspondant) ;
 *  3. la fiche Anime-Sama en dernier repli.
 */
export type MangaInfo = {
  titre: string | null;
  synopsis: string | null;
  affiche: string | null;
  banniere: string | null;
  genres: string[];
  year: number | null;
  score: number | null;
  tmdbId: number | null;
  mediaType: "tv" | "movie" | null;
  /** Identifiant public de la fiche du catalogue, si elle existe. */
  catalogueId: string | null;
  catalogueType: "film" | "anime" | "serie" | null;
  source: MangaInfoSource;
};

export type MangaEntry = {
  slug: string;
  /** Titre affiché (fiche du catalogue / TMDB quand une correspondance existe). */
  titre: string;
  /** Titre du catalogue Anime-Sama, conservé pour la recherche. */
  titreScan?: string;
  affiche: string | null;
  info?: MangaInfo | null;
  variants: MangaVariant[];
};

export type MangaScanMeta = {
  slug: string;
  variant: string;
  lang: string;
  /** Titre affiché (sans le suffixe « - Scans »). */
  titre: string;
  /** Nom du dossier de scans chez Anime-Sama (parfois différent du titre, ex. « One Piece Couleur »). */
  oeuvre: string;
  synopsis: string | null;
  affiche: string | null;
  /** Numéros de chapitres triés (croissant). */
  chapters: number[];
  /** Nombre de pages par chapitre. */
  counts: Record<number, number>;
  /** Libellé de la version tel qu'affiché par Anime-Sama (« Webcomic », « Scans (couleur) »…). */
  variantLabel: string | null;
};
