import type { AnimeSummary } from "./anime-types";

type Candidate = Pick<AnimeSummary, "id" | "titre" | "affiche" | "genres" | "type" | "score">;

function normalizeGenre(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

/** Une sélection partielle sans biais et sans modifier le catalogue en mémoire. */
function sample<T>(items: readonly T[], limit: number, random: () => number): T[] {
  const values = [...items];
  const count = Math.min(limit, values.length);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(random() * (values.length - i));
    [values[i], values[j]] = [values[j]!, values[i]!];
  }
  return values.slice(0, count);
}

/**
 * Les identifiants de visionnage sont ordonnés du plus récent au plus ancien.
 * Le premier titre avec de véritables genres communs sert de référence.
 * On conserve quelques candidats supplémentaires afin de retirer les tendances
 * côté client, qui arrivent indépendamment.
 */
export function searchRecommendations<T extends Candidate>(
  catalogue: readonly T[],
  watchedIds: readonly string[],
  random: () => number = Math.random,
): { because: { id: string; title: string; items: T[] } | null; random: T[] } {
  const byId = new Map(catalogue.map(item => [item.id, item]));
  const watched = new Set(watchedIds);
  const candidates = [...byId.values()].filter(item => item.affiche && item.titre && !watched.has(item.id));
  let because: { id: string; title: string; items: T[] } | null = null;

  // Resserre la sélection sur des genres précis plutôt que sur l'animation
  // seule, tout en pouvant proposer des films ou séries du même univers.
  for (const id of watchedIds.slice(0, 8)) {
    const seed = byId.get(id);
    if (!seed) continue;
    const genres = new Set(seed.genres.map(normalizeGenre).filter(Boolean));
    if (!genres.size) continue;
    const related = candidates.flatMap(item => {
      const match = [...new Set(item.genres.map(normalizeGenre))].filter(genre => genres.has(genre));
      if (!match.length) return [];
      const overlap = match.reduce((score, genre) => score + (/^(animation|anime|anime japonais)$/.test(genre) ? 1 : 3), 0);
      // Les entrées ayant plusieurs genres en commun et le même format passent
      // en premier. La note départage les titres de pertinence similaire.
      const children = item.genres.some(genre => /^(kids|enfants|famille)$/.test(normalizeGenre(genre)));
      const seedChildren = [...genres].some(genre => /^(kids|enfants|famille)$/.test(genre));
      return [{ item, rank: overlap + (item.type === seed.type ? 1 : 0) - (children && !seedChildren ? 2 : 0), tie: random() }];
    }).sort((a, b) => b.rank - a.rank || (b.item.score || 0) - (a.item.score || 0) || a.tie - b.tie);
    if (related.length) {
      because = { id: seed.id, title: seed.titre, items: related.slice(0, 15).map(entry => entry.item) };
      break;
    }
  }

  return { because, random: sample(candidates, 25, random) };
}

/** Déduplique les trois sections dans leur ordre d'affichage. */
export function distinctDiscovery<T extends { id: string }>(
  popular: readonly T[], personal: readonly T[], random: readonly T[], limit = 5,
) {
  const seen = new Set<string>();
  const take = (items: readonly T[], count: number) => {
    const picked: T[] = [];
    for (const item of items) {
      if (picked.length >= count) break;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      picked.push(item);
    }
    return picked;
  };
  return { popular: take(popular, popular.length), personal: take(personal, limit), random: take(random, limit) };
}

/** Privilégie les suggestions éditoriales TMDB uniquement si elles sont
 * présentes sur CornFlix, puis complète avec les genres du même titre. */
export function mergeProviderRecommendations<T extends Candidate>(
  catalogue: readonly T[], watchedIds: readonly string[], seed: T,
  providerIds: readonly string[], local: { id: string; title: string; items: T[] } | null,
) {
  const available = new Map(catalogue.map(item => [item.id, item]));
  const seen = new Set([...watchedIds, seed.id]);
  const items: T[] = [];
  for (const id of [...providerIds, ...(local?.id === seed.id ? local.items.map(item => item.id) : [])]) {
    const item = available.get(id);
    if (!item?.affiche || !item.titre || seen.has(id)) continue;
    seen.add(id);
    items.push(item);
    if (items.length >= 15) break;
  }
  return items.length ? { id: seed.id, title: seed.titre, items } : local;
}
