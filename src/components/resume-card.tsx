"use client";

import Link from "next/link";
import { FigPlayIcon } from "@/components/figma-icons";
import { PosterImage } from "@/components/poster-image";

type Props = {
  href: string;
  prefetchHref?: string;
  title: string;
  subtitle: string;
  image: string | null;
  fallbackImage?: string | null;
  overlayText?: string;
  progress: number | null;
  onRemove: () => void;
  episode?: number;
  blurImage?: boolean;
  watchPosition?: number;
  portrait?: boolean;
};

/** Présentation commune aux reprises de visionnage et de lecture. */
export function ResumeCard({
  href, prefetchHref, title, subtitle, image, fallbackImage, overlayText, progress, onRemove,
  episode, blurImage, watchPosition, portrait = false,
}: Props) {
  return (
    <div className={`group group/cw relative shrink-0 snap-start ${portrait ? "w-[148px] sm:w-[190px] lg:w-[calc((100%-80px)/5)] xl:w-[calc((100%-100px)/6)]" : "w-[300px] lg:w-[calc((100%-40px)/3)]"}`}>
      <Link href={href} prefetch={false} data-prefetch-href={prefetchHref} data-watch-position={watchPosition} className="block">
        <div className={`relative overflow-hidden rounded-lg bg-panel ${portrait ? "aspect-[2/3]" : "aspect-[424/167]"}`}>
          <PosterImage
            src={image}
            fallbackSrc={fallbackImage}
            landscape={!portrait}
            alt=""
            episode={episode}
            fit={portrait ? "contain" : "cover"}
            className={`h-full w-full transition duration-500 group-hover/cw:scale-[1.03] ${blurImage ? "scale-110 blur-xl" : ""}`}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-bg/0 via-bg/5 to-bg/95" />
          <div className={`absolute flex items-center ${portrait ? "bottom-4 left-3 right-3 gap-2" : "bottom-[25px] left-4 right-4 gap-3.5"}`}>
            <span className={`grid shrink-0 place-items-center rounded-full bg-brand text-white group-hover/cw:bg-white group-hover/cw:text-brand ${portrait ? "size-8 sm:size-10" : "size-10"}`}>
              <FigPlayIcon className="h-5 w-5" />
            </span>
            {overlayText && <span className={`${portrait ? "min-w-0" : "truncate"} text-xs font-medium text-white`}>{overlayText}</span>}
          </div>
          {progress !== null && (
            <div className="absolute inset-x-4 bottom-[5px] h-[3px] rounded-sm bg-[#59564d]">
              <div className="h-full rounded-sm bg-brand" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>
        <div className="pr-8 pt-3">
          <h3 className="truncate text-base font-semibold text-white">{title}</h3>
          <p className="mt-1 truncate text-xs text-muted">{subtitle}</p>
        </div>
      </Link>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Retirer ${title} de la reprise`}
        className="absolute bottom-[26px] right-0 text-base font-bold leading-none text-muted transition hover:text-white"
      >
        •••
      </button>
    </div>
  );
}
