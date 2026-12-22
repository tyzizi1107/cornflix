import { getClientCached } from "./client-cache";
import type { RecentEpisode } from "./animes";

export function loadRecentEpisodes() {
  return getClientCached("home-recent-episodes", 60_000, async () => {
    const response = await fetch("/api/animes/recent-episodes");
    if (!response.ok) throw new Error("Épisodes indisponibles");
    const data = (await response.json()) as { episodes?: RecentEpisode[] };
    return Array.isArray(data.episodes) ? data.episodes : [];
  });
}
