"use client";

import { remainingTime } from "@/lib/utils";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { warmWatch } from "@/lib/warm-watch";
import { episodeKey as savedEpisodeKey, resumeTarget } from "@/lib/resume";
import { ResumeCard } from "@/components/resume-card";
import { SectionRow } from "@/components/section-row";
import { useAuth } from "@/components/auth/auth-provider";
import { isFilm, watchHref, type AnimeSummary } from "@/lib/anime-types";
import { useLibrary } from "@/lib/library";
import { EpisodePlaceholders } from "./page-placeholders";
import { getClientCached, peekClientCache } from "@/lib/client-cache";

type EpisodeDisplay = { seasonName: string; title: string | null; still: string | null };

export function ContinueWatching({
  limit = 8,
  title = "Reprendre le visionnage",
}: {
  limit?: number;
  title?: string;
}) {
  const { progress, positions, clear } = useLibrary();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const hideEpisodeImages = user?.preferences.hideEpisodeImages ?? false;
  const showEpisodeDetails = user?.preferences.showEpisodeDetails ?? true;

  // « Reprendre le visionnage » est réservé aux comptes connectés : la liste
  // vient de la progression MongoDB, jamais du stockage local.
  const entries = !authLoading && user
    ? Object.entries(progress)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, limit)
    : [];
  const idsKey = entries.map(([id]) => id).join(",");
  const episodesKey = entries.map(([id, entry]) => `${id}:${entry.season}:${entry.episode}`).join(",");

  const cacheKey = `continue:${user?.id ?? "guest"}:${episodesKey}`;
  const cached = peekClientCache<{ animes: Record<string, AnimeSummary> | null; details: Record<string, EpisodeDisplay> | null }>(cacheKey);
  const [resolved, setResolved] = useState("");
  const [animes, setAnimes] = useState<Record<string, AnimeSummary>>(cached?.animes ?? {});
  const [episodeDetails, setEpisodeDetails] = useState<Record<string, EpisodeDisplay>>(cached?.details ?? {});

  const episodeKey = (id: string, season: string, episode: number) => `${id}:${season}:${episode}`;

  useEffect(() => {
    if (!idsKey) return;
    let active = true;

    const load = async () => getClientCached(cacheKey, 60_000, async () => {
      const [animeResponse, detailsResponse] = await Promise.all([
        fetch(`/api/animes?ids=${encodeURIComponent(idsKey)}`),
        fetch("/api/animes/progress-details", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: entries.map(([id, entry]) => ({ id, season: entry.season, episode: entry.episode })) }),
        }),
      ]);
      const [animeData, detailsData] = await Promise.all([
        animeResponse.ok ? animeResponse.json() as Promise<{ items?: AnimeSummary[] }> : null,
        detailsResponse.ok ? detailsResponse.json() as Promise<{ items?: Array<{ id: string; season: string; episode: number; seasonName: string; title: string | null; still: string | null }> }> : null,
      ]);
      return {
        animes: animeData?.items ? Object.fromEntries(animeData.items.map((item) => [item.id, item])) : null,
        details: detailsData?.items ? Object.fromEntries(detailsData.items.map((item) => [
          episodeKey(item.id, item.season, item.episode),
          { seasonName: item.seasonName, title: item.title, still: item.still },
        ])) : null,
      };
    });

    void load()
      .then(({ animes: loadedAnimes, details }) => {
        if (!active) return;
        if (loadedAnimes) setAnimes(loadedAnimes);
        if (details) setEpisodeDetails(details);
      })
      .catch(() => undefined)
      .finally(() => { if (active) setResolved(episodesKey); });

    return () => {
      active = false;
    };
  }, [idsKey, episodesKey, user?.id]);

  const visible = entries.flatMap(([id, entry]) => {
    const anime = animes[id];
    return anime ? [{ anime, entry }] : [];
  });

  // Préparer le programme le plus récemment regardé dès que le compte
  // fournit sa progression, même si les affiches de la section chargent encore.
  const first = entries[0];
  const firstHref = first ? `${watchHref(first[0], first[1].season, first[1].episode)}?lang=${first[1].season === "film" ? "vf" : first[1].language}` : null;
  const firstPosition = first && user?.preferences.playerResume
    ? resumeTarget(positions[savedEpisodeKey(first[0], first[1].season, first[1].episode)])
    : 0;
  useEffect(() => {
    if (!firstHref) return;
    let active = true;
    const timer = window.setTimeout(() => {
      router.prefetch(firstHref, { kind: PrefetchKind.FULL });
      warmWatch(firstHref, { prepareVideo: true, position: firstPosition, priority: 2, shouldContinue: () => active });
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [firstHref, firstPosition, router]);

  if (!visible.length && idsKey && resolved !== episodesKey) return <EpisodePlaceholders title={title} count={entries.length}/>;
  if (visible.length === 0) return null;

  return (
    <SectionRow
      title={title}
      subtitle="La suite de vos histoires préférées."
      showArrows={visible.length > 3}
    >
      {visible.map(({ anime, entry }) => {
        const detail = episodeDetails[episodeKey(anime.id, entry.season, entry.episode)];
        const remaining = remainingTime(entry);
        const href = `${watchHref(anime.id, entry.season, entry.episode)}?lang=${isFilm(anime.type) ? "vf" : entry.language}`;
        const position = user?.preferences.playerResume
          ? resumeTarget(positions[savedEpisodeKey(anime.id, entry.season, entry.episode)])
          : 0;
        const seasonName = detail?.seasonName || entry.seasonName || "Saison";
        // Part de l'épisode déjà vue, d'après la position et la durée réelles.
        const percent = typeof entry.position === "number" && entry.position >= 5
          ? Math.min(100, Math.max(2, entry.duration && entry.duration > 0 ? (entry.position / entry.duration) * 100 : 2))
          : null;
        const subtitle = isFilm(anime.type)
          ? `Film${entry.duration ? ` · ${Math.floor(entry.duration / 3600) ? `${Math.floor(entry.duration / 3600)} h ` : ""}${String(Math.floor((entry.duration % 3600) / 60)).padStart(2, "0")} min` : ""}`
          : `${seasonName.replace(/^Saison\s*/i, "S")} : E${entry.episode}${showEpisodeDetails && detail?.title ? ` · ${detail.title}` : ""}`;
        return (
          <ResumeCard
            key={anime.id}
            href={href}
            title={anime.titre}
            subtitle={subtitle}
            image={detail?.still || (isFilm(anime.type) ? anime.banniere || anime.affiche : null)}
            episode={isFilm(anime.type) ? undefined : entry.episode}
            blurImage={hideEpisodeImages && !!detail?.still}
            watchPosition={position}
            overlayText={remaining ? `Il reste ${remaining}` : undefined}
            progress={percent}
            onRemove={() => clear(anime.id)}
          />
        );
      })}
    </SectionRow>
  );
}
