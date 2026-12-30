import { recentMangaEntries } from "./manga-source-data";
import { loadMangaCovers } from "./manga-covers";
import { seededShuffle } from "./added-time";
import { listMangas, getMangaScanMeta } from "./mangas";
import { mangaFirstChapterImage, mangaTmdbPoster } from "./manga-pages";
import { selectMangaVariant, type MangaEntry, type MangaInfo } from "./mangas-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { normalizeTitle } from "./title-search";

export type MangaRecommendation = {
  slug: string;
  titre: string;
  affiche: string | null;
  fallbackAffiche?: string | null;
  type: string;
  year: number | null;
  score: number | null;
  fresh: boolean;
  /** Date du dernier ajout (titre ou chapitre), pour mélanger avec les ajouts vidéo. */
  activityAt?: number;
};

type StoredMangaInfo = { _id: string; info?: MangaInfo };

type Candidate = {
  entry: MangaEntry;
  info: MangaInfo | null;
  rating: number;
  title: string;
};

const RECENT_WINDOW = 7 * 24 * 60 * 60 * 1000;

function parisDayKey(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
}

async function loadStoredInfo(slugs?: string[]): Promise<Map<string, MangaInfo>> {
  const map = new Map<string, MangaInfo>();
  try {
    const db = await getDb();
    const docs = await scopedCollection<StoredMangaInfo>(db, COLLECTIONS.mangas, KINDS.manga)
      .find({ info: { $exists: true }, ...(slugs ? { _id: { $in: slugs } } : {}) }, { projection: { info: 1 } })
      .toArray();
    for (const doc of docs) {
      if (doc.info) map.set(doc._id, doc.info);
    }
  } catch {
    // Les métadonnées locales sont un bonus : le catalogue de scans reste lisible.
  }
  return map;
}

function langCodes(entry: MangaEntry): string[] {
  const codes = new Set<string>();
  for (const variant of entry.variants) {
    for (const lang of variant.langs) codes.add(lang.code);
  }
  const order = (code: string) => (code === "vf" ? 0 : code === "va" ? 1 : code === "vo" ? 2 : 3);
  return [...codes].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
}

function displayType(entry: MangaEntry): string {
  const webcomic = entry.variants.some((variant) => /web[ _-]?comic/i.test(`${variant.key} ${variant.label}`));
  const webtoon = entry.variants.some((variant) => /webtoon/i.test(`${variant.key} ${variant.label}`));
  const langs = langCodes(entry).slice(0, 2).map((code) => code.toUpperCase());
  return [webcomic ? "Webcomic" : webtoon ? "Webtoon" : "Scan", ...langs].join(" · ");
}

function candidateFrom(entry: MangaEntry, info: MangaInfo | null): Candidate {
  const merged = info ?? entry.info ?? null;
  const rating = merged?.score && merged.score > 0 ? merged.score : 0;
  return {
    entry,
    info: merged,
    rating,
    title: merged?.titre?.trim() || entry.titre || entry.slug,
  };
}

async function mapLimit<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      if (item !== undefined) await task(item);
    }
  });
  await Promise.all(workers);
}

async function firstChapterCoverFor(entry: MangaEntry): Promise<string | null> {
  const selection = selectMangaVariant(entry);
  if (!selection) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const meta = await Promise.race([
      getMangaScanMeta(entry.slug, selection.variant.key, selection.lang.code).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 3000);
        timer.unref?.();
      }),
    ]);
    return mangaFirstChapterImage(meta);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Sélection éditoriale de scans pour l'accueil : les mieux notés d'abord,
 * complétés par des découvertes stables sur la journée afin de varier sans
 * hasard ni requête externe au rendu.
 */
export async function getMangaRecommendations(limit = 12): Promise<MangaRecommendation[]> {
  const safeLimit = Math.max(1, Math.min(30, Math.floor(limit)));
  const [entries, storedInfo] = await Promise.all([
    listMangas().catch(() => [] as MangaEntry[]),
    loadStoredInfo(),
  ]);
  if (!entries.length) return [];

  const candidates = entries
    .filter((entry) => entry.slug && entry.variants.length > 0)
    .map((entry) => candidateFrom(entry, storedInfo.get(entry.slug) ?? null))
    .filter((candidate) => Boolean(candidate.title));

  if (!candidates.length) return [];

  const now = Date.now();
  const seed = `manga-recommendations|${parisDayKey()}`;
  const recent = candidates
    .filter(({ entry }) => typeof entry.addedAt === "number" && entry.addedAt >= now - RECENT_WINDOW)
    .sort((a, b) => (b.entry.addedAt ?? 0) - (a.entry.addedAt ?? 0));
  const rated = candidates
    .filter(({ rating }) => rating > 0)
    .sort((a, b) => b.rating - a.rating || a.title.localeCompare(b.title, "fr", { sensitivity: "base" }));
  const enriched = candidates.filter(
    ({ info }) => info && (info.score || info.synopsis || info.year || (info.genres?.length ?? 0) > 0),
  );

  const ordered = [
    ...recent.slice(0, 3),
    ...rated.slice(0, Math.max(4, Math.ceil(safeLimit / 2))),
    ...seededShuffle(enriched, seed),
    ...seededShuffle(candidates, `${seed}|all`),
  ];

  const picked: MangaRecommendation[] = [];
  const seenSlugs = new Set<string>();
  const seenTitles = new Set<string>();
  const recentThreshold = now - RECENT_WINDOW;
  for (const candidate of ordered) {
    if (picked.length >= safeLimit) break;
    const slug = candidate.entry.slug;
    const titleKey = normalizeTitle(candidate.title);
    if (seenSlugs.has(slug) || (titleKey && seenTitles.has(titleKey))) continue;
    seenSlugs.add(slug);
    if (titleKey) seenTitles.add(titleKey);
    const info = candidate.info;
    picked.push({
      slug,
      titre: candidate.title,
      affiche: mangaTmdbPoster(info, candidate.entry.affiche),
      fallbackAffiche: mangaTmdbPoster(info, candidate.entry.affiche),
      type: displayType(candidate.entry),
      year: info?.year ?? null,
      score: candidate.rating > 0 ? candidate.rating : null,
      fresh: typeof candidate.entry.addedAt === "number" && candidate.entry.addedAt >= recentThreshold,
    });
  }

  const entryBySlug = new Map(candidates.map((candidate) => [candidate.entry.slug, candidate.entry]));
  await mapLimit(picked, 12, async (item) => {
    const entry = entryBySlug.get(item.slug);
    if (!entry) return;
    const cover = await firstChapterCoverFor(entry);
    if (cover) item.affiche = cover;
  });
  return picked;
}

/** Nouveautés de la bibliothèque de mangas : exclusivement les données locales de la veille. */
export async function getRecentMangaAdditions(limit = 12): Promise<MangaRecommendation[]> {
  const now = Date.now();
  const [entries, chapterDates] = await Promise.all([
    listMangas(),
    (async () => {
      const db = await getDb();
      const docs = await scopedCollection<{ slug: string; lastChapterAddedAt: Date }>(db, COLLECTIONS.mangas, KINDS.mangaScan)
        .aggregate<{ _id: string; lastAdded: Date }>([
          { $match: { lastChapterAddedAt: { $type: "date", $lte: new Date(now) } } },
          { $group: { _id: "$slug", lastAdded: { $max: "$lastChapterAddedAt" } } },
        ]).toArray();
      return new Map(docs.map(doc => [doc._id, doc.lastAdded.getTime()]));
    })().catch(() => new Map<string, number>()),
  ]);
  const recent = recentMangaEntries(entries, chapterDates, Math.max(1, Math.min(30, Math.floor(limit))), now);
  if (!recent.length) return [];
  const slugs = recent.map(({ entry }) => entry.slug);
  const [storedInfo, covers] = await Promise.all([loadStoredInfo(slugs), loadMangaCovers(slugs)]);
  return recent.map(({ entry, activityAt }) => {
    const candidate = candidateFrom(entry, storedInfo.get(entry.slug) ?? null);
    return {
      slug: entry.slug,
      titre: candidate.title,
      affiche: covers[entry.slug] ?? mangaTmdbPoster(candidate.info, entry.affiche),
      fallbackAffiche: mangaTmdbPoster(candidate.info, entry.affiche),
      type: displayType(entry),
      year: candidate.info?.year ?? null,
      score: candidate.rating || null,
      fresh: activityAt >= now - RECENT_WINDOW,
      activityAt,
    };
  });
}
