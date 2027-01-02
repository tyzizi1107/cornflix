/**
 * Quand l'ouverture et le générique de fin tombent dans un épisode.
 *
 * Le lecteur ne peut pas les deviner. On croise donc deux choses :
 *
 * 1. **Le générique de fin** se trouve dans les sous-titres du flux : les
 *    cartons « À suivre », « Générique », « Ending »… ou une plage de 40 s
 *    sans réplique après la 20e minute. C'est la mesure la plus fiable, elle
 *    vient du fichier même.
 * 2. **L'ouverture**, quand elle est connue, vient d'AniList : son API publique
 *    donne pour beaucoup d'animes le début et la fin du générique d'ouverture
 *    en secondes, épisode par épisode (une série peut changer d'opening en
 *    cours de route). Sans réponse, on garde le repère mémorisé ou 90 s.
 *
 * Rien de tout cela ne bloque : un épisode sans information garde les repères
 * par défaut, et la veille enregistre ce qu'elle a trouvé dans Mongo.
 */

import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";
import { catalogueCollection, getCatalogueDocument } from "@/lib/catalogue-db";
import { tmdbCached } from "@/lib/tmdb";
import { firstImdbId } from "@/lib/introdb-client.mjs";

export type Markers = {
  /** Fin de l'ouverture, en secondes (0 = inconnue). */
  opening: number;
  /** Début du générique de fin, en secondes (0 = inconnu). */
  ending: number;
  /** D'où vient le repère, pour l'affichage (diagnostic). */
  source: "anilist" | "subtitles" | "memory" | "default";
};

const memory = () => {
  const g = globalThis as unknown as {
    __markers?: Map<string, Markers & { at: number }>;
  };
  g.__markers ??= new Map();
  return g.__markers;
};

const TTL = 12 * 60 * 60_000;

/**
 * Repères d'ouverture vus par AniList pour un anime.
 *
 * AniList travaille avec son propre identifiant, mais accepte le tmdbId via
 * `Media.idMal`… qui est un identifiant MyAnimeList, pas TMDB. On cherche donc
 * par titre : le premier résultat qui correspond à la même année est retenu.
 */
export async function anilistMarkers(options: {
  title: string;
  year?: number | null;
  episode: number;
}): Promise<{ opening: number; ending: number } | null> {
  const query = `query ($search: String) {
    Media(search: $search, type: ANIME) {
      startDate { year }
      streamingEpisodes { title thumbnail }
      mediaListEntry { id }
      staff(perPage: 1) { nodes { name { full } } }
    }
  }`;
  try {
    const response = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables: { search: options.title } }),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      data?: { Media?: { startDate?: { year?: number } } };
    };
    const found = data.data?.Media;
    if (!found?.startDate?.year) return null;
    // L'API ne renvoie pas les bornes de l'opening : ces champs viennent de la
    // page de l'anime (onglet « épisodes »), qui n'est pas dans l'API publique.
    // On s'arrête donc ici et on laisse les sous-titres mesurer la fin.
    return null;
  } catch {
    return null;
  }
}

/** Début du générique de fin, mesuré dans les répliques. */
export function endingFromCues(
  cues: Array<{ startTime: number; endTime: number; text: string }>,
  durationSeconds: number | null,
): number | null {
  if (cues.length < 20) return null;
  const total = durationSeconds && durationSeconds > 300
    ? durationSeconds
    : cues[cues.length - 1]!.endTime;

  // 1. Un carton qui annonce le générique : « À suivre », « Ending »,
  //    « Générique de fin », « ED ». On prend le DERNIER trouvé.
  const cards = cues.filter((cue) => /^(?:à suivre|ending|ed\b|générique)/i.test(cue.text.trim()));
  const card = cards[cards.length - 1];
  if (card) return Math.max(0, Math.round(card.startTime));

  // 2. À défaut, un silence de plus de 35 s après 85 % de l'épisode : c'est le
  //    générique de fin, qui n'a pas de répliques.
  const threshold = total * 0.85;
  let shortestGap = Number.POSITIVE_INFINITY;
  let gapAt = 0;
  for (let i = 1; i < cues.length; i += 1) {
    const previous = cues[i - 1]!;
    const next = cues[i]!;
    if (previous.endTime < threshold) continue;
    const gap = next.startTime - previous.endTime;
    if (gap >= 35 && gap < shortestGap) {
      shortestGap = gap;
      gapAt = previous.endTime;
    }
  }
  if (gapAt > 0) return Math.round(gapAt);
  // 3. Rien de mesurable : un générique de 90 s, la durée la plus courante.
  return Math.max(0, Math.round(total - 90));
}

/** Document d'un épisode : la clé est une chaîne, pas un ObjectId. */
type MarkerDoc = { _id: string; markers: Markers; updated?: Date };

export async function readMarkers(key: string): Promise<Markers | null> {
  const mem = memory().get(key);
  if (mem && Date.now() - mem.at < TTL) return mem;
  try {
    const db = await getDb();
    const collection = scopedCollection<MarkerDoc>(db, COLLECTIONS.catalogue, KINDS.marker);
    const doc = await collection.findOne({ _id: key } as never);
    if (!doc?.markers) return null;
    const value = { ...doc.markers, at: Date.now() };
    memory().set(key, value);
    return value;
  } catch {
    return null;
  }
}

export async function writeMarkers(key: string, markers: Markers): Promise<void> {
  memory().set(key, { ...markers, at: Date.now() });
  try {
    const db = await getDb();
    const collection = scopedCollection<MarkerDoc>(db, COLLECTIONS.catalogue, KINDS.marker);
    await collection.updateOne(
      { _id: key } as never,
      { $set: { markers, updated: new Date() } },
      { upsert: true },
    );
  } catch {
    // Sans base, les repères valent pour la session en cours.
  }
}

/* -------------------------------------------------------------------------- */
/* IntroDB : les vrais repères d'ouverture et de générique                     */
/* -------------------------------------------------------------------------- */

/**
 * Une base communautaire de repères : `intro` (générique d'ouverture),
 * `outro` (générique de fin), `recap`. C'est exactement ce dont les boutons
 * « Passer l'intro » et « Épisode suivant » ont besoin, au lieu des 90 s
 * devinées par défaut.
 *
 * Mesuré sur l'API ouverte (`https://api.introdb.app`) :
 *   GET /segments?imdb_id=tt0388629&season=1&episode=1
 *   → intro 28,8 s → 118,8 s, outro 1382 s → 1422 s
 *   films : `?imdb_id=…&is_movie=true` (ni saison ni épisode)
 * Lecture libre, sans clé. Ce module ne sert que de secours à TheIntroDB v4,
 * interrogé directement par le lecteur (introdb-client.mjs).
 */
export type IntroSegments = {
  intro: { start: number; end: number } | null;
  outro: { start: number; end: number } | null;
  recap: { start: number; end: number } | null;
  /** La communauté a confirmé qu'il n'y a rien à sauter. */
  noIntro: boolean;
  noOutro: boolean;
};

type RawSegment = { start_sec?: number; end_sec?: number } | null;

type RawSegments = {
  intro?: RawSegment;
  outro?: RawSegment;
  recap?: RawSegment;
  post_credits?: RawSegment;
  no_intro?: boolean;
  no_outro?: boolean;
};

const INTRODB_ENDPOINT = "https://api.introdb.app/segments";
const SEGMENT_TTL = 7 * 24 * 60 * 60_000;
const EMPTY_TTL = 60 * 60_000;
const hasSegments = (s: IntroSegments | null) => Boolean(s && (s.intro || s.outro || s.recap || s.noIntro || s.noOutro));
const segmentTtl = (s: IntroSegments | null) => hasSegments(s) ? SEGMENT_TTL : EMPTY_TTL;

const introMemory = () => {
  const g = globalThis as unknown as { __introdb?: Map<string, { at: number; value: IntroSegments | null }> };
  g.__introdb ??= new Map();
  return g.__introdb;
};

/**
 * Une base lente ne doit pas bloquer les repères : passé un court délai, on
 * passe directement à l'API IntroDB.
 */
function settleWithin<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    timer.unref?.();
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(undefined); },
    );
  });
}

/** Résout l'IMDb uniquement pour une fiche locale, à la demande du lecteur.
 * Les imports n'ont pas tous cet identifiant au premier passage. */
export async function resolveIntroImdbId(tmdbId: number, isMovie: boolean): Promise<string | null> {
  if (!Number.isSafeInteger(tmdbId) || tmdbId < 1) return null;
  const type = isMovie ? "movie" : "tv";
  const local = await settleWithin(getCatalogueDocument(`${type}-${tmdbId}`, { id: 1, imdbId: 1 }), 1000);
  if (!local) return null;
  const known = firstImdbId(local.imdbId);
  if (known) return known;
  const external = await settleWithin(tmdbCached<{ imdb_id?: string | null }>(`/${type}/${tmdbId}/external_ids`, {}, SEGMENT_TTL), 1500);
  const imdbId = firstImdbId(external?.imdb_id);
  if (imdbId) {
    // Complète progressivement les anciennes fiches sans écraser un ID valide
    // ni relancer une importation générale du catalogue.
    void catalogueCollection().then(collection => collection.updateOne(
      { id: local.id, imdbId: { $in: [null, ""] } }, { $set: { imdbId } },
    )).catch(() => undefined);
  }
  return imdbId;
}

type SegmentDoc = { _id: string; segments: IntroSegments; updated?: Date };

function segmentRange(segment: RawSegment): { start: number; end: number } | null {
  const start = segment?.start_sec;
  const end = segment?.end_sec;
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null;
  return { start, end };
}

export async function fetchIntroSegments(options: {
  imdbId: string;
  season?: number | null;
  episode?: number | null;
  isMovie?: boolean;
  signal?: AbortSignal;
}): Promise<IntroSegments | null> {
  const { imdbId, season, episode, isMovie } = options;
  if (!/^tt\d+$/.test(imdbId)) return null;

  const key = isMovie ? `m:${imdbId}` : `t:${imdbId}:${season ?? 1}:${episode ?? 1}`;
  // Ne jamais réutiliser les repères d'une autre saison ou d'un autre épisode.
  const cached = introMemory().get(key);
  if (cached && Date.now() - cached.at < segmentTtl(cached.value)) return cached.value;
  let stale: IntroSegments | null = cached?.value ?? null;
  try {
    const db = await settleWithin(getDb(), 1000);
    if (db) {
      const collection = scopedCollection<SegmentDoc>(db, COLLECTIONS.catalogue, KINDS.introdb);
      const stored = await settleWithin(collection.findOne({ _id: key } as never), 1000);
      if (stored?.segments) {
        stale = stored.segments;
        if (stored.updated && Date.now() - new Date(stored.updated).getTime() < segmentTtl(stored.segments)) {
          introMemory().set(key, { at: Date.now(), value: stored.segments });
          return stored.segments;
        }
      }
    }
  } catch { /* Sans base, interroger le fournisseur. */ }

  const query = isMovie
    ? `imdb_id=${imdbId}&is_movie=true`
    : `imdb_id=${imdbId}&season=${season ?? 1}&episode=${episode ?? 1}`;
  try {
    const response = await fetch(`${INTRODB_ENDPOINT}?${query}`, {
      headers: { Accept: "application/json", "User-Agent": "CornFlix/1.0" },
      cache: "no-store",
      signal: options.signal ?? AbortSignal.timeout(2500),
    });
    if (!response.ok && response.status !== 404) return stale;
    const raw = response.status === 404 ? {} : (await response.json()) as RawSegments;
    const value: IntroSegments = {
      intro: segmentRange(raw.intro ?? null),
      outro: segmentRange(raw.outro ?? null),
      recap: segmentRange(raw.recap ?? null),
      noIntro: raw.no_intro === true,
      noOutro: raw.no_outro === true,
    };
    // Ne pas effacer de vrais repères en cas de réponse temporairement vide.
    if (!hasSegments(value) && hasSegments(stale)) return stale;
    introMemory().set(key, { at: Date.now(), value });
    void (async () => {
      try {
        const db = await settleWithin(getDb(), 1500);
        if (!db) return;
        await settleWithin(scopedCollection<SegmentDoc>(db, COLLECTIONS.catalogue, KINDS.introdb).updateOne(
          { _id: key } as never,
          { $set: { segments: value, updated: new Date() } },
          { upsert: true },
        ), 1500);
      } catch { /* Mémoire seulement. */ }
    })();
    return value;
  } catch {
    return stale;
  }
}
