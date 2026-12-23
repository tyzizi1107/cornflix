import type { ReactNode } from "react";
import { PosterImage } from "./poster-image";
import { FigPlayIcon } from "./figma-icons";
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
  action?: { icon: ReactNode; label: string };
};

export function EpisodeCard({ episode, seasonName, saved, isCurrent, hideEpisodeImages, showEpisodeDetails, heading, action }: Props) {
  const image = episode.still;
  const watched = episodeCompleted(saved);
  const percent = saved?.duration && saved.position ? Math.min(100, saved.position / saved.duration * 100) : null;
  const remaining = isCurrent || !watched ? remainingTime(saved) : null;
  return (
    <>
      <div className="relative aspect-[424/167] overflow-hidden rounded-lg bg-panel">
        <PosterImage episode={episode.number}
            src={image}
            alt=""
            className={cn(
              "h-full w-full object-cover transition duration-500 group-hover/cw:scale-[1.03]",
              hideEpisodeImages && image && "scale-110 blur-xl",
            )}
          />
        {image && <div className="absolute inset-0 bg-gradient-to-b from-bg/0 via-bg/5 to-bg/95" />}
        <div className="absolute bottom-[25px] left-4 flex items-center gap-3.5">
          {/* Épisode vu : la coche prend la place du bouton lecture ;
              sinon le bouton lecture habituel. */}
          {action ? (
            <>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand text-white group-hover/cw:bg-white group-hover/cw:text-brand">{action.icon}</span>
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
          ) : (
            <span className="grid h-10 w-10 place-items-center rounded-full bg-brand text-white group-hover/cw:bg-white group-hover/cw:text-brand">
              <FigPlayIcon className="h-5 w-5" />
            </span>
          )}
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
