"use client";

import { PosterImage } from "@/components/poster-image";
import { detailHref, watchHref } from "@/lib/anime-types";
import Link from "next/link";
import { useEffect, useState } from "react";
import { SectionRow } from "@/components/section-row";
import { useAuth } from "@/components/auth/auth-provider";
import type { RecentEpisode } from "@/lib/animes";

import { peekClientCache } from "@/lib/client-cache";
import { loadRecentEpisodes } from "@/lib/load-recent-episodes";
import { EpisodePlaceholders } from "./page-placeholders";
import { FigPlayIcon } from "@/components/figma-icons";

function formatDate(value: number): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function RecentEpisodes({
  title = "Derniers épisodes ajoutés",
}: {
  title?: string;
}) {
  const { user } = useAuth();
  const hideEpisodeImages = user?.preferences.hideEpisodeImages ?? false;
  const showEpisodeDetails = user?.preferences.showEpisodeDetails ?? true;
  const [episodes, setEpisodes] = useState<RecentEpisode[] | null>(() => peekClientCache<RecentEpisode[]>("home-recent-episodes") ?? null);

  useEffect(() => {
    let active = true;
    loadRecentEpisodes()
      .then((items) => { if (active) setEpisodes(items); })
      .catch(() => { if (active) setEpisodes([]); });
    return () => { active = false; };
  }, []);

  if (!episodes) return <EpisodePlaceholders title={title}/>;
  if (!episodes.length) return null;
  // Ceinture et bretelles : l'API ne renvoie déjà que le passé, on filtre
  // aussi côté client pour ne jamais afficher une sortie à venir.
  const released = episodes.filter((episode) => episode.updatedAt == null || episode.updatedAt <= Date.now());
  if (released.length === 0) return null;

  return (
    <SectionRow title={title} subtitle="Séries et animés">
      {released.map((episode) => {
        const season = /^Saison (\d+)$/i.exec(episode.season)?.[1];
        const href = season ? watchHref(episode.id, "saison-" + season, episode.number) + "?from=recent" : detailHref(episode.id);
        const image = episode.imageEpisode;
        return (
          <div key={`${episode.id}-${episode.season}-${episode.number}-${episode.language}`} className="group group/recent relative w-[300px] shrink-0 snap-start lg:w-[calc((100%-40px)/3)]">
            <Link
              href={href} prefetch={false}
              className="block"
            >
              <div className="relative aspect-[424/167] overflow-hidden rounded-lg bg-panel">
                <PosterImage episode={episode.number}
                    src={image}
                    alt=""
                    className={`h-full w-full object-cover transition duration-500 group-hover/recent:scale-[1.03] ${hideEpisodeImages ? "scale-110 blur-xl" : ""}`}
                  />
                <div className="absolute inset-0 bg-gradient-to-b from-bg/0 via-bg/5 to-bg/95" />
                <div className="absolute bottom-4 left-4 flex items-center gap-3.5">
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-brand text-white group-hover/recent:bg-white group-hover/recent:text-brand">
                    <FigPlayIcon className="h-5 w-5" />
                  </span>
                </div>
              </div>
              <div className="pr-8 pt-3">
                <h3 className="truncate text-base font-semibold text-white">{episode.titre}</h3>
                <p className="mt-1 truncate text-xs text-muted">
                  {episode.season} · Épisode {episode.number}
                  {showEpisodeDetails && episode.titreEpisode && !/^([ée]pisode|ep\.?)\s*#?\d+$/i.test(episode.titreEpisode.trim()) ? ` · ${episode.titreEpisode}` : ""}
                </p>
                {episode.updatedAt && <p className="mt-1.5 text-xs text-muted">Ajouté le {formatDate(episode.updatedAt)}</p>}
              </div>
            </Link>
          </div>
        );
      })}
    </SectionRow>
  );
}