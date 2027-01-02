import { PosterHover } from "./poster-hover";
import type { ReactNode } from "react";
import { PosterImage } from "./poster-image";
import { CheckIcon } from "./icons";
import { cn, episodeDuration, remainingTime } from "@/lib/utils";
import { episodeCompleted } from "@/lib/resume";
import type { EpisodeAvailability } from "@/lib/anime-types";

type Props = {
  episode: Pick<EpisodeAvailability, "number" | "titre" | "runtime" | "airDate" | "still">;
  seasonName: string;
  saved?: { position?: number; duration?: number; completed?: boolean } | null;
  isCurrent: boolean;
  hideEpisodeImages: boolean;
  showEpisodeDetails: boolean;
  heading?: string;
  large?: boolean;
  playable?: boolean;
  action?: { icon: ReactNode; label: string; play?: boolean };
  /** Icône de lecture au survol, réservée à la liste des épisodes d'une fiche. */
  showPlay?: boolean;
};

export function EpisodeCard({ episode, seasonName, saved, isCurrent, hideEpisodeImages, showEpisodeDetails, heading, action, large, playable = true, showPlay = false }: Props) {
  const image = episode.still;
  const watched = episodeCompleted(saved);
  const percent = saved?.duration && saved.position ? Math.min(100, saved.position / saved.duration * 100) : null;
  const remaining = isCurrent || !watched ? remainingTime(saved) : null;
  return (
    <>
      <div className={`relative cf-hover-poster ${large ? "cf-home-card-media" : "cf-landscape-media"} overflow-hidden rounded-lg bg-panel`} data-default-format="landscape">
        <PosterImage episode={episode.number}
            src={image}
            alt=""
            className={cn(
              "h-full w-full object-cover transition duration-500 group-hover/cw:scale-[1.03]",
              hideEpisodeImages && image && "scale-110 blur-xl",
            )}
          />
        {(remaining !== null || action || watched) && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 to-transparent" />}
        <PosterHover play={showPlay && (action ? Boolean(action.play) : playable)} />
        <div className="absolute bottom-[25px] left-4 flex items-center gap-3.5">
          {/* La coche reste visible, même lorsque le bouton de lecture est masqué. */}
          {action ? (
            <>
              {!action.play && <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand text-white">{action.icon}</span>}
              <span className="text-xs font-medium text-white">{action.label}</span>
            </>
          ) : watched ? (
            <span
              title="Épisode déjà vu"
              aria-label="Épisode déjà vu"
              className="grid h-10 w-10 place-items-center rounded-full bg-brand text-white shadow-[0_6px_18px_rgba(0,0,0,0.55)]"
            >
              <CheckIcon className="h-5 w-5" />
            </span>
          ) : null}
          {!action && remaining !== null && (
            <span className="text-xs font-medium text-white">Il reste {remaining}</span>
          )}
        </div>
        {/* Barre de progression : pleine une fois l'épisode vu. */}
        {watched || percent !== null ? (
          <div className="absolute inset-x-4 bottom-[5px] h-[3px] rounded-sm bg-white/20">
            <div className="h-full rounded-sm bg-brand" style={{ width: `${watched ? 100 : percent}%` }} />
          </div>
        ) : null}
      </div>
      <div className="pt-3">
        <h4 className="truncate text-base font-semibold text-white">
          {heading ?? `Épisode ${episode.number}${showEpisodeDetails && episode.titre ? ` · ${episode.titre}` : ""}`}
        </h4>
        {/* Durée de l'épisode, toujours à droite sous la vignette
            (« 24 min ») ; la date reste seulement si elle est connue
            et qu'aucune durée n'est disponible. */}
        <p className="mt-1 flex items-center justify-between gap-2 text-xs text-muted">
          <span className="truncate">{showEpisodeDetails && episode.titre ? seasonName : "Épisode"}</span>
          <span className="shrink-0 tabular-nums">
            {episodeDuration(episode.runtime) ?? (episode.airDate || "Durée inconnue")}
          </span>
        </p>
      </div>
    </>
  );
}
