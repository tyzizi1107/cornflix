export type ShelfSuggestionCandidate = {
  id: string;
  titre: string;
  autresNoms?: string[];
  genres?: string[];
  synopsis?: string;
  type?: string;
  score?: number;
  date?: string;
};

const STOP_WORDS = new Set(
  "les la le des de du un une au aux et en pour avec sur dans a par qui que quoi nos notre vos votre mon mes tes ses leur leurs ce cet cette ces son sa meilleur meilleurs meilleures best top selection categorie rubrique liste revoir voir regarder decouvrir soiree nuit jour semaine classiques classique sagas saga univers monde cap explorer genre genres programme programmes chaine tous toutes tout toute plus aussi tres".split(" "),
);

const FILM_WORDS = new Set(["film", "films", "cinema", "movie", "movies"]);
const SERIE_WORDS = new Set(["serie", "series", "tv", "feuilleton", "feuilletons"]);
const ANIME_WORDS = new Set(["anime", "animes"]);

const GENRE_ALIASES: Record<string, string[]> = {
  famille: ["familial", "family", "kids"],
  familial: ["familial"],
  familiale: ["familial"],
  familiales: ["familial"],
  familiaux: ["familial"],
  enfants: ["familial", "kids"],
  enfant: ["familial", "kids"],
  policier: ["crime", "policier"],
  policiers: ["crime", "policier"],
  policiere: ["crime", "policier"],
  policieres: ["crime", "policier"],
  enquete: ["crime", "mystere", "thriller"],
  enquetes: ["crime", "mystere", "thriller"],
  peur: ["horreur"],
  frayeur: ["horreur"],
  sf: ["science fiction"],
  scifi: ["science fiction"],
  "science fiction": ["science fiction"],
  superheros: ["action", "aventure"],
  superhero: ["action", "aventure"],
  humour: ["comedie"],
  amour: ["romance"],
  magie: ["fantastique", "fantaisie"],
  fantaisie: ["fantastique", "fantasy"],
  fantasy: ["fantastique", "fantasy"],
  combat: ["action", "arts martiaux"],
  combats: ["action", "arts martiaux"],
  musical: ["musique"],
  musicale: ["musique"],
};

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenVariants(token: string) {
  const variants = new Set([token]);
  if (token.endsWith("s")) variants.add(token.slice(0, -1));
  if (token.endsWith("es")) variants.add(token.slice(0, -2));
  if (token.endsWith("e")) variants.add(token.slice(0, -1));
  for (const variant of [...variants]) {
    for (const alias of GENRE_ALIASES[variant] ?? []) variants.add(alias);
  }
  return [...variants];
}

function kindOf(item: ShelfSuggestionCandidate) {
  const type = normalizeText(item.type ?? "");
  const genres = (item.genres ?? []).map(normalizeText);
  if (/film|movie/.test(type)) return "film";
  if (/anime/.test(type) || genres.some((genre) => genre.includes("animation") || genre.includes("anime"))) return "anime";
  if (/serie|tv/.test(type)) return "serie";
  return "anime";
}

/**
 * Propose des programmes pour une sélection d'accueil à partir de son nom.
 * Le nom peut contenir un type (« films »), un genre (« action », « romance »)
 * ou des mots-clés présents dans le titre, les alias ou le synopsis.
 */
export function shelfSuggestions<T extends ShelfSuggestionCandidate>(
  items: readonly T[],
  title: string,
  limit = 12,
): T[] {
  const phrase = normalizeText(title);
  if (!phrase) return [];
  const rawTokens = phrase.split(" ").filter(Boolean);
  const words = rawTokens.filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
  const desiredTypes = new Set<string>();
  if (words.some((word) => FILM_WORDS.has(word))) desiredTypes.add("film");
  if (words.some((word) => SERIE_WORDS.has(word))) desiredTypes.add("serie");
  if (words.some((word) => ANIME_WORDS.has(word))) desiredTypes.add("anime");
  const keywords = words.filter((word) => !FILM_WORDS.has(word) && !SERIE_WORDS.has(word) && !ANIME_WORDS.has(word));

  if (!desiredTypes.size && !keywords.length) return [];

  const scored: Array<{ item: T; score: number; rating: number; date: string }> = [];
  for (const item of items) {
    const kind = kindOf(item);
    if (desiredTypes.size && !desiredTypes.has(kind)) continue;
    const genreList = (item.genres ?? []).map(normalizeText);
    const haystack = normalizeText(
      [item.titre, ...(item.autresNoms ?? []), ...(item.genres ?? []), item.synopsis ?? ""].join(" "),
    );
    const itemTitle = normalizeText(item.titre);
    let score = desiredTypes.has(kind) ? 2 : 0;
    let matched = keywords.length === 0;

    for (const keyword of keywords) {
      const variants = tokenVariants(keyword);
      const genreHit = genreList.some((genre) =>
        variants.some((variant) => variant.length >= 3 && (
          genre === variant || genre.startsWith(variant + " ") || genre.includes(" " + variant) || genre.includes(variant)
        )),
      );
      if (genreHit) {
        score += 14;
        matched = true;
        continue;
      }
      if (haystack.includes(keyword)) {
        score += keyword.length >= 4 ? 6 : 3;
        matched = true;
      }
    }

    if (!matched) continue;
    if (keywords.length && phrase.length >= 3 && itemTitle.includes(phrase)) score += 25;
    scored.push({ item, score, rating: item.score ?? 0, date: item.date ?? "" });
  }

  return scored
    .sort((a, b) => b.score - a.score || b.rating - a.rating || b.date.localeCompare(a.date))
    .slice(0, limit)
    .map((entry) => entry.item);
}
