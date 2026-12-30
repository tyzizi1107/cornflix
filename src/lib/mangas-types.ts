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
  /** Date de découverte par la veille, pour les nouvelles œuvres. */
  addedAt?: number;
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
  /** Nom de dossier exact si la source ne l’écrit pas sous sa forme numérique normalisée. */
  chapterPaths?: Record<number, string>;
  /** Libellé de la version tel qu'affiché par Anime-Sama (« Webcomic », « Scans (couleur) »…). */
  variantLabel: string | null;
};

export function isColorMangaVariant(variant: Pick<MangaVariant, "key" | "label">): boolean {
  const text = `${variant.key} ${variant.label}`.toLowerCase().replace(/[_-]/g, " ");
  return /\b(?:couleurs?|colou?rs?|colou?red|coloris[ée]e?)\b/.test(text);
}

export function isMonochromeMangaVariant(variant: Pick<MangaVariant, "key" | "label">): boolean {
  const text = `${variant.key} ${variant.label}`.toLowerCase().replace(/[_-]/g, " ");
  return /\b(?:noir(?:\s+et)?\s+blanc|black(?:\s+and)?\s+white|monochrome|n\s*b|bw)\b/.test(text);
}

export function mangaVariantDisplayLabel(
  variant: Pick<MangaVariant, "key" | "label">,
  variants: MangaVariant[],
): string {
  if (isMonochromeMangaVariant(variant) || (variant.key === "scan" && !isColorMangaVariant(variant) && variants.some(isColorMangaVariant))) {
    return "Noir et blanc";
  }
  return variant.label;
}

export function selectMangaVariant(
  entry: MangaEntry,
  requestedVariant?: string | null,
  requestedLang?: string | null,
): { variant: MangaVariant; lang: MangaLanguage } | null {
  if (!entry.variants.length) return null;
  const matchingLanguage = requestedLang ? entry.variants.filter((item) => item.langs.some((lang) => lang.code === requestedLang)) : [];
  const candidates = matchingLanguage.length ? matchingLanguage : entry.variants;
  const variant =
    entry.variants.find((item) => item.key === requestedVariant) ??
    candidates.find(isMonochromeMangaVariant) ??
    candidates.find((item) => item.key === "scan" && !isColorMangaVariant(item)) ??
    candidates.find(isColorMangaVariant) ??
    candidates[0]!;
  if (!variant.langs.length) return null;
  const lang =
    variant.langs.find((item) => item.code === requestedLang) ??
    variant.langs.find((item) => item.code === "vf") ??
    variant.langs[0]!;
  return { variant, lang };
}

/** File d'une vérification complète, enregistrée entre chaque lot. */
export type MangaSweepState = {
  pending: string[];
  total: number;
  checked: number;
  cached: number;
  failed: number;
  newChapters: number;
  startedAt: number;
  nextBatchAt: number;
  pausedReason?: string;
  catalogueWarning?: string;
};

export type MangaWatchResult = {
  catalogueRefreshed: boolean;
  catalogueCount: number;
  catalogueAdded: number;
  checked: number;
  available: number;
  failed: number;
  newChapters: number;
  nextCursor: number;
  totalVersions: number;
  knownVersions?: number;
  knownMangas?: number;
  sweep?: MangaSweepState;
  error?: string;
};
