import { parseCardDisplay, type HomeCardDisplay } from "./card-display";
import {
  DEFAULT_HOME_SECTION_ORDER,
  HOME_SECTION_OPTIONS,
  SHELVES_TOKEN,
  canCustomizeSectionContent,
  isHomeSectionId,
  isShelfSectionId,
  isValidShelfId,
  shelfSectionId,
  type HomeSectionId,
} from "./home-sections";

export type Shelf = { id: string; title: string; ids: string[]; enabled: boolean };
export type HomeSectionSetting = {
  id: HomeSectionId;
  enabled: boolean;
  display?: HomeCardDisplay;
  /** Nom personnalisé pour une rubrique intégrée. */
  title?: string;
  /** Contenu personnalisé pour une rubrique intégrée (vide = contenu automatique). */
  ids?: string[];
};
export type HomeLayout = { hero: string[]; shelves: Shelf[]; sections: HomeSectionSetting[] };

export const MAX_HOME_SHELVES = 24;
export const MAX_HOME_ITEMS = 1000;
const CATALOG_ID = /^(tv|movie)-\d+$/;

function defaultSections(shelves: Shelf[]): HomeSectionSetting[] {
  const sections: HomeSectionSetting[] = [];
  const seen = new Set<HomeSectionId>();
  function push(id: HomeSectionId, enabled: boolean) {
    if (seen.has(id)) return;
    seen.add(id);
    sections.push({ id, enabled });
  }
  for (const token of DEFAULT_HOME_SECTION_ORDER) {
    if (token === SHELVES_TOKEN) {
      for (const shelf of shelves) push(shelfSectionId(shelf.id), shelf.enabled);
    } else {
      push(token, true);
    }
  }
  for (const option of HOME_SECTION_OPTIONS) push(option.id, true);
  for (const shelf of shelves) push(shelfSectionId(shelf.id), shelf.enabled);
  return sections;
}

export const emptyLayout: HomeLayout = { hero: [], shelves: [], sections: defaultSections([]) };

function appendMissingSection(sections: HomeSectionSetting[], id: HomeSectionId, enabled: boolean) {
  if (id === "continueMangaReading") {
    const anchor = sections.findIndex((section) => section.id === "continueWatching");
    if (anchor >= 0) {
      sections.splice(anchor + 1, 0, { id, enabled });
      return;
    }
  }
  if (id === "mangaRecommendations") {
    const mangaAnchor = sections.findIndex((section) => section.id === "continueMangaReading");
    const videoAnchor = sections.findIndex((section) => section.id === "continueWatching");
    const anchor = mangaAnchor >= 0 ? mangaAnchor : videoAnchor;
    if (anchor >= 0) {
      sections.splice(anchor + 1, 0, { id, enabled });
      return;
    }
  }
  if (id === "topRated") {
    const anchor = sections.findIndex((section) => section.id === "trending");
    if (anchor >= 0) {
      sections.splice(anchor + 1, 0, { id, enabled });
      return;
    }
  }
  if (id === "recentMovies") {
    const anchor = sections.findIndex((section) => section.id === "recentAnime");
    if (anchor >= 0) {
      sections.splice(anchor + 1, 0, { id, enabled });
      return;
    }
  }
  sections.push({ id, enabled });
}

function validCatalogIds(value: unknown, limit: number, strict: boolean): string[] | null {
  if (!Array.isArray(value)) return strict ? null : [];
  const list = value as unknown[];
  if (list.length > limit && strict) return null;
  const ids = list.slice(0, limit).filter((id): id is string => typeof id === "string" && CATALOG_ID.test(id));
  if (strict && ids.length !== list.length) return null;
  const unique = [...new Set(ids)];
  if (strict && unique.length !== ids.length) return null;
  return unique.slice(0, limit);
}

/** Lit un document stocké (y compris l'ancien format sans sections) et le normalise. */
export function normalizeHomeLayout(raw: unknown): HomeLayout {
  const value = (raw ?? {}) as Partial<HomeLayout>;
  const hero = validCatalogIds(value.hero, MAX_HOME_ITEMS, false) ?? [];
  const shelves: Shelf[] = [];
  const usedIds = new Set<string>();
  const rawShelves = Array.isArray(value.shelves) ? value.shelves : [];
  for (let i = 0; i < rawShelves.length && shelves.length < MAX_HOME_SHELVES; i++) {
    const item = rawShelves[i] as Partial<Shelf> | null;
    if (!item || typeof item !== "object") continue;
    let id = isValidShelfId(item.id) ? item.id : `legacy-${i}`;
    while (usedIds.has(id)) id = `${id}-${i}`.slice(0, 40);
    usedIds.add(id);
    const title = typeof item.title === "string" ? item.title.trim().slice(0, 70) : "";
    const ids = validCatalogIds(item.ids, MAX_HOME_ITEMS, false) ?? [];
    if (!title || !ids.length) continue;
    shelves.push({ id, title, ids, enabled: typeof item.enabled === "boolean" ? item.enabled : true });
  }

  const rawSections = Array.isArray(value.sections) ? value.sections : null;
  if (!rawSections) return { hero, shelves, sections: defaultSections(shelves) };

  const shelfMap = new Map(shelves.map((shelf) => [shelfSectionId(shelf.id), shelf]));
  const sections: HomeSectionSetting[] = [];
  const seen = new Set<string>();
  for (const item of rawSections) {
    if (!item || typeof item !== "object") continue;
    const raw = item as { id?: unknown; enabled?: unknown; title?: unknown; ids?: unknown; display?: unknown };
    const id = raw.id;
    const enabled = raw.enabled;
    if (!isHomeSectionId(id) || typeof enabled !== "boolean" || seen.has(id)) continue;
    const display = parseCardDisplay(raw.display);
    if (isShelfSectionId(id)) {
      const shelf = shelfMap.get(id);
      if (!shelf) continue;
      seen.add(id);
      sections.push({ id, enabled: shelf.enabled, ...(display ? { display } : {}) });
    } else {
      const setting: HomeSectionSetting = { id, enabled, ...(display ? { display } : {}) };
      if (typeof raw.title === "string") {
        const title = raw.title.trim().slice(0, 70);
        if (title && !(id === "trending" && /^top 10(?: des mieux notés)?$/i.test(title))) setting.title = title;
      }
      if (canCustomizeSectionContent(id)) {
        const ids = validCatalogIds(raw.ids, MAX_HOME_ITEMS, false) ?? [];
        if (ids.length) setting.ids = ids;
      }
      seen.add(id);
      sections.push(setting);
    }
  }
  for (const option of HOME_SECTION_OPTIONS) {
    if (seen.has(option.id)) continue;
    seen.add(option.id);
    appendMissingSection(sections, option.id, true);
  }
  for (const shelf of shelves) {
    const id = shelfSectionId(shelf.id);
    if (seen.has(id)) continue;
    seen.add(id);
    sections.push({ id, enabled: shelf.enabled });
  }
  return { hero, shelves, sections };
}

export function parseLayout(value: unknown): HomeLayout | null {
  if (!value || typeof value !== "object") return null;
  const layout = value as Partial<HomeLayout>;
  const hero = validCatalogIds(layout.hero, MAX_HOME_ITEMS, true);
  if (!hero) return null;
  if (!Array.isArray(layout.shelves) || layout.shelves.length > MAX_HOME_SHELVES) return null;

  const shelves: Shelf[] = [];
  const shelfIds = new Set<string>();
  for (const row of layout.shelves) {
    if (!row || typeof row !== "object") return null;
    const shelf = row as Partial<Shelf>;
    if (!isValidShelfId(shelf.id) || shelfIds.has(shelf.id)) return null;
    const ids = validCatalogIds(shelf.ids, MAX_HOME_ITEMS, true);
    if (!ids || !ids.length) return null;
    if (typeof shelf.title !== "string" || !shelf.title.trim() || shelf.title.length > 70) return null;
    if (typeof shelf.enabled !== "boolean") return null;
    shelfIds.add(shelf.id);
    shelves.push({ id: shelf.id, title: shelf.title.trim(), ids, enabled: shelf.enabled });
  }

  const shelfMap = new Map(shelves.map((shelf) => [shelfSectionId(shelf.id), shelf]));
  if (layout.sections === undefined) return { hero, shelves, sections: defaultSections(shelves) };
  if (!Array.isArray(layout.sections) || layout.sections.length > 64) return null;

  const sections: HomeSectionSetting[] = [];
  const seen = new Set<string>();
  for (const row of layout.sections) {
    if (!row || typeof row !== "object") return null;
    const section = row as Partial<HomeSectionSetting> & { title?: unknown; ids?: unknown };
    if (typeof section.enabled !== "boolean" || !isHomeSectionId(section.id) || seen.has(section.id)) return null;
    const display = section.display === undefined ? undefined : parseCardDisplay(section.display);
    if (section.display !== undefined && !display) return null;
    if (isShelfSectionId(section.id)) {
      const shelf = shelfMap.get(section.id);
      if (!shelf) return null;
      seen.add(section.id);
      sections.push({ id: section.id, enabled: shelf.enabled, ...(display ? { display } : {}) });
    } else {
      if (section.title !== undefined && (typeof section.title !== "string" || section.title.length > 70)) return null;
      const title = typeof section.title === "string" ? section.title.trim() : "";
      let ids: string[] | undefined;
      if (section.ids !== undefined && canCustomizeSectionContent(section.id)) {
        const parsed = validCatalogIds(section.ids, MAX_HOME_ITEMS, true);
        if (!parsed) return null;
        if (parsed.length) ids = parsed;
      }
      const setting: HomeSectionSetting = { id: section.id, enabled: section.enabled, ...(display ? { display } : {}) };
      if (title && !(section.id === "trending" && /^top 10(?: des mieux notés)?$/i.test(title))) setting.title = title;
      if (ids) setting.ids = ids;
      seen.add(section.id);
      sections.push(setting);
    }
  }
  for (const option of HOME_SECTION_OPTIONS) {
    if (seen.has(option.id)) continue;
    seen.add(option.id);
    appendMissingSection(sections, option.id, true);
  }
  for (const shelf of shelves) {
    const id = shelfSectionId(shelf.id);
    if (seen.has(id)) continue;
    seen.add(id);
    sections.push({ id, enabled: shelf.enabled });
  }
  return { hero, shelves, sections };
}
