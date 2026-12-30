import type { AnimeSeason } from "./anime-types";
export type SeasonCopy = { checked: number; season: AnimeSeason };
// Ne pas ajouter de numéro relatif à un arc dont la fiche utilise une numérotation absolue.
export function mergeSeasons(base: AnimeSeason[], copies?: Record<string, SeasonCopy>) {
  if (!copies) return base;
  const bySlug = new Map(base.map(s => [s.slug, s]));
  for (const { season } of Object.values(copies)) {
    const current = bySlug.get(season.slug);
    if (!current) {
      if (season.episodes.length) bySlug.set(season.slug, season);
      continue;
    }
    const numbers = new Set(current.episodes.map(e => e.number));
    if (current.episodes[0]?.number > 1 && !season.episodes.some(e => numbers.has(e.number))) continue;
    const extra = season.episodes.filter(e => !numbers.has(e.number));
    if (extra.length) bySlug.set(season.slug, { ...current, episodes: [...current.episodes, ...extra].sort((a,b) => a.number-b.number) });
  }
  return [...bySlug.values()].sort((a,b) => a.slug.localeCompare(b.slug, "fr", { numeric: true }));
}

