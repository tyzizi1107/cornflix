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
  started?: boolean;
  fresh?: boolean;
  priority?: boolean;
  hd?: boolean;
};

export function TitlePoster({ title, poster, fallbackPoster, type, year, score, started, fresh, priority, hd = false }: Props) {
  const src =
    poster?.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/original\//, "https://image.tmdb.org/t/p/w500/") ?? null;
  return (
    <>
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-line bg-panel transition group-hover:border-brand/70 sm:rounded-2xl">
        <PosterImage
          src={src}
          fallbackSrc={fallbackPoster}
          alt={title}
          priority={priority}
          sizes="(max-width: 640px) 46vw, (max-width: 900px) 30vw, (max-width: 1280px) 22vw, 240px"
          className="motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-105"
        />
        <div className="pointer-events-none absolute inset-0 bg-black/0 transition-colors duration-300 group-hover:bg-black/25" aria-hidden="true" />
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
      </div>
      <p className="mt-2.5 truncate text-sm font-bold text-ink transition group-hover:text-brand-2" title={title}>
        {title}
      </p>
      <div className="mt-1 flex items-center justify-between gap-1 text-xs text-muted">
        <span className="truncate">
          {typeLabel(type)}
          {year ? ` · ${year}` : ""}
        </span>
        {score !== null && score > 0 && <StarRating score={score} size="text-[11px]" className="shrink-0" />}
      </div>
    </>
  );
}
