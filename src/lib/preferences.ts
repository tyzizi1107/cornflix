import {
  DISCOVER_HOME_SECTION_OPTIONS,
  HOME_SECTION_OPTIONS,
  isHomeSectionId,
  type HomeSectionId,
} from "./home-sections";

export { HOME_SECTION_OPTIONS, type HomeSectionId };

export type HomeSectionPreference = { id: HomeSectionId; enabled: boolean };

export type Preferences = {
  appearance: "dark" | "light";
  textSize: "normal" | "large";
  highContrast: boolean;
  defaultCatalogSort: "note" | "recent" | "az";
  calendarView: "timeline" | "grid";
  /** « auto » essaie la VOSTFR en premier et prend la VF si la VO manque. */
  preferredLanguage: "auto" | "vostfr" | "vf" | "vo";
  showEpisodeDetails: boolean;
  hideEpisodeImages: boolean;
  homeSections: HomeSectionPreference[];
  /** L'utilisateur a personnalisé l'ordre ou la visibilité de l'accueil. */
  homeSectionsCustomized: boolean;
  /** Personnalisation du lecteur. */
  playerAutoplay: boolean;
  playerAutoNext: boolean;
  playerStartMuted: boolean;
  playerAutoHide: boolean;
  playerAutoSkipIntro: boolean;
  /** Reprise automatique de l'épisode là où il a été arrêté. */
  playerResume: boolean;
  /** Taille du texte des contrôles : compact, normal, grand. */
  playerControlsSize: "compact" | "normal" | "grand";
  /** Vitesse de lecture par défaut (1 = normale). */
  playerSpeed: number;
  /** Amplification du son du lecteur (1 = normale, jusqu'à 3 = maximum). */
  playerAudioBoost: number;
  reduceMotion: boolean;
  notifications: {
    announcements: boolean;
    newEpisodes: boolean;
    newsletter: boolean;
  };
};

export const DEFAULT_PREFERENCES: Preferences = {
  appearance: "dark",
  textSize: "normal",
  highContrast: false,
  defaultCatalogSort: "note",
  calendarView: "timeline",
  preferredLanguage: "auto",
  showEpisodeDetails: true,
  hideEpisodeImages: false,
  homeSections: HOME_SECTION_OPTIONS.map(({ id, defaultEnabled }) => ({ id, enabled: defaultEnabled })),
  homeSectionsCustomized: false,
  playerAutoplay: true,
  playerAutoNext: true,
  playerStartMuted: true,
  playerAutoHide: true,
  playerAutoSkipIntro: false,
  playerResume: true,
  playerControlsSize: "normal",
  playerSpeed: 1,
  playerAudioBoost: 1,
  reduceMotion: false,
  notifications: {
    announcements: true,
    newEpisodes: true,
    newsletter: false,
  },
};

/** Niveaux d'amplification proposés dans le lecteur et les préférences. */
export const PLAYER_AUDIO_BOOST_LEVELS = [1, 1.5, 2, 3] as const;

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function normalizeAudioBoost(value: unknown): number {
  const numeric = Number(value);
  return PLAYER_AUDIO_BOOST_LEVELS.find((level) => Math.abs(level - numeric) < 0.01) ?? 1;
}

const LEGACY_DEFAULT_ORDER = [
  "continueWatching",
  "trending",
  "collections",
  "recentAnime",
  "promo",
  "calendar",
  "recentEpisodes",
  "discover",
];
const LEGACY_DEFAULT_ENABLED: Record<string, boolean> = {
  continueWatching: true,
  trending: true,
  collections: true,
  recentAnime: true,
  promo: true,
  calendar: false,
  recentEpisodes: true,
  discover: true,
};

export function normalizePreferences(input: unknown): Preferences {
  const raw = (input ?? {}) as Partial<Preferences> & Record<string, unknown>;
  const notifications = (raw.notifications ?? {}) as Partial<Preferences["notifications"]>;
  const storedSections = Array.isArray(raw.homeSections) ? raw.homeSections : [];
  // Ancien format (sans « trending ») : on repart sur la nouvelle disposition.
  const isLegacy = storedSections.length > 0 && !storedSections.some((s) => (s as { id?: unknown })?.id === "trending");
  const rawSections = isLegacy ? [] : storedSections;

  const seenSections = new Set<HomeSectionId>();
  const homeSections: HomeSectionPreference[] = [];
  function addSection(id: HomeSectionId, enabled: unknown) {
    if (seenSections.has(id)) return;
    seenSections.add(id);
    homeSections.push({ id, enabled: asBoolean(enabled, true) });
  }
  for (const item of rawSections) {
    if (!item || typeof item !== "object") continue;
    const section = item as Record<string, unknown>;
    // Ancienne rubrique groupée « À découvrir » : éclatée en catégories distinctes.
    if (section.id === "discover") {
      for (const option of DISCOVER_HOME_SECTION_OPTIONS) addSection(option.id, section.enabled);
    } else if (isHomeSectionId(section.id)) {
      addSection(section.id, section.enabled);
    }
  }
  for (const option of HOME_SECTION_OPTIONS) {
    if (seenSections.has(option.id)) continue;
    // Nouvelle rubrique ajoutée aux comptes existants : on la place juste
    // après « Reprendre le visionnage » plutôt qu'en fin de page.
    if (option.id === "continueMangaReading") {
      const anchor = homeSections.findIndex((section) => section.id === "continueWatching");
      if (anchor >= 0) {
        seenSections.add(option.id);
        homeSections.splice(anchor + 1, 0, { id: option.id, enabled: option.defaultEnabled });
        continue;
      }
    }
    if (option.id === "mangaRecommendations") {
      const mangaAnchor = homeSections.findIndex((section) => section.id === "continueMangaReading");
      const videoAnchor = homeSections.findIndex((section) => section.id === "continueWatching");
      const anchor = mangaAnchor >= 0 ? mangaAnchor : videoAnchor;
      if (anchor >= 0) {
        seenSections.add(option.id);
        homeSections.splice(anchor + 1, 0, { id: option.id, enabled: option.defaultEnabled });
        continue;
      }
    }
    if (option.id === "topRated") {
      const anchor = homeSections.findIndex((section) => section.id === "trending");
      if (anchor >= 0) {
        seenSections.add(option.id);
        homeSections.splice(anchor + 1, 0, { id: option.id, enabled: option.defaultEnabled });
        continue;
      }
    }
    if (option.id === "recentMovies") {
      const anchor = homeSections.findIndex((section) => section.id === "recentAnime");
      if (anchor >= 0) {
        seenSections.add(option.id);
        homeSections.splice(anchor + 1, 0, { id: option.id, enabled: option.defaultEnabled });
        continue;
      }
    }
    addSection(option.id, option.defaultEnabled);
  }

  const rawIds = rawSections.map((item) =>
    item && typeof item === "object" ? (item as { id?: unknown }).id : undefined,
  );
  const matchesLegacyDefault =
    rawIds.length === LEGACY_DEFAULT_ORDER.length &&
    rawIds.every((id, index) => id === LEGACY_DEFAULT_ORDER[index]) &&
    rawSections.every((item) => {
      if (!item || typeof item !== "object") return false;
      const section = item as { id?: unknown; enabled?: unknown };
      if (typeof section.id !== "string") return false;
      return asBoolean(section.enabled, true) === LEGACY_DEFAULT_ENABLED[section.id];
    });
  const homeSectionsCustomized =
    typeof raw.homeSectionsCustomized === "boolean"
      ? raw.homeSectionsCustomized
      : rawSections.length > 0 && !matchesLegacyDefault;

  return {
    appearance: raw.appearance === "light" ? "light" : "dark",
    textSize: raw.textSize === "large" ? "large" : "normal",
    highContrast: asBoolean(raw.highContrast, DEFAULT_PREFERENCES.highContrast),
    defaultCatalogSort: raw.defaultCatalogSort === "recent" || raw.defaultCatalogSort === "az" ? raw.defaultCatalogSort : "note",
    calendarView: raw.calendarView === "grid" ? "grid" : "timeline",
    preferredLanguage: raw.preferredLanguage === "vf" || raw.preferredLanguage === "vostfr" || raw.preferredLanguage === "vo" ? raw.preferredLanguage : "auto",
    showEpisodeDetails: asBoolean(raw.showEpisodeDetails, DEFAULT_PREFERENCES.showEpisodeDetails),
    hideEpisodeImages: asBoolean(raw.hideEpisodeImages, DEFAULT_PREFERENCES.hideEpisodeImages),
    homeSections,
    homeSectionsCustomized,
    playerAutoplay: asBoolean(raw.playerAutoplay, DEFAULT_PREFERENCES.playerAutoplay),
    playerAutoNext: asBoolean(raw.playerAutoNext, DEFAULT_PREFERENCES.playerAutoNext),
    playerStartMuted: asBoolean(raw.playerStartMuted, DEFAULT_PREFERENCES.playerStartMuted),
    playerAutoHide: asBoolean(raw.playerAutoHide, DEFAULT_PREFERENCES.playerAutoHide),
    playerAutoSkipIntro: asBoolean(raw.playerAutoSkipIntro, DEFAULT_PREFERENCES.playerAutoSkipIntro),
    playerResume: asBoolean(raw.playerResume, DEFAULT_PREFERENCES.playerResume),
    playerControlsSize: raw.playerControlsSize === "compact" || raw.playerControlsSize === "grand" ? raw.playerControlsSize : "normal",
    playerSpeed: [0.75, 1, 1.25, 1.5, 1.75, 2].includes(Number(raw.playerSpeed)) ? Number(raw.playerSpeed) : 1,
    playerAudioBoost: normalizeAudioBoost(raw.playerAudioBoost),
    reduceMotion: asBoolean(raw.reduceMotion, DEFAULT_PREFERENCES.reduceMotion),
    notifications: {
      announcements: asBoolean(notifications.announcements, DEFAULT_PREFERENCES.notifications.announcements),
      newEpisodes: asBoolean(notifications.newEpisodes, DEFAULT_PREFERENCES.notifications.newEpisodes),
      newsletter: asBoolean(notifications.newsletter, DEFAULT_PREFERENCES.notifications.newsletter),
    },
  };
}
