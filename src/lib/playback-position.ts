/** Position canonique de lecture, indépendante des fournisseurs vidéo. */
export function playbackPosition(mediaType: "movie" | "tv", query: {
  season?: number | null;
  episode?: number | null;
  absoluteEpisode?: number | null;
}) {
  if (mediaType === "movie") return { season: null, episode: 1, absoluteEpisode: 1 };
  const positive = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0
    ? Math.max(1, Math.trunc(Number(value))) : null;
  return {
    season: positive(query.season) ?? 1,
    episode: positive(query.episode) ?? 1,
    absoluteEpisode: positive(query.absoluteEpisode),
  };
}
