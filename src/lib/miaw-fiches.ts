/**
 * Complète les métadonnées des fiches du plan Miaw depuis TMDB.
 *
 * Les identifiants du plan sont déjà des identifiants TMDB : on interroge
 * directement le bon film ou la bonne série, sans recherche de titre ambiguë.
 * Les lots portent sur le plan entier pour garder un offset stable pendant le
 * rattrapage, même quand les documents sont écrits dans Mongo.
 */
import type { CatalogueDocument } from "./catalogue-db";
import { catalogueCollection } from "./catalogue-db";
import type { CatalogueEntry } from "./miaw-plan";
import { miawPlanAll, miawPlanCollection } from "./miaw-plan";
import { TMDB_OVERVIEW_FALLBACK, tmdbOverview } from "./tmdb-overview";

/** Entrées du plan sans document détaillé (compatibilité avec les anciens scripts). */
export async function fichesSansDocument(options: { withPlan?: boolean } = {}): Promise<CatalogueEntry[]> {
  const known = new Set<string>();
  for await (const doc of (await catalogueCollection()).find({}, { projection: { id: 1 }, batchSize: 2000 })) {
    if (typeof doc.id === "string") known.add(doc.id);
  }
  const plan = options.withPlan === false
    ? await (await miawPlanCollection()).find({ sort: "all" }).sort({ rank: 1 }).toArray()
    : await miawPlanAll();
  return plan.filter((entry) => !known.has(entry.id));
}

/** Métadonnées TMDB pour un titre dont l'identifiant est connu. */
export async function documentFromPlan(entry: CatalogueEntry): Promise<CatalogueDocument | null> {
  const metadata = await tmdbOverview(entry.mediaType, entry.tmdbId).catch(() => null);
  const affiche = metadata?.affiche
    ?? (entry.posterPath ? `https://image.tmdb.org/t/p/w500${entry.posterPath}` : null);
  const synopsis = metadata?.synopsis ?? "";
  if (
    !synopsis && !metadata?.affiche && !metadata?.banniere && !metadata?.genres.length && !affiche
  ) return null;

  return {
    id: entry.id,
    tmdbId: entry.tmdbId,
    tmdbMatch: true,
    mediaType: entry.mediaType,
    format: entry.mediaType === "movie" ? "movie" : "tv",
    title: entry.title,
    titles: {},
    synopsis: synopsis || TMDB_OVERVIEW_FALLBACK,
    genres: metadata?.genres ?? [],
    year: entry.year,
    startDate: entry.year ? `${entry.year}-01-01` : null,
    rating: entry.voteAverage ?? metadata?.score ?? null,
    tmdbRating: metadata?.score ?? entry.voteAverage ?? null,
    affiche,
    afficheSmall: affiche,
    banniere: metadata?.banniere ?? null,
    seasons: [],
    fromPlan: true,
  } as CatalogueDocument;
}

export async function fillPlanDocuments(options: {
  limit?: number;
  offset?: number;
  onProgress?: (state: { done: number; total: number; written: number; skipped: number }) => void;
} = {}): Promise<{ total: number; written: number; skipped: number; remaining: number }> {
  const plan = await miawPlanAll();
  const entries = [...plan];
  const known = new Set(entries.map((entry) => entry.id));
  const collection = await catalogueCollection();
  const catalogueDocs = await collection.find({ tmdbId: { $gt: 0 } }, {
    projection: { id: 1, tmdbId: 1, title: 1, originalTitle: 1, format: 1, year: 1, startDate: 1, rating: 1, tmdbRating: 1 },
  }).toArray();
  const extras: CatalogueEntry[] = [];
  for (const document of catalogueDocs) {
    const id = typeof document.id === "string" ? document.id : "";
    const tmdbId = Number(document.tmdbId);
    if (!id || known.has(id) || !Number.isFinite(tmdbId) || tmdbId <= 0) continue;
    const format = String(document.format ?? "").toLowerCase();
    const mediaType = id.toLowerCase().startsWith("movie-") || /movie|film/.test(format) ? "movie" : "tv";
    const year = Number(document.year) || Number(String(document.startDate ?? "").slice(0, 4)) || null;
    const rating = Number(document.tmdbRating ?? document.rating);
    extras.push({
      id,
      tmdbId,
      mediaType,
      slug: "",
      title: document.title?.trim() || document.originalTitle?.trim() || "",
      posterPath: null,
      year,
      voteAverage: rating > 0 ? rating : null,
    });
    known.add(id);
  }
  extras.sort((a, b) => a.id.localeCompare(b.id));
  entries.push(...extras);
  const offset = Math.max(0, options.offset ?? 0);
  const slice = options.limit ? entries.slice(offset, offset + options.limit) : entries.slice(offset);
  const ids = slice.map((entry) => entry.id);
  const existing = await collection.find({ id: { $in: ids } }, {
    projection: { id: 1, synopsis: 1, affiche: 1, afficheSmall: 1, banniere: 1, genres: 1, rating: 1, tmdbRating: 1 },
  }).toArray();
  const byId = new Map(existing.map((document) => [document.id, document]));
  let written = 0;
  let skipped = 0;

  let cursor = 0;
  const worker = async () => {
    while (cursor < slice.length) {
      const index = cursor++;
      const entry = slice[index]!;
    const current = byId.get(entry.id);
    const missingSynopsis = !current?.synopsis?.trim() || current.synopsis.trim() === TMDB_OVERVIEW_FALLBACK;
    const missingPoster = !(current?.affiche || current?.afficheSmall);
    if (current && !missingSynopsis && !missingPoster) {
      options.onProgress?.({ done: index + 1, total: slice.length, written, skipped });
      continue;
    }

    const document = await documentFromPlan(entry).catch(() => null);
    if (!document) {
      skipped += 1;
      options.onProgress?.({ done: index + 1, total: slice.length, written, skipped });
      continue;
    }

    // Ne remplace jamais les champs déjà renseignés : TMDB sert de repli.
    const fields: Record<string, unknown> = {
      tmdbId: document.tmdbId,
      tmdbMatch: true,
      mediaType: entry.mediaType,
      updatedAt: new Date(),
    };
    if (!current) {
      Object.assign(fields, document);
    } else {
      if (missingSynopsis && document.synopsis) fields.synopsis = document.synopsis;
      if (missingPoster && document.affiche) {
        fields.affiche = document.affiche;
        fields.afficheSmall = document.afficheSmall ?? document.affiche;
      }
      if (!current.banniere && document.banniere) fields.banniere = document.banniere;
      if ((!current.genres || current.genres.length === 0) && document.genres?.length) fields.genres = document.genres;
      if (!(Number(current.rating ?? current.tmdbRating) > 0) && Number(document.tmdbRating) > 0) {
        fields.tmdbRating = document.tmdbRating;
      }
    }

    const result = await collection.updateOne({ id: entry.id }, { $set: fields }, { upsert: true }).catch(() => null);
    if (result?.acknowledged) written += 1;
    else skipped += 1;
    options.onProgress?.({ done: index + 1, total: slice.length, written, skipped });
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, slice.length) }, () => worker()));

  const remaining = await collection.countDocuments({
    id: { $in: entries.map((entry) => entry.id) },
    $or: [
      { synopsis: { $exists: false } },
      { synopsis: null },
      { synopsis: "" },
      { synopsis: TMDB_OVERVIEW_FALLBACK },
      { $and: [
        { $or: [{ affiche: { $exists: false } }, { affiche: null }, { affiche: "" }] },
        { $or: [{ afficheSmall: { $exists: false } }, { afficheSmall: null }, { afficheSmall: "" }] },
      ] },
    ],
  });
  return { total: slice.length, written, skipped, remaining };
}
