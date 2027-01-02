import { WEEKLY_RANKING_TITLE } from "./weekly-ranking";

export type DiscoverHomeSectionId =
  | "discoverClassics"
  | "discoverAnime"
  | "discoverSciFi"
  | "discoverAction";

export type StaticHomeSectionId =
  | "continueWatching"
  | "continueMangaReading"
  | "mangaRecommendations"
  | "trending"
  | "topRated"
  | "recentAnime"
  | "recentMovies"
  | "promo"
  | "calendar"
  | DiscoverHomeSectionId;

export type ShelfHomeSectionId = `shelf:${string}`;
export type HomeSectionId = StaticHomeSectionId | ShelfHomeSectionId;

export type HomeSectionOption = {
  id: HomeSectionId;
  label: string;
  description: string;
  defaultEnabled: boolean;
};

export const SHELF_SECTION_PREFIX = "shelf:" as const;
export const SHELVES_TOKEN = "__shelves__" as const;
const SHELF_ID = /^[a-z0-9-]{1,40}$/;
const SHELF_SECTION_ID = /^shelf:([a-z0-9-]{1,40})$/;

export function shelfSectionId(id: string): ShelfHomeSectionId {
  return `${SHELF_SECTION_PREFIX}${id}`;
}

export function isShelfSectionId(value: unknown): value is ShelfHomeSectionId {
  return typeof value === "string" && SHELF_SECTION_ID.test(value);
}

export function shelfIdFromSectionId(id: ShelfHomeSectionId): string {
  return id.slice(SHELF_SECTION_PREFIX.length);
}

export function isValidShelfId(value: unknown): value is string {
  return typeof value === "string" && SHELF_ID.test(value);
}

export const DISCOVER_HOME_SECTION_OPTIONS: HomeSectionOption[] = [
  {
    id: "discoverClassics",
    label: "Les classiques du cinéma",
    description: "Films marquants des années 1900 à 2000.",
    defaultEnabled: true,
  },
  {
    id: "discoverAnime",
    label: "L’univers des animes",
    description: "Une sélection d’animes du catalogue.",
    defaultEnabled: true,
  },
  {
    id: "discoverSciFi",
    label: "Cap sur la science-fiction",
    description: "Science-fiction et univers futuristes.",
    defaultEnabled: true,
  },
  {
    id: "discoverAction",
    label: "Action et aventure",
    description: "Films et séries d’action, d’aventure et de guerre.",
    defaultEnabled: true,
  },
];

export const HOME_SECTION_OPTIONS: HomeSectionOption[] = [
  {
    id: "continueWatching",
    label: "Reprendre le visionnage",
    description: "Retrouver les épisodes commencés.",
    defaultEnabled: true,
  },
  {
    id: "continueMangaReading",
    label: "Reprendre la lecture",
    description: "Retrouver les chapitres de mangas commencés.",
    defaultEnabled: true,
  },
  {
    id: "mangaRecommendations",
    label: "Recommandations mangas",
    description: "Une sélection de scans et webtoons à découvrir.",
    defaultEnabled: true,
  },
  {
    id: "trending",
    label: WEEKLY_RANKING_TITLE,
    description: "Les films, séries et animes tendance sur TMDB ces sept derniers jours, présents sur CornFlix.",
    defaultEnabled: true,
  },
  {
    id: "topRated",
    label: "Les mieux notés",
    description: "Les films, séries et animes les mieux notés du catalogue.",
    defaultEnabled: true,
  },
  {
    id: "recentAnime",
    label: "Ajouts récents",
    description: "Les derniers films, séries, animes et mangas ajoutés au catalogue.",
    defaultEnabled: true,
  },
  {
    id: "recentMovies",
    label: "Films récents",
    description: "Les films sortis ces dernières années, les mieux notés.",
    defaultEnabled: true,
  },
  {
    id: "promo",
    label: "Explorer par genre",
    description: "Accès direct aux genres du catalogue.",
    defaultEnabled: true,
  },
  {
    id: "calendar",
    label: "Calendrier du jour",
    description: "Les épisodes prévus pour aujourd’hui.",
    defaultEnabled: false,
  },
  ...DISCOVER_HOME_SECTION_OPTIONS,
];

const STATIC_SECTION_IDS = new Set<string>(HOME_SECTION_OPTIONS.map((option) => option.id));
const LOCKED_CONTENT_SECTIONS = new Set<string>([
  "continueWatching",
  "continueMangaReading",
  "mangaRecommendations",
  "recentAnime",
  "trending",
]);

export function isHomeSectionId(value: unknown): value is HomeSectionId {
  return (
    typeof value === "string" &&
    (STATIC_SECTION_IDS.has(value) || isShelfSectionId(value))
  );
}

/** Le contenu de certaines rubriques est généré automatiquement : seul leur nom est modifiable. */
export function canCustomizeSectionContent(id: HomeSectionId): boolean {
  return isShelfSectionId(id) || !LOCKED_CONTENT_SECTIONS.has(id);
}

/** Ordre par défaut de l'administration (les sélections sont insérées après le Top 10). */
export const DEFAULT_HOME_SECTION_ORDER: Array<StaticHomeSectionId | typeof SHELVES_TOKEN> = [
  "continueWatching",
  "continueMangaReading",
  "mangaRecommendations",
  "trending",
  SHELVES_TOKEN,
  "topRated",
  "recentAnime",
  "recentMovies",
  "promo",
  "calendar",
  ...DISCOVER_HOME_SECTION_OPTIONS.map((option) => option.id as DiscoverHomeSectionId),
];

type LayoutLike = {
  shelves: Array<{ id: string; title: string; enabled: boolean }>;
  sections: Array<{ id: string; enabled: boolean; title?: string }>;
};

/** Liste ordonnée des rubriques (intégrées et sélections) pour les préférences utilisateur. */
export function homeSectionOptions(layout: LayoutLike): HomeSectionOption[] {
  const shelves = new Map(layout.shelves.map((shelf) => [shelfSectionId(shelf.id), shelf]));
  const titles = new Map(
    layout.sections
      .filter((section) => typeof section.title === "string" && section.title.trim())
      .map((section) => [section.id, section.title!.trim()]),
  );
  const options: HomeSectionOption[] = [];
  const seen = new Set<string>();
  function push(id: string) {
    if (seen.has(id) || !isHomeSectionId(id)) return;
    const builtin = HOME_SECTION_OPTIONS.find((option) => option.id === id);
    if (builtin) {
      seen.add(id);
      options.push({ ...builtin, label: titles.get(id) ?? builtin.label });
      return;
    }
    if (!isShelfSectionId(id)) return;
    const shelf = shelves.get(id);
    if (!shelf) return;
    seen.add(id);
    options.push({
      id,
      label: shelf.title.trim() || "Sans titre",
      description: "Sélection composée par l’équipe.",
      defaultEnabled: true,
    });
  }
  for (const section of layout.sections) push(section.id);
  for (const option of HOME_SECTION_OPTIONS) push(option.id);
  for (const shelf of layout.shelves) push(shelfSectionId(shelf.id));
  return options;
}
