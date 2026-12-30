import { getDb, COLLECTIONS, KINDS, scopedCollection } from "./mongodb";
import { catalogueCollection, loadCatalogueExclusions, summaryFromDocument, withCatalogueVisibility, type CatalogueDocument } from "./catalogue-db";
import { hiddenIds } from "./availability";
import { listMangas, registerRecentMangas } from "./mangas";
import type { MangaRecommendation } from "./manga-recommendations";
import type { AnimeSummary } from "./anime-types";
import { importRecentVideoMetadata } from "./catalogue-import";
import { mixVisibleAdditions, mergeRecentFeeds, readAnimeSamaRecent, readMiawRecent, updateRecentFeed, type DetectedEntry, type LiveSource, type LiveVideo } from "./live-additions-parser.mjs";
import type { SourceEntry } from "./catalogue-import-parsers.mjs";

export type LiveAddition = { kind: "video"; item: AnimeSummary } | { kind: "manga"; item: MangaRecommendation };
type Feeds = Record<LiveSource, DetectedEntry[]>;
type StateDoc = { _id: string; feeds: Feeds; checkedAt: Partial<Record<LiveSource, number>> };
type Result = { items: LiveAddition[]; checkedAt: Partial<Record<LiveSource, number>> };
type Memory = {
  feeds: Feeds; checkedAt: StateDoc["checkedAt"]; initialized?: Promise<void>;
  due: Partial<Record<LiveSource, number>>; pending?: Promise<Result>; result?: Result; resultAt?: number;
};
const SOURCE_URLS = { "anime-sama": "https://anime-sama.tv/", miaw: "https://miaw.tv/" };
const REFRESH = 60_000;
const STORE_ID = "live-home-additions-v1";
const globalCache = globalThis as typeof globalThis & {
  __cornflixLiveAdditions?: Memory;
  __cornflixLiveAdditionsTimer?: ReturnType<typeof setInterval>;
};
function memory() {
  return globalCache.__cornflixLiveAdditions ??= { feeds: { "anime-sama": [], miaw: [] }, checkedAt: {}, due: {} };
}

async function restore(mem: Memory) {
  try {
    const db = await getDb();
    const stored = await scopedCollection<StateDoc>(db, COLLECTIONS.accueil, KINDS.veille).findOne({ _id: STORE_ID });
    if (stored?.feeds) {
      for (const source of Object.keys(SOURCE_URLS) as LiveSource[]) {
        if (Array.isArray(stored.feeds[source])) mem.feeds[source] = stored.feeds[source];
        if (stored.checkedAt?.[source]) {
          mem.checkedAt[source] = stored.checkedAt[source];
          mem.due[source] = Math.min(Date.now() + REFRESH, stored.checkedAt[source]! + REFRESH);
        }
      }
    }
  } catch { /* La base lente ne doit pas rendre le rail indisponible. */ }
}

async function refreshSource(source: LiveSource, mem: Memory) {
  if ((mem.due[source] ?? 0) > Date.now()) return false;
  mem.due[source] = Date.now() + REFRESH;
  try {
    const response = await fetch(SOURCE_URLS[source], {
      headers: { Accept: "text/html", "User-Agent": "CornFlixCatalogue/1.0 (metadata catalogue)" },
      cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) {
      if (response.status === 403 || response.status === 429) {
        const retry = response.headers.get("retry-after");
        const ms = retry ? (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : 0;
        mem.due[source] = Date.now() + Math.max(15 * REFRESH, Number.isFinite(ms) ? ms : 0);
      }
      return false;
    }
    if (new URL(response.url || SOURCE_URLS[source]).origin !== new URL(SOURCE_URLS[source]).origin) return false;
    const html = await response.text();
    const incoming = source === "miaw" ? readMiawRecent(html) : readAnimeSamaRecent(html);
    if (!incoming?.length) return false; // Ne pas effacer un rail lors d'un blocage.
    const now = Date.now();
    mem.feeds[source] = updateRecentFeed(mem.feeds[source], incoming, now);
    mem.checkedAt[source] = now;
    return true;
  } catch { return false; }
}

const canonicalId = (row: LiveVideo) => row.tmdbId ? `${row.mediaType}-${row.tmdbId}` : null;

/** Les cartes pointent exclusivement vers des fiches locales vérifiées. */
async function resolveFeed(mem: Memory): Promise<Result> {
  const feed = mergeRecentFeeds(mem.feeds["anime-sama"], mem.feeds.miaw);
  if (!feed.length) return { items: [], checkedAt: { ...mem.checkedAt } };
  const videos = feed.filter((entry): entry is DetectedEntry & LiveVideo => entry.kind === "video");
  const mangaCards = feed.filter(entry => entry.kind === "manga");
  const exclusions = await loadCatalogueExclusions();
  const col = await catalogueCollection();
  const projection = { seasons: 0, miawSeasons: 0, franimeSeasons: 0, cast: 0 };
  const queryDocs = (rows: LiveVideo[]) => col.find(withCatalogueVisibility({
    mergedInto: { $exists: false }, $or: [
      { id: { $in: rows.map(canonicalId).filter(Boolean) } },
      { miawSlug: { $in: rows.filter(row => row.source === "miaw").map(row => row.slug) } },
      { animeSamaSlug: { $in: rows.filter(row => row.source === "anime-sama").map(row => row.slug) } },
    ],
  }, exclusions), { projection }).toArray();
  const byId = new Map<string, CatalogueDocument>();
  const bySlug = new Map<string, CatalogueDocument>();
  const remember = (docs: CatalogueDocument[]) => {
    for (const doc of docs) {
      byId.set(doc.id, doc);
      const media = doc.mediaType === "movie" || doc.id.startsWith("movie-") ? "movie" : "tv";
      if (doc.miawSlug) bySlug.set(`miaw:${media}:${doc.miawSlug}`, doc);
      if (doc.animeSamaSlug) bySlug.set(`anime-sama:${media}:${doc.animeSamaSlug}`, doc);
    }
  };
  remember(await queryDocs(videos));
  const docFor = (row: LiveVideo) => byId.get(canonicalId(row) ?? "") ?? bySlug.get(`${row.source}:${row.mediaType}:${row.slug}`);
  const missing = videos.filter(row => !docFor(row) && !exclusions.slugs.includes(row.slug) && !exclusions.ids.includes(canonicalId(row) ?? "") && !(row.tmdbId && exclusions.tmdbIds.includes(row.tmdbId)));
  // Import ciblé des nouvelles fiches avant d'afficher le rail : la fiche est
  // écrite dans le catalogue et MongoDB en même temps qu'elle apparaît.
  if (missing.length) {
    const importRows: SourceEntry[] = missing.map(row => ({
      source: row.source, slug: row.slug, title: row.title, titleKnown: true, year: row.year,
      mediaType: row.mediaType, tmdbId: row.tmdbId,
      ...(row.detectedAt ? { sourceActivityAt: new Date(row.detectedAt) } : {}),
    }));
    await importRecentVideoMetadata(importRows).catch(() => undefined);
    remember(await queryDocs(missing));
  }
  const hidden = await hiddenIds([...byId.keys()]);
  let mangas = mangaCards.length ? await listMangas().catch(() => []) : [];
  if (mangas.length && mangaCards.some(card => !mangas.some(m => m.slug === card.slug))) {
    // Ces cartes sont explicitement signalées comme œuvres scannées.
    mangas = await registerRecentMangas(mangaCards).catch(() => mangas);
  }
  const mangaBySlug = new Map(mangas.map(entry => [entry.slug, entry]));
  const seen = new Set<string>();
  const visible: Array<{ source: LiveSource; detectedAt: number; addition: LiveAddition }> = [];
  for (const row of feed) {
    if (row.kind === "video") {
      const doc = docFor(row);
      if (!doc || hidden.has(doc.id) || seen.has(`video:${doc.id}`)) continue;
      seen.add(`video:${doc.id}`);
      const summary = summaryFromDocument(doc);
      visible.push({ source: row.source, detectedAt: row.detectedAt, addition: { kind: "video", item: { ...summary, id: doc.id, affiche: summary.affiche || row.poster, ...(row.detectedAt ? { sourceUpdatedAt: row.detectedAt } : {}) } } });
    } else {
      const entry = mangaBySlug.get(row.slug);
      if (!entry || seen.has(`manga:${row.slug}`)) continue;
      seen.add(`manga:${row.slug}`);
      visible.push({ source: row.source, detectedAt: row.detectedAt, addition: { kind: "manga", item: {
        slug: entry.slug, titre: entry.titre, affiche: entry.affiche || row.poster,
        type: [row.mangaType, ...[...new Set(entry.variants.flatMap(v => v.langs.map(l => l.label)))].slice(0, 2)].join(" · "),
        year: entry.info?.year ?? null, score: entry.info?.score ?? null, fresh: true,
        ...(row.detectedAt ? { activityAt: row.detectedAt } : {}),
      } } });
    }
  }
  const items = mixVisibleAdditions(visible).map(row => row.addition);
  return { items, checkedAt: { ...mem.checkedAt } };
}

export async function getLiveRecentAdditions(): Promise<Result> {
  // Vérifie Miaw et Anime-Sama en arrière-plan, même sans visiteur, pour que
  // le rail « Ajoutés récemment » soit déjà à jour (VEILLE_MINUTES, 10 min).
  if (!globalCache.__cornflixLiveAdditionsTimer) {
    const minutes = Number.parseInt(process.env.VEILLE_MINUTES ?? "10", 10);
    const intervalMs = (Number.isFinite(minutes) && minutes > 0 ? minutes : 10) * 60_000;
    const timer = setInterval(() => { void getLiveRecentAdditions().catch(() => undefined); }, intervalMs);
    timer.unref?.();
    globalCache.__cornflixLiveAdditionsTimer = timer;
  }
  const mem = memory();
  if (mem.result && Date.now() - (mem.resultAt ?? 0) < REFRESH - 1000) return mem.result;
  if (mem.pending) return mem.pending;
  mem.pending = (async () => {
    await (mem.initialized ??= restore(mem));
    const updated = await Promise.all((Object.keys(SOURCE_URLS) as LiveSource[]).map(source => refreshSource(source, mem)));
    if (updated.some(Boolean)) {
      // Conserver les derniers rails valides sur redémarrage, sans bloquer la réponse.
      void getDb().then(db => scopedCollection<StateDoc>(db, COLLECTIONS.accueil, KINDS.veille).updateOne(
        { _id: STORE_ID }, { $set: { feeds: mem.feeds, checkedAt: mem.checkedAt } }, { upsert: true },
      )).catch(() => undefined);
    }
    const result = await resolveFeed(mem);
    mem.result = result;
    mem.resultAt = Date.now();
    return mem.result;
  })().catch(() => mem.result ?? { items: [], checkedAt: { ...mem.checkedAt } }).finally(() => { mem.pending = undefined; });
  return mem.pending;
}
