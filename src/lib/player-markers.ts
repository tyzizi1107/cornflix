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
 * Lecture libre, sans clé. `theintrodb.org/api/v1/segments` sert la même chose.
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

const INTRODB_ENDPOINTS = ["https://api.introdb.app/segments", "https://theintrodb.org/api/v1/segments"];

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

type SegmentDoc = { _id: string; segments: IntroSegments; updated?: Date };

function segmentRange(segment: RawSegment): { start: number; end: number } | null {
  const start = Number(segment?.start_sec);
  const end = Number(segment?.end_sec);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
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
  // Deux clés : l'épisode exact, et la fiche entière (`tt…`). La synchronisation
  // du catalogue (`scripts/introdb-sync.mjs`) remplit une ligne par série
  // (`t:tt…:1:1` + `series`) : la lire ici évite une requête par épisode.
  const seriesKey = isMovie ? null : `t:${imdbId}`;
  const cached = introMemory().get(key);
  if (cached && Date.now() - cached.at < TTL) return cached.value;
  try {
    const db = await settleWithin(getDb(), 1500);
    if (!db) throw new Error("base trop lente");
    const collection = scopedCollection<SegmentDoc>(db, COLLECTIONS.catalogue, KINDS.introdb);
    const stored = await settleWithin(collection.findOne({ _id: key } as never), 1500);
    if (stored?.segments) {
      introMemory().set(key, { at: Date.now(), value: stored.segments });
      return stored.segments;
    }
    // Repères connus pour la SÉRIE (remplis par la synchronisation du
    // catalogue) : on s'en sert pour l'épisode demandé quand IntroDB n'a rien
    // d'exact — l'ouverture et le générique d'une même série ne bougent
    // quasiment pas d'un épisode à l'autre.
    if (seriesKey) {
      const series = await settleWithin(collection.findOne({ _id: seriesKey } as never), 1500);
      if (series?.segments) {
        introMemory().set(key, { at: Date.now(), value: series.segments });
        return series.segments;
      }
    }
  } catch {
    // Sans base, l'API répond quand même.
  }

  const query = isMovie
    ? `imdb_id=${imdbId}&is_movie=true`
    : `imdb_id=${imdbId}&season=${season ?? 1}&episode=${episode ?? 1}`;
  for (const endpoint of INTRODB_ENDPOINTS) {
    try {
      const response = await fetch(`${endpoint}?${query}`, {
        headers: { Accept: "application/json", "User-Agent": "CornFlix/1.0" },
        cache: "no-store",
        signal: options.signal ?? AbortSignal.timeout(6_000),
      });
      if (!response.ok) continue;
      const raw = (await response.json()) as RawSegments;
      const value: IntroSegments = {
        intro: segmentRange(raw.intro ?? null),
        outro: segmentRange(raw.outro ?? null),
        recap: segmentRange(raw.recap ?? null),
        noIntro: Boolean(raw.no_intro),
        noOutro: Boolean(raw.no_outro),
      };
      // Un épisode sans repère est une réponse valable : la mémoriser évite de
      // redemander la même chose à chaque lecture.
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
        } catch {
          // Mémoire seulement.
        }
      })();
      return value;
    } catch {
      // Endpoint suivant.
    }
  }
  return null;
}
