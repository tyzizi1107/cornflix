"use client";

import { remainingTime } from "@/lib/utils";
import { useEffect, useMemo, useState } from "react";
import { episodeKey as savedEpisodeKey, resumeTarget } from "@/lib/resume";
import { ResumeCard } from "@/components/resume-card";
import { SectionRow } from "@/components/section-row";
import { useAuth } from "@/components/auth/auth-provider";
import { detailHref, isAnimeType, isFilm, watchHref, type AnimeSummary } from "@/lib/anime-types";
import { useLibrary } from "@/lib/library";
import { EpisodePlaceholders } from "./page-placeholders";
import { getClientCached } from "@/lib/client-cache";
import { readResumeMetadata, writeResumeMetadata } from "@/lib/resume-metadata-cache";
import { resumeFilmBackdrop } from "@/lib/resume-visuals.mjs";

type EpisodeDisplay = { seasonName: string; title: string | null; still: string | null; watchEpisode?: number; absoluteEpisode?: number | null; absoluteCollision?: boolean };

export function ContinueWatching({
  title = "Reprendre le visionnage",
}: {
  title?: string;
}) {
  const { progress, positions, clear, isSaved, toggle } = useLibrary();
  const { user, loading: authLoading } = useAuth();
  const hideEpisodeImages = user?.preferences.hideEpisodeImages ?? false;
  const showEpisodeDetails = user?.preferences.showEpisodeDetails ?? true;

  // « Reprendre le visionnage » est réservé aux comptes connectés : la liste
  // vient de la progression MongoDB, jamais du stockage local.
  const entries = !authLoading && user
    ? Object.entries(progress)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    : [];
  const idsKey = entries.map(([id]) => id).join(",");
  const episodesKey = entries.map(([id, entry]) => `${id}:${entry.season}:${entry.episode}:${entry.watchEpisode ?? ""}`).join(",");

  const account = user?.id ?? "";
  const cachedAnimes = useMemo(() => readResumeMetadata<AnimeSummary>(account, "video"), [account]);
  const cachedDetails = useMemo(() => readResumeMetadata<EpisodeDisplay>(account, "episode"), [account]);
  const [summaries, setSummaries] = useState<{ account: string; key: string; items: Record<string, AnimeSummary> }>({ account: "", key: "", items: {} });
  const [details, setDetails] = useState<{ account: string; items: Record<string, EpisodeDisplay> }>({ account: "", items: {} });
  const animes = summaries.account === account ? summaries.items : cachedAnimes;
  const episodeDetails = details.account === account ? details.items : cachedDetails;
  const episodeKey = (id: string, season: string, episode: number) => `${id}:${season}:${episode}`;
  const resolved = summaries.account === account && summaries.key === idsKey;

  // Les fiches s'affichent dès la réponse du catalogue local, sans attendre
  // les métadonnées TMDB de tous les épisodes.
  useEffect(() => {
    if (!account || !idsKey) return;
    let active = true;
    void getClientCached(`resume-video:${account}:${idsKey}`, 60_000, async () => {
      const items: Record<string, AnimeSummary> = {};
      const ids = idsKey.split(",");
      for (let index = 0; index < ids.length; index += 40) {
        const batch = ids.slice(index, index + 40).join(",");
        const response = await fetch(`/api/animes?ids=${encodeURIComponent(batch)}`);
        if (!response.ok) throw new Error("Catalogue indisponible");
        const data = await response.json() as { items?: AnimeSummary[] };
        for (const item of data.items ?? []) items[item.id] = item;
      }
      return items;
    }).then(items => {
      if (!active) return;
      setSummaries({ account, key: idsKey, items });
      writeResumeMetadata(account, "video", items);
    }).catch(() => {
      if (active) setSummaries(previous => ({ account, key: idsKey, items: previous.account === account ? previous.items : cachedAnimes }));
    });
    return () => { active = false; };
  }, [account, idsKey, cachedAnimes]);

  useEffect(() => {
    if (!account || !episodesKey) return;
    let active = true;
    void getClientCached(`resume-episode-v4:${account}:${episodesKey}`, 60_000, async () => {
      const details: Record<string, EpisodeDisplay> = {};
      for (let index = 0; index < entries.length; index += 20) {
        const batch = entries.slice(index, index + 20);
        const response = await fetch("/api/animes/progress-details", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: batch.map(([id, entry]) => ({ id, season: entry.season, episode: entry.episode, watchEpisode: entry.watchEpisode })) }),
        });
        if (!response.ok) throw new Error("Métadonnées indisponibles");
        const data = await response.json() as { items?: Array<{ id: string; season: string; episode: number } & EpisodeDisplay> };
        for (const item of data.items ?? []) {
          details[episodeKey(item.id, item.season, item.episode)] = { seasonName: item.seasonName, title: item.title, still: item.still, watchEpisode: item.watchEpisode, absoluteEpisode: item.absoluteEpisode, absoluteCollision: item.absoluteCollision };
        }
      }
      return details;
    }).then(items => {
      if (!active) return;
      // Ne pas remplacer un aperçu déjà vérifié par un résultat incomplet
      // lors d'une indisponibilité temporaire de TMDB.
      const merged = { ...cachedDetails };
      for (const [key, detail] of Object.entries(items)) {
        const previous = merged[key];
        merged[key] = { ...detail, title: detail.title || previous?.title || null, still: detail.still || previous?.still || null };
      }
      setDetails({ account, items: merged });
      writeResumeMetadata(account, "episode", merged);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [account, episodesKey, cachedDetails]);

  const visible = entries.flatMap(([id, entry]) => {
    const anime = animes[id];
    return anime ? [{ anime, entry }] : [];
  });

  if (!visible.length && idsKey && !resolved) return <EpisodePlaceholders title={title} count={entries.length}/>;
  if (visible.length === 0) return null;

  return (
    <SectionRow
      title={title}
      showArrows={visible.length > 3}
    >
      {visible.map(({ anime, entry }) => {
        const detail = episodeDetails[episodeKey(anime.id, entry.season, entry.episode)];
        const remaining = remainingTime(entry);
        const watchEpisode = entry.watchEpisode ?? detail?.watchEpisode;
        const animeNumbering = isAnimeType(anime.type);
        // Les animés sont repris via leur numéro ABSOLU, les séries via leur
        // numéro de saison. Le lecteur accepte les deux formats.
        const absoluteEpisode = entry.watchEpisode ? entry.episode : detail?.absoluteEpisode;
        const episodeNumber = (animeNumbering ? absoluteEpisode : watchEpisode) ?? entry.episode;
        // Quand un numéro absolu coïncide avec un autre numéro relatif, ou que
        // les métadonnées manquent encore, préciser l'intention de reprise.
        const resolveResume = animeNumbering
          ? !absoluteEpisode || (detail?.absoluteEpisode !== absoluteEpisode && watchEpisode !== absoluteEpisode) || detail?.absoluteCollision
          : !watchEpisode && !isFilm(anime.type);
        const href = watchHref(anime.id, entry.season, episodeNumber, undefined, anime.type) + (resolveResume ? "?from=resume" : "");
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
          : `${seasonName.replace(/^Saison\s*/i, "S")} : E${episodeNumber}${showEpisodeDetails && detail?.title ? ` · ${detail.title}` : ""}`;
        return (
          <ResumeCard
            key={anime.id}
            href={href}
            prefetchHref={watchEpisode ? watchHref(anime.id, entry.season, watchEpisode, undefined, anime.type) : undefined}
            title={anime.titre}
            subtitle={subtitle}
            image={detail?.still || (isFilm(anime.type) ? resumeFilmBackdrop(anime.banniere, anime.affiche) : null)}
            portraitImage={anime.affiche}
            fallbackImage={anime.banniere || anime.affiche}
            episode={isFilm(anime.type) ? undefined : episodeNumber}
            blurImage={hideEpisodeImages && !!detail?.still}
            watchPosition={position}
            overlayText={remaining ? `Il reste ${remaining}` : undefined}
            progress={percent}
            menuActions={[
              { label: "Voir la fiche", href: detailHref(anime.id, anime.type) },
              { label: isSaved(anime.id) ? "Retirer de ma liste" : "Ajouter à ma liste", onClick: () => toggle(anime.id) },
              { label: "Retirer de la reprise", onClick: () => clear(anime.id), danger: true },
            ]}
          />
        );
      })}
    </SectionRow>
  );
}
