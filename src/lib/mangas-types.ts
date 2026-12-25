/** Types partagés entre le serveur (Anime-Sama) et les composants de lecture. */

export type MangaLanguage = { code: string; label: string };

export type MangaVariant = { key: string; label: string; langs: MangaLanguage[] };

export type MangaEntry = {
  slug: string;
  titre: string;
  affiche: string | null;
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
