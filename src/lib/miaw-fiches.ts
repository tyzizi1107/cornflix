/**
 * Fiches détaillées pour le plan Miaw.
 *
 * Le catalogue montre tout ce que Miaw propose, mais une fiche n'existe en
 * détail (page, saisons, genres, note, synopsis) que si un document `catalogue`
 * la décrit. Or il n'y en a que 5 439 pour 10 834 fiches du plan : les autres
 * n'affichaient ni genres, ni note, ni synopsis, et ne répondaient au filtre
 * d'aucun genre.
 *
 * Ce module remplit les manquantes en trois temps :
 *   1. la recherche de Miaw, qui donne genres, note et année (et sert aussi à
 *      découvrir les fiches hors des listes, arrêtées à 60 pages) ;
 *   2. TMDB, en français : synopsis, genres, visuel quand Miaw n'en a pas ;
 *   3. écriture d'un document `catalogue` minimal, avec `fromPlan: true` : la
 *      fiche est ainsi traitée comme les autres, sans jamais toucher aux fiches
 *      importées (elles n'ont pas ce champ).
 *
 * Rien n'est inventé : un champ que ni Miaw ni TMDB ne donne reste vide.
 */
import type { CatalogueDocument } from "./catalogue-db";
import { catalogueCollection } from "./catalogue-db";
import type { CatalogueEntry } from "./miaw-plan";
import { miawPlanAll, miawPlanCollection } from "./miaw-plan";
import { tmdbOverview } from "./tmdb-overview";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

type MiawSearchTitle = {
  kind: "series" | "movie";
  id: number;
  slug: string;
  title: string;
  year: number | null;
  posterPath: string | null;
  available?: boolean;
};

/** Genres renvoyés par la recherche Miaw (clés en anglais, comme sa fiche). */
const GENRE_NAMES: Record<string, string> = {
  action: "Action",
  "action-adventure": "Action & Adventure",
  adventure: "Aventure",
  animation: "Animation",
  anime: "Animation",
  comedy: "Comédie",
  crime: "Crime",
  documentary: "Documentaire",
  drama: "Drame",
  family: "Familial",
  fantasy: "Fantastique",
  history: "Histoire",
  horror: "Horreur",
  kids: "Kids",
  music: "Musique",
  mystery: "Mystère",
  reality: "Reality",
  romance: "Romance",
  "sci-fi-fantasy": "Science-Fiction & Fantastique",
  "sci-fi": "Science-Fiction",
  soap: "Soap",
  talk: "Talk",
  thriller: "Thriller",
  war: "Guerre",
  "war-politics": "War & Politics",
  western: "Western",
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Une recherche Miaw, avec réessai sur 429.
 *
 * Mesuré : quelques milliers de requêtes et Miaw répond 429 en donnant
 * `Retry-After`. Sans réessai, une série s'arrêtait à sa première réponse
 * refusée et ses films n'étaient jamais lus.
 */
export async function miawSearchTitles(
  query: string,
  attempt = 1,
): Promise<MiawSearchTitle[] | null> {
  try {
    const response = await fetch(`https://miaw.tv/api/search?q=${encodeURIComponent(query)}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (response.status === 429) {
      if (attempt > 4) return null;
      const retry = Number(response.headers.get("retry-after") ?? 0);
      await sleep(Math.min(60_000, (retry > 0 ? retry * 1000 : 1500 * attempt)));
      return miawSearchTitles(query, attempt + 1);
    }
    if (!response.ok) return null;
    const body = (await response.json()) as {
      data?: { titles?: Array<MiawSearchTitle & { genres?: Array<{ id?: number; name?: string } | string> }> };
    };
    return body.data?.titles ?? [];
  } catch {
    if (attempt > 2) return null;
    await sleep(800 * attempt);
    return miawSearchTitles(query, attempt + 1);
  }
}

/** Titre nuisible pour la recherche : parenthèses d'année, article, ponctuation. */
function searchTerms(title: string): string[] {
  const cleaned = title
    .replace(/\s*\((?:\d{4}|VF|VOSTFR)\)\s*/gi, " ")
    .replace(/[«»"'’:!?.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const out = [cleaned];
  const withoutArticle = cleaned.replace(/^(les?|la|le|l'|un|une|des)\s+/i, "");
  if (withoutArticle && withoutArticle !== cleaned) out.push(withoutArticle);
  return out.filter((value) => value.length >= 3);
}

/**
 * Les fiches du plan qui n'ont aucun document `catalogue`.
 *
 * Lu en une passe sur les deux collections : les identifiants du catalogue
 * (5 000 à 11 000 entrées, un champ projeté) tiennent en mémoire.
 */
export async function fichesSansDocument(options: { withPlan?: boolean } = {}): Promise<CatalogueEntry[]> {
  const known = new Set<string>();
  for await (const doc of (await catalogueCollection()).find({}, { projection: { id: 1 }, batchSize: 2000 })) {
    if (typeof doc.id === "string") known.add(doc.id);
  }
  const fromPlan = async () => {
    const out: CatalogueEntry[] = [];
    for await (const doc of (await miawPlanCollection()).find(
      { sort: "all" },
      { projection: { id: 1, mediaType: 1, tmdbId: 1, slug: 1, title: 1, posterPath: 1, year: 1, voteAverage: 1 }, batchSize: 2000 },
    )) {
      if (typeof doc.id !== "string" || known.has(doc.id)) continue;
      out.push({
        id: doc.id,
        mediaType: doc.mediaType ?? "tv",
        tmdbId: doc.tmdbId ?? 0,
        slug: doc.slug ?? "",
        title: doc.title ?? "",
        posterPath: doc.posterPath ?? null,
        year: doc.year ?? null,
        voteAverage: doc.voteAverage ?? null,
      });
    }
    return out;
  };
  if (options.withPlan === false) return fromPlan();
  // `miawPlanAll()` garde la liste en mémoire (30 min) : parfait pour l'appel
  // unique d'une page, moins pour un script qui suppose un décompte à jour.
  return (await miawPlanAll()).filter((entry) => !known.has(entry.id));
}

/**
 * Le document `catalogue` d'une fiche du plan, ou `null` si ni Miaw ni TMDB ne
 * répondent. Aucune écriture ici : la fonction est appelable une fois par fiche.
 */
export async function documentFromPlan(entry: CatalogueEntry): Promise<CatalogueDocument | null> {
  // 1. Miaw : genres, note et année de sa propre fiche.
  let miaw: (MiawSearchTitle & { genres?: Array<{ name?: string } | string> }) | null = null;
  for (const term of searchTerms(entry.title)) {
    const results = await miawSearchTitles(term);
    if (!results) continue;
    const hit = results.find((item) => `${item.kind === "movie" ? "movie" : "tv"}-${item.id}` === entry.id);
    if (hit) {
      miaw = hit;
      break;
    }
  }

  // 2. TMDB en français : synopsis et genres. Pas d'appel si la note manque
  //    déjà et que Miaw n'a rien donné : la fiche aurait un titre seul.
  const overview = await tmdbOverview(entry.mediaType, entry.tmdbId).catch(() => null);
  const miawGenres = (miaw?.genres ?? [])
    .map((genre) => {
      if (typeof genre === "string") return GENRE_NAMES[genre.toLowerCase()] ?? genre;
      const name = genre.name ?? "";
      return GENRE_NAMES[name.toLowerCase()] ?? name;
    })
    .filter((name) => name.trim().length > 0);
  const genres = [...new Set([...miawGenres, ...(overview?.genres ?? [])])];
  const score = entry.voteAverage ?? (overview && overview.score > 0 ? overview.score : null);

  // Une fiche n'est écrite que si elle apporte quelque chose en plus : sans
  // réponse de Miaw ET sans synopsis TMDB, elle n'aurait qu'un titre.
  if (!miaw && !overview?.synopsis) return null;

  const year = miaw?.year ?? entry.year ?? null;
  const document: CatalogueDocument = {
    id: entry.id,
    tmdbId: entry.tmdbId,
    tmdbMatch: true,
    mediaType: entry.mediaType,
    format: entry.mediaType === "movie" ? "movie" : "tv",
    // Le titre affiché partout vient d'ici : celui de Miaw, jamais celui de
    // TMDB (qui renomme les animés en anglais).
    title: entry.title,
    titles: {},
    synopsis: overview?.synopsis ?? "",
    genres,
    year,
    date: year ? `${year}-01-01` : null,
    rating: score,
    tmdbRating: overview && overview.score > 0 ? overview.score : null,
    affiche: entry.posterPath ? `https://image.tmdb.org/t/p/w500${entry.posterPath}` : null,
    seasons: [],
    // Marque les fiches créées ici : les fiches importées n'ont pas ce champ et
    // ne sont donc jamais confondues avec celles-ci.
    fromPlan: true,
  } as CatalogueDocument;
  return document;
}

/**
 * Remplit les fiches manquantes, par paquets.
 *
 * `limit` borne le nombre de fiches traitées dans l'appel ; `offset` permet de
 * reprendre où l'on s'est arrêté. `onProgress` reçoit l'avancement pour la
 * sortie d'un script.
 */
export async function fillPlanDocuments(options: {
  limit?: number;
  offset?: number;
  onProgress?: (state: { done: number; total: number; written: number; skipped: number }) => void;
} = {}): Promise<{ total: number; written: number; skipped: number; remaining: number }> {
  const missing = await fichesSansDocument({ withPlan: false });
  const offset = options.offset ?? 0;
  const slice = options.limit ? missing.slice(offset, offset + options.limit) : missing.slice(offset);
  const collection = await catalogueCollection();
  let written = 0;
  let skipped = 0;
  for (let index = 0; index < slice.length; index += 1) {
    const entry = slice[index]!;
    const document = await documentFromPlan(entry).catch(() => null);
    if (!document) {
      skipped += 1;
    } else {
      // Upsert par identifiant, jamais par `fromPlan` : sinon la fiche créée
      // ne serait pas retrouvée à la passe suivante et tout serait réinséré.
      const result = await collection
        .updateOne({ id: document.id }, { $set: { ...document, updatedAt: new Date() } }, { upsert: true })
        .catch(() => null);
      if (result?.acknowledged) written += 1;
      else skipped += 1;
    }
    options.onProgress?.({ done: index + 1, total: slice.length, written, skipped });
  }
  // `remaining` : ce qui n'a pas été traité dans cette passe, recalculé APRÈS
  // les écritures (les fiches remplies ne manquent plus).
  const left = (await fichesSansDocument({ withPlan: false })).length;
  return { total: slice.length, written, skipped, remaining: Math.max(0, left) };
}
