import type { AnimeSummary } from "./anime-types";

export const WEEKLY_RANKING_TITLE = "Top 10 de la semaine";

export type WeeklyTrend = { id?: number; media_type?: string };
export type WeeklyRankingGroup = { label: string; items: AnimeSummary[] };

/** TMDB renvoie les pages dans l'ordre des tendances, films et séries mêlés. */
export function weeklyTrendIds(results: readonly WeeklyTrend[]): string[] {
  const ids = new Set<string>();
  for (const result of results) {
    if (!Number.isSafeInteger(result.id) || result.id! <= 0) continue;
    if (result.media_type !== "movie" && result.media_type !== "tv") continue;
    ids.add(`${result.media_type}-${result.id}`);
  }
  return [...ids];
}

/** Le classement reste dans l'ordre fourni par TMDB, jamais dans l'ordre des notes. */
export function weeklyRankingGroups(ids: readonly string[], catalogue: readonly AnimeSummary[]): WeeklyRankingGroup[] {
  const byId = new Map(catalogue.map(item => [item.id, item]));
  const ranked = [...new Set(ids)].flatMap(id => {
    const item = byId.get(id);
    return item?.affiche ? [item] : [];
  });
  return [
    { label: "Tout", items: ranked.slice(0, 10) },
    { label: "Films", items: ranked.filter(item => item.type === "film").slice(0, 10) },
    { label: "Séries", items: ranked.filter(item => item.type === "serie").slice(0, 10) },
    { label: "Animes", items: ranked.filter(item => item.type === "anime").slice(0, 10) },
  ].filter(group => group.items.length > 0);
}
