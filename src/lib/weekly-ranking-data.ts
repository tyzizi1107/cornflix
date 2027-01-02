import { homePins } from "./catalogue-plan";
import { loadCatalogueExclusions } from "./catalogue-db";
import { tmdbTry } from "./tmdb";
import { weeklyRankingGroups, weeklyTrendIds, type WeeklyTrend } from "./weekly-ranking";

const CACHE_MS = 30 * 60_000;
const MAX_PAGES = 12;

/** Classement mondial sur sept jours, intersecté avec le catalogue local.
 * Les pages TMDB sont mémorisées par le client partagé ; les fiches masquées
 * restent filtrées à chaque lecture. Aucun détail ou lecteur distant à charger. */
export async function getWeeklyRanking() {
  const pages = await Promise.all(Array.from({ length: MAX_PAGES }, (_, index) =>
    tmdbTry<{ results?: WeeklyTrend[] }>("/trending/all/week", { language: "fr-FR", page: index + 1 }, CACHE_MS),
  ));
  const trends: WeeklyTrend[] = [];
  // En cas d'échec, ne pas sauter une page : cela fausserait le classement.
  for (const page of pages) {
    if (!Array.isArray(page?.results)) break;
    trends.push(...page.results);
  }
  const ids = weeklyTrendIds(trends);
  if (!ids.length) return [];
  const [items, exclusions] = await Promise.all([homePins(ids), loadCatalogueExclusions()]);
  const excluded = new Set(exclusions.ids);
  return weeklyRankingGroups(ids, items.filter(item => !excluded.has(item.id)));
}
