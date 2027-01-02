import { getDb, COLLECTIONS, KINDS, scopedCollection } from "./mongodb";
import { catalogueCollection, loadCatalogueExclusions, summaryFromDocument, withCatalogueVisibility, type CatalogueDocument } from "./catalogue-db";
import { hiddenIds } from "./availability";
import { listMangas, registerRecentMangas } from "./mangas";
import type { MangaRecommendation } from "./manga-recommendations";
import type { MangaEntry } from "./mangas-types";
import { contentRequests } from "./content-requests";
import { findExistingCatalogueItem } from "./catalogue-check";
import type { AnimeSummary } from "./anime-types";
import { importRecentVideoMetadata } from "./catalogue-import";
import { activityTimestamp } from "./catalogue-recency.mjs";
import { mergeRecentFeeds, orderRecentAdditions, readAnimeSamaRecent, readMiawRecent, updateRecentFeed, type DetectedEntry, type LiveSource, type LiveVideo } from "./live-additions-parser.mjs";
import type { SourceEntry } from "./catalogue-import-parsers.mjs";

export type LiveAddition = { kind: "video"; item: AnimeSummary } | { kind: "manga"; item: MangaRecommendation };
export type CuratedAdditionEntry = { source: "admin" | "demande"; detectedAt: number; addition: LiveAddition };
type Feeds = Record<LiveSource, DetectedEntry[]>;
type StateDoc = { _id: string; feeds: Feeds; checkedAt: Partial<Record<LiveSource, number>> };
type Result = { items: LiveAddition[]; checkedAt: Partial<Record<LiveSource, number>> };
type Memory = {
  feeds: Feeds; checkedAt: StateDoc["checkedAt"]; initialized?: Promise<void>;
  due: Partial<Record<LiveSource, number>>; pending?: Promise<Result>; result?: Result; resultAt?: number; revision?: number;
};
const SOURCE_URLS = { "anime-sama": "https://anime-sama.tv/", miaw: "https://miaw.tv/" };
const REFRESH = 60_000;
const STORE_ID = "live-home-additions-v1";
const RECENT_ADDITIONS_LIMIT = 16;
const DESSINANIME_RECENT_LIMIT = 12;
const DESSINANIME_RECENT_SCAN = 24;
const globalCache = globalThis as typeof globalThis & {
  __cornflixLiveAdditions?: Memory;
  __cornflixLiveAdditionsTimer?: ReturnType<typeof setInterval>;
};
function memory() {
  return globalCache.__cornflixLiveAdditions ??= { feeds: { "anime-sama": [], miaw: [] }, checkedAt: {}, due: {}, revision: 0 };
}

/** Force le prochain chargement du rail à relire les ajouts manuels et les demandes acceptées. */
export function clearLiveAdditionsCache(): void {
  const mem = globalCache.__cornflixLiveAdditions;
  if (!mem) return;
  mem.result = undefined;
  mem.resultAt = 0;
  mem.revision = (mem.revision ?? 0) + 1;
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

function mangaDisplayType(entry: MangaEntry) {
  const webcomic = entry.variants.some(variant => /web[ _-]?comic/i.test(`${variant.key} ${variant.label}`));
  const webtoon = entry.variants.some(variant => /webtoon/i.test(`${variant.key} ${variant.label}`));
  return webcomic ? "Webcomic" : webtoon ? "Webtoon" : "Scan";
}

/** Fiches ajoutées manuellement par l'admin et demandes acceptées des membres. */
export async function getCuratedAdditions(): Promise<CuratedAdditionEntry[]> {
  const rows: CuratedAdditionEntry[] = [];
  const keys = new Set<string>();
  const add = (row: CuratedAdditionEntry) => {
    const key = row.addition.kind === "video" ? `video:${row.addition.item.id}` : `manga:${row.addition.item.slug}`;
    if (keys.has(key)) return;
    keys.add(key);
    rows.push(row);
  };
  try {
    const col = await catalogueCollection();
    const exclusions = await loadCatalogueExclusions();
    const projection = { seasons: 0, miawSeasons: 0, franimeSeasons: 0, cast: 0 };

    const adminDocs = await col.find(withCatalogueVisibility({
      mergedInto: { $exists: false },
      sources: "manual-tmdb",
    }, exclusions), { projection }).sort({ createdAt: -1, sourceActivityAt: -1 }).limit(8).toArray().catch(() => []);
    const adminHidden = await hiddenIds(adminDocs.map(doc => doc.id));
    for (const doc of adminDocs) {
      if (adminHidden.has(doc.id)) continue;
      // Date réelle d'ajout à CornFlix (pas la date d'activité de la source).
      const detectedAt = activityTimestamp(doc.createdAt) || activityTimestamp(doc.sourceActivityAt);
      const summary = summaryFromDocument(doc);
      add({
        source: "admin",
        detectedAt,
        addition: { kind: "video", item: { ...summary, ...(detectedAt ? { sourceUpdatedAt: detectedAt } : {}) } },
      });
    }

    const requests = await contentRequests()
      .then(collection => collection.find({ status: "accepted" }).sort({ handledAt: -1, updatedAt: -1 }).limit(8).toArray())
      .catch(() => []);
    if (!requests.length) return rows;

    const matches = await Promise.all(requests.map(async (doc) => ({
      doc,
      match: await findExistingCatalogueItem({
        title: doc.title,
        type: doc.type,
        tmdbId: doc.tmdbId ?? null,
        tmdbMediaType: doc.tmdbMediaType ?? null,
        // Évite de reconstruire tout l'index des titres pour une demande déjà
        // identifiée par TMDB (souvent absente ou exclue du catalogue).
        exactOnly: Boolean(doc.tmdbId && doc.tmdbMediaType),
      }).catch(() => null),
    })));
    const videoMatches = matches.filter(entry => entry.match && !entry.match.id.startsWith("manga:"));
    const videoDocs = videoMatches.length
      ? await col.find(withCatalogueVisibility({
          mergedInto: { $exists: false },
          id: { $in: videoMatches.map(entry => entry.match!.id) },
        }, exclusions), { projection }).toArray().catch(() => [])
      : [];
    const videoById = new Map(videoDocs.map(doc => [doc.id, doc]));
    const hidden = await hiddenIds(videoDocs.map(doc => doc.id));
    let mangas: MangaEntry[] | null = null;

    for (const { doc, match } of matches) {
      if (!match) continue;
      const detectedAt = activityTimestamp(doc.handledAt ?? doc.updatedAt ?? doc.createdAt);
      if (match.id.startsWith("manga:")) {
        const slug = match.id.slice("manga:".length);
        mangas ??= await listMangas().catch((): MangaEntry[] => []);
        const entry = mangas.find(item => item.slug === slug);
        if (!entry) continue;
        add({
          source: "demande",
          detectedAt,
          addition: { kind: "manga", item: {
            slug: entry.slug,
            titre: entry.titre,
            affiche: entry.affiche ?? null,
            type: mangaDisplayType(entry),
            year: entry.info?.year ?? null,
            score: entry.info?.score ?? null,
            fresh: true,
            ...(detectedAt ? { activityAt: detectedAt } : {}),
          } },
        });
        continue;
      }
      const catalogueDoc = videoById.get(match.id);
      if (!catalogueDoc || hidden.has(catalogueDoc.id)) continue;
      const summary = summaryFromDocument(catalogueDoc);
      add({
        source: "demande",
        detectedAt,
        addition: { kind: "video", item: { ...summary, ...(detectedAt ? { sourceUpdatedAt: detectedAt } : {}) } },
      });
    }
  } catch { /* Une base lente ne doit pas bloquer le rail. */ }
  return rows;
}

/** Les cartes pointent exclusivement vers des fiches locales vérifiées. */
async function resolveFeed(mem: Memory): Promise<Result> {
  const feed = mergeRecentFeeds(mem.feeds["anime-sama"], mem.feeds.miaw);
  const videos = feed.filter((entry): entry is DetectedEntry & LiveVideo => entry.kind === "video");
  const mangaCards = feed.filter(entry => entry.kind === "manga");
  const exclusions = await loadCatalogueExclusions();
  const col = await catalogueCollection();
  const projection = { seasons: 0, miawSeasons: 0, franimeSeasons: 0, cast: 0 };
  const queryDocs = (rows: LiveVideo[]) => rows.length ? col.find(withCatalogueVisibility({
    mergedInto: { $exists: false }, $or: [
      { id: { $in: rows.map(canonicalId).filter(Boolean) } },
      { miawSlug: { $in: rows.filter(row => row.source === "miaw").map(row => row.slug) } },
      { animeSamaSlug: { $in: rows.filter(row => row.source === "anime-sama").map(row => row.slug) } },
    ],
  }, exclusions), { projection }).toArray() : Promise.resolve([]);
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
  // DessinAnime n'a pas de liste publique accessible sans captcha : ses dates
  // de sitemap (`sourceActivityAt`) donnent les derniers ajouts et mises à jour.
  const dessinDocs = await col.find(withCatalogueVisibility({
    mergedInto: { $exists: false },
    dessinAnimeSlug: { $type: "string", $ne: "" },
    sourceActivityAt: { $exists: true },
  }, exclusions), { projection }).sort({ createdAt: -1, sourceActivityAt: -1 }).limit(DESSINANIME_RECENT_SCAN).toArray();
  const hidden = await hiddenIds([...byId.keys(), ...dessinDocs.map(doc => doc.id)]);
  let mangas = mangaCards.length ? await listMangas().catch(() => []) : [];
  if (mangas.length && mangaCards.some(card => !mangas.some(m => m.slug === card.slug))) {
    // Ces cartes sont explicitement signalées comme œuvres scannées.
    mangas = await registerRecentMangas(mangaCards).catch(() => mangas);
  }
  const mangaBySlug = new Map(mangas.map(entry => [entry.slug, entry]));
  const seen = new Set<string>();
  const visible: Array<{ source: string; detectedAt: number; addition: LiveAddition }> = [];
  for (const row of feed) {
    if (row.kind === "video") {
      const doc = docFor(row);
      if (!doc || hidden.has(doc.id) || seen.has(`video:${doc.id}`)) continue;
      seen.add(`video:${doc.id}`);
      const summary = summaryFromDocument(doc);
      // Date d'ajout de la fiche à CornFlix ; la détection de la source sert de secours.
      const detectedAt = activityTimestamp(doc.createdAt) || row.detectedAt;
      visible.push({ source: row.source, detectedAt, addition: { kind: "video", item: { ...summary, id: doc.id, affiche: summary.affiche || row.poster, ...(detectedAt ? { sourceUpdatedAt: detectedAt } : {}) } } });
    } else {
      const entry = mangaBySlug.get(row.slug);
      if (!entry || seen.has(`manga:${row.slug}`)) continue;
      seen.add(`manga:${row.slug}`);
      visible.push({ source: row.source, detectedAt: row.detectedAt, addition: { kind: "manga", item: {
        slug: entry.slug, titre: entry.titre, affiche: entry.affiche || row.poster,
        type: row.mangaType,
        year: entry.info?.year ?? null, score: entry.info?.score ?? null, fresh: true,
        ...(row.detectedAt ? { activityAt: row.detectedAt } : {}),
      } } });
    }
  }
  let dessinCount = 0;
  for (const doc of dessinDocs) {
    if (dessinCount >= DESSINANIME_RECENT_LIMIT) break;
    if (hidden.has(doc.id) || seen.has(`video:${doc.id}`)) continue;
    const detectedAt = activityTimestamp(doc.createdAt) || activityTimestamp(doc.sourceActivityAt);
    if (!detectedAt) continue;
    seen.add(`video:${doc.id}`);
    dessinCount++;
    const summary = summaryFromDocument(doc);
    visible.push({ source: "dessinanime", detectedAt, addition: { kind: "video", item: { ...summary, id: doc.id, sourceUpdatedAt: detectedAt } } });
  }
  const curated = (await getCuratedAdditions().catch(() => [])).filter(entry => {
    const key = entry.addition.kind === "video" ? `video:${entry.addition.item.id}` : `manga:${entry.addition.item.slug}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const items = orderRecentAdditions([...curated, ...visible], RECENT_ADDITIONS_LIMIT).map(row => row.addition);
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
  const revision = mem.revision ?? 0;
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
    if ((mem.revision ?? 0) === revision) {
      mem.result = result;
      mem.resultAt = Date.now();
    }
    return result;
  })().catch(() => mem.result ?? { items: [], checkedAt: { ...mem.checkedAt } }).finally(() => { mem.pending = undefined; });
  return mem.pending;
}
