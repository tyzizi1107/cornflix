/**
 * GET /api/recherche/tendances            → tendances complètes, mémorisées
 * GET /api/recherche/tendances?prewarm=1  → lance la préparation en tâche de
 *                                           fond et répond tout de suite
 *
 * « Tendances » : les séries et films animés les mieux notés du plan Miaw,
 * donc de vrais titres lisibles sur le site. Écarter le reste de Miaw est
 * nécessaire — le plan mélange films, séries, documentaires et émissions, et
 * « BRIT Awards » arrivait en tête.
 *
 * Coût : une soixantaine de fiches TMDB (genre + synopsis), mises en cache
 * une semaine dans `tmdbCache`. C'est trop pour une réponse immédiate, d'où
 * deux étages :
 * 1. le calcul est **gardé en mémoire du serveur** (10 minutes) : la première
 *    réponse est complète, les suivantes sont instantanées ;
 * 2. la fenêtre de recherche appelle `?prewarm=1` **au chargement du site** :
 *    quand on l'ouvre, la liste est déjà prête et s'affiche sans attente ;
 * 3. en cas de premier appel à froid, la réponse partielle (le plan et les
 *    tendances en cache disque) est renvoyée sans attendre TMDB.
 */

import { NextResponse } from "next/server";

import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";
import { cataloguePage } from "@/lib/catalogue-plan";
import { hiddenIds } from "@/lib/availability";
import { classifyMediaType } from "@/lib/anime-types";
import { cachedOverview, primeOverviews } from "@/lib/tmdb-overview";
import type { MediaType } from "@/lib/tmdb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export type TrendHit = {
  id: string;
  title: string;
  poster: string | null;
  type: "film" | "serie" | "anime";
  year: number | null;
  score: number | null;
  genres: string[];
  synopsis: string;
  episodes: number | null;
};

/** Assez de fiches pour trouver 5 animés bien notés après filtrage. */
const CANDIDATES = 60;
const TRENDING = 5;
/**
 * Plancher de note : le tri par note fait remonter des fiches à 10/10 avec
 * deux votes (« Oui-Oui », « Où est Charlie ? »). En dessous, ce n'est pas une
 * tendance mais un artefact de note.
 */
const MIN_SCORE = 7;
/** Le plan garde la note de Miaw, pas son nombre de votes : une note élevée
 *  sur deux votes ne veut rien dire, d'où ce plancher et le filtre animation. */
const CACHE_MS = 10 * 60_000;

let cached: { at: number; hits: TrendHit[] } | null = null;
let pendingNow: Promise<TrendHit[]> | null = null;

function parseId(id: string): { mediaType: MediaType; tmdbId: number } | null {
  const match = /^(tv|movie)-(\d+)$/.exec(id);
  if (!match) return null;
  return { mediaType: match[1] as MediaType, tmdbId: Number(match[2]) };
}

/** Retire les fiches dont la vérification a conclu « aucune source ». */
async function availableHits(hits: TrendHit[]): Promise<TrendHit[]> {
  if (hits.length === 0) return hits;
  const hidden = await hiddenIds(hits.map((hit) => hit.id));
  if (hidden.size === 0) return hits;
  return hits.filter((hit) => !hidden.has(hit.id));
}

/** Les candidates (plan Miaw), sans TMDB : rapide. */
async function candidates() {
  const page = await cataloguePage({ sort: "note", pageSize: CANDIDATES, page: 1 });
  return page.items;
}

/** Construit la liste complète (attend TMDB). */
async function buildTrends(): Promise<TrendHit[]> {
  const items = await candidates();
  await primeOverviews(
    items
      .map((item) => parseId(item.id))
      .filter((parsed): parsed is { mediaType: MediaType; tmdbId: number } => parsed !== null),
  );
  const enriched: TrendHit[] = items.map((item) => {
    const parsed = parseId(item.id);
    const overview = parsed ? cachedOverview(parsed.mediaType, parsed.tmdbId) : null;
    return {
      id: item.id,
      title: item.titre,
      poster: item.affiche ?? null,
      type: parsed ? classifyMediaType(parsed.mediaType, overview?.genres) : "serie",
      year: /^\d{4}/.test(item.date ?? "") ? Number(item.date.slice(0, 4)) : null,
      score: Number(item.score) > 0 ? Number(item.score) : null,
      genres: overview?.genres ?? [],
      synopsis: overview?.synopsis ?? "",
      episodes: null,
    };
  });

  // Animation d'abord (les tendances d'un site d'animés), puis les autres si
  // le catalogue n'en a pas assez.
  const isAnimated = (hit: TrendHit) => hit.genres.some((genre) => /animation|anime|animé/i.test(genre));
  const solid = enriched.filter((hit) => (hit.score ?? 0) >= MIN_SCORE);
  const ordered = [...solid.filter(isAnimated), ...solid.filter((hit) => !isAnimated(hit))];
  return ordered.slice(0, TRENDING);
}

/** Réponse immédiate : ce qui est déjà connu, sans attendre TMDB. */
async function fastTrends(): Promise<TrendHit[]> {
  const items = await candidates();
  const ready: TrendHit[] = [];
  for (const item of items) {
    const parsed = parseId(item.id);
    const overview = parsed ? cachedOverview(parsed.mediaType, parsed.tmdbId) : null;
    if (!overview) continue;
    ready.push({
      id: item.id,
      title: item.titre,
      poster: item.affiche ?? null,
      type: parsed ? classifyMediaType(parsed.mediaType, overview?.genres) : "serie",
      year: /^\d{4}/.test(item.date ?? "") ? Number(item.date.slice(0, 4)) : null,
      score: Number(item.score) > 0 ? Number(item.score) : null,
      genres: overview.genres,
      synopsis: overview.synopsis,
      episodes: null,
    });
  }
  const isAnimated = (hit: TrendHit) => hit.genres.some((genre) => /animation|anime|animé/i.test(genre));
  const solid = ready.filter((hit) => (hit.score ?? 0) >= MIN_SCORE);
  const ordered = [...solid.filter(isAnimated), ...solid.filter((hit) => !isAnimated(hit))];
  return ordered.slice(0, TRENDING);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const cacheHeaders = url.searchParams.get("prewarm") === "1" || url.searchParams.get("mode") === "counts"
    ? { "Cache-Control": "no-store" }
    : { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" };

  // Le catalogue peut récupérer les compteurs afin que son tri « Popularité »
  // reflète les fiches réellement ouvertes depuis une recherche.
  if (url.searchParams.get("mode") === "counts") {
    try {
      const docs = await scopedCollection(await getDb(), COLLECTIONS.catalogue, KINDS.searchPopularity)
        .find({}, { projection: { _id: 0, id: 1, count: 1 } })
        .sort({ count: -1 })
        .limit(500)
        .toArray();
      return NextResponse.json({ counts: Object.fromEntries(docs.map((doc) => [String(doc.id), Number(doc.count) || 0])) }, { headers: cacheHeaders });
    } catch {
      return NextResponse.json({ counts: {} }, { headers: cacheHeaders });
    }
  }

  // Les clics sur des résultats de recherche fournissent les vraies tendances.
  // Au premier lancement, on conserve le remplissage éditorial de secours.
  if (url.searchParams.get("prewarm") !== "1") {
    try {
      const docs = await scopedCollection(await getDb(), COLLECTIONS.catalogue, KINDS.searchPopularity)
        .find({}, { projection: { _id: 0, id: 1, title: 1, poster: 1, type: 1, year: 1, genres: 1, count: 1 } })
        .sort({ count: -1, updatedAt: -1 })
        .limit(TRENDING)
        .toArray();
      const tracked: TrendHit[] = docs.flatMap((doc) => {
        if (typeof doc.id !== "string" || typeof doc.title !== "string") return [];
        const type = doc.type === "film" || doc.type === "anime" ? doc.type : "serie";
        return [{
          id: doc.id,
          title: doc.title,
          poster: typeof doc.poster === "string" ? doc.poster : null,
          type,
          year: Number.isFinite(Number(doc.year)) ? Number(doc.year) : null,
          score: null,
          genres: Array.isArray(doc.genres) ? doc.genres.filter((value): value is string => typeof value === "string") : [],
          synopsis: "",
          episodes: null,
        }];
      });
      if (tracked.length > 0) return NextResponse.json({ hits: await availableHits(tracked), tracked: true }, { headers: cacheHeaders });
    } catch {
      // La base peut être indisponible en développement : repli sur le catalogue.
    }
  }

  // Préparation en tâche de fond, demandée au chargement du site : la fenêtre
  // de recherche trouve la liste prête au lieu de l'attendre.
  if (url.searchParams.get("prewarm") === "1") {
    if (!cached && !pendingNow) {
      pendingNow = buildTrends()
        .then((hits) => {
          cached = { at: Date.now(), hits };
          return hits;
        })
        .catch(() => [])
        .finally(() => {
          pendingNow = null;
        });
    }
    return NextResponse.json({ warming: true, hits: await availableHits(cached?.hits ?? []) }, { headers: cacheHeaders });
  }

  if (cached && Date.now() - cached.at < CACHE_MS) {
    return NextResponse.json({ hits: await availableHits(cached.hits), cached: true }, { headers: cacheHeaders });
  }

  // Premier appel à froid : on répond vite avec ce qui est connu.
  const quick = await fastTrends();
  if (quick.length >= TRENDING) {
    cached = { at: Date.now(), hits: quick };
    return NextResponse.json({ hits: await availableHits(quick), fast: true }, { headers: cacheHeaders });
  }

  if (pendingNow) {
    const hits = await pendingNow;
    return NextResponse.json({ hits: await availableHits(hits.length > 0 ? hits : quick) }, { headers: cacheHeaders });
  }
  pendingNow = buildTrends()
    .then((hits) => {
      cached = { at: Date.now(), hits };
      return hits;
    })
    .finally(() => {
      pendingNow = null;
    });
  const hits = await pendingNow;
  return NextResponse.json({ hits: await availableHits(hits.length > 0 ? hits : quick) }, { headers: cacheHeaders });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as Partial<TrendHit> | null;
  if (!body || typeof body.id !== "string" || !/^(tv|movie)-\d+$/.test(body.id) || typeof body.title !== "string") {
    return NextResponse.json({ error: "Résultat de recherche invalide." }, { status: 400 });
  }
  try {
    await scopedCollection(await getDb(), COLLECTIONS.catalogue, KINDS.searchPopularity).updateOne(
      { id: body.id },
      {
        $set: {
          title: body.title.slice(0, 180),
          poster: typeof body.poster === "string" ? body.poster.slice(0, 500) : null,
          type: body.type === "film" || body.type === "anime" ? body.type : "serie",
          year: Number.isFinite(Number(body.year)) ? Number(body.year) : null,
          genres: Array.isArray(body.genres) ? body.genres.filter((value): value is string => typeof value === "string").slice(0, 8) : [],
          updatedAt: new Date(),
        },
        $inc: { count: 1 },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true },
    );
    cached = null;
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Compteur indisponible." }, { status: 503 });
  }
}
