import { PosterHover } from "./poster-hover";
import { PosterImage } from "@/components/poster-image";
import { typeLabel } from "@/lib/anime-types";
import { StarRating } from "@/components/star-rating";

type Props = {
  title: string;
  poster: string | null;
  fallbackPoster?: string | null;
  type: string;
  year: number | null;
  score: number | null;
  showScore?: boolean;
  hideScoreValue?: boolean;
  started?: boolean;
  fresh?: boolean;
  hd?: boolean;
  landscape?: boolean;
  homeDisplay?: boolean;
  displayWidth?: number;
  compact?: boolean;
};

export function TitlePoster({ title, poster, fallbackPoster, type, year, score, showScore = false, hideScoreValue = false, started, fresh, hd = false, landscape = false, homeDisplay = false, displayWidth = 250, compact = false }: Props) {
  const src =
    poster?.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/original\//, "https://image.tmdb.org/t/p/w500/") ?? null;
  return (
    <>
      <div data-default-format={landscape ? "landscape" : undefined} className={`relative cf-hover-poster ${homeDisplay ? "cf-home-card-media" : "cf-poster-media"} overflow-hidden border bg-panel transition group-hover:border-brand/70 ${compact ? "rounded-lg border-white/10" : "rounded-xl border-line sm:rounded-2xl"}`}>
        <PosterImage
          src={src}
          fallbackSrc={fallbackPoster}
          landscape={landscape}
          alt={title}
          sizes={`(max-width: 640px) ${landscape ? "90vw" : "46vw"}, ${displayWidth}px`}
          className="motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-105"
        />
        <PosterHover />
        {(started || fresh) && (
          <span className={`absolute left-2 top-2 rounded-lg px-2 py-1 text-[11px] font-semibold ${started ? "bg-white text-brand shadow-sm" : "cf-tag text-white"}`}>
            {started ? "Reprendre" : "Nouveauté"}
          </span>
        )}
        {hd && (
          <span className="absolute right-2 top-2 rounded-md bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand shadow-sm">
            HD
          </span>
        )}
        {showScore && score !== null && Number.isFinite(score) && score > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2 pb-3 pt-8">
            <span className="inline-flex items-center gap-2 rounded-full bg-black/65 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md">
              <StarRating score={score} size="text-xs" />
              {!hideScoreValue && <span className="tabular-nums" aria-hidden="true">{score.toFixed(1).replace(".", ",")}</span>}
            </span>
          </div>
        )}
      </div>
      <p className={`${compact ? "mt-1.5 text-xs font-semibold" : "mt-2.5 text-sm font-bold"} truncate text-ink transition group-hover:text-brand-2`} title={title}>
        {title}
      </p>
      <div className={`${compact ? "mt-0.5 text-[10px]" : "mt-1 text-xs"} flex items-center justify-between gap-1 text-muted`}>
        <span className="truncate">
          {typeLabel(type)}
          {year ? ` · ${year}` : ""}
        </span>
      </div>
    </>
  );
}
