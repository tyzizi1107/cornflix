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
  preferredLanguage: "auto" | "vostfr" | "vf";
  /**
   * Sous-titres automatiques : `true` = toujours actifs, `false` = jamais,
   * `null` = suivre la langue lue (VOSTFR sous-titré, VF sans sous-titres).
   */
  subtitlesAuto: boolean | null;
  /** Langue des sous-titres (`fre`, `eng`…), `auto` = celle du flux. */
  subtitleLanguage: string;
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
  subtitlesAuto: null,
  subtitleLanguage: "auto",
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
  reduceMotion: false,
  notifications: {
    announcements: true,
    newEpisodes: true,
    newsletter: false,
  },
};

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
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
    if (!seenSections.has(option.id)) addSection(option.id, option.defaultEnabled);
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
    preferredLanguage: raw.preferredLanguage === "vf" || raw.preferredLanguage === "vostfr" ? raw.preferredLanguage : "auto",
    subtitlesAuto: typeof raw.subtitlesAuto === "boolean" ? raw.subtitlesAuto : null,
    subtitleLanguage: typeof raw.subtitleLanguage === "string" && /^[a-z]{2,3}$/i.test(raw.subtitleLanguage) ? raw.subtitleLanguage.toLowerCase() : "auto",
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
    reduceMotion: asBoolean(raw.reduceMotion, DEFAULT_PREFERENCES.reduceMotion),
    notifications: {
      announcements: asBoolean(notifications.announcements, DEFAULT_PREFERENCES.notifications.announcements),
      newEpisodes: asBoolean(notifications.newEpisodes, DEFAULT_PREFERENCES.notifications.newEpisodes),
      newsletter: asBoolean(notifications.newsletter, DEFAULT_PREFERENCES.notifications.newsletter),
    },
  };
}
