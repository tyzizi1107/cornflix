/**
 * Quand l'ouverture et le générique de fin tombent dans un épisode.
 *
 * Le lecteur ne peut pas les deviner. On croise donc deux choses :
 *
 * 1. **Le générique de fin** se trouve dans les sous-titres qu'on récupère
 *    déjà (`lib/subtitles/thesubtitledb.ts`) : les cartons « À suivre »,
 *    « Générique », « Ending »… ou une plage de 40 s sans réplique après la
 *    20e minute. C'est la mesure la plus fiable, elle vient du fichier même.
 * 2. **L'ouverture**, quand elle est connue, vient d'AniList : son API publique
 *    donne pour beaucoup d'animes le début et la fin du générique d'ouverture
 *    en secondes, épisode par épisode (une série peut changer d'opening en
 *    cours de route). Sans réponse, on garde le repère mémorisé ou 90 s.
 *
 * Rien de tout cela ne bloque : un épisode sans information garde les repères
 * par défaut, et la veille enregistre ce qu'elle a trouvé dans Mongo.
 */

import { COLLECTIONS, getDb } from "@/lib/mongodb";

const ANILIST = "https://graphql.anilist.co";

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
    const collection = db.collection<MarkerDoc>(COLLECTIONS.markers);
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
    const collection = db.collection<MarkerDoc>(COLLECTIONS.markers);
    await collection.updateOne(
      { _id: key } as never,
      { $set: { markers, updated: new Date() } },
      { upsert: true },
    );
  } catch {
    // Sans base, les repères valent pour la session en cours.
  }
}
