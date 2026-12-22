import { PosterImage } from "@/components/poster-image";
import { typeLabel } from "@/lib/anime-types";

type Props = {
  title: string;
  poster: string | null;
  type: string;
  year: number | null;
  score: number | null;
  started?: boolean;
  fresh?: boolean;
};

export function TitlePoster({ title, poster, type, year, score, started, fresh }: Props) {
  const src =
    poster?.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/original\//, "https://image.tmdb.org/t/p/w500/") ?? null;
  return (
    <>
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-line bg-panel transition group-hover:border-brand/70 sm:rounded-2xl">
        <PosterImage
          src={src}
          alt={title}
          className="motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-105"
        />
        {(started || fresh) && (
          <span className={`absolute left-2 top-2 rounded-lg px-2 py-1 text-[11px] font-semibold ${started ? "bg-white text-brand shadow-sm" : "cf-tag text-white"}`}>
            {started ? "Reprendre" : "Nouveauté"}
          </span>
        )}
      </div>
      <p className="mt-2.5 truncate text-sm font-bold text-ink transition group-hover:text-brand-2" title={title}>
        {title}
      </p>
      <div className="mt-1 flex items-center justify-between gap-1 text-xs text-muted">
        <span className="truncate">
          {typeLabel(type)}
          {year ? ` · ${year}` : ""}
        </span>
        {score > 0 && (
          <span className="shrink-0 font-semibold tabular-nums">
            <span className="text-amber-400">★</span> {score.toFixed(1)}
          </span>
        )}
      </div>
    </>
  );
}
