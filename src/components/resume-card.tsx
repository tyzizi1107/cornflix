"use client";

import Link from "next/link";
import { FigPlayIcon } from "@/components/figma-icons";
import { PosterImage } from "@/components/poster-image";

type Props = {
  href: string;
  title: string;
  subtitle: string;
  image: string | null;
  overlayText?: string;
  progress: number | null;
  onRemove: () => void;
  episode?: number;
  blurImage?: boolean;
  watchPosition?: number;
};

/** Présentation commune aux reprises de visionnage et de lecture. */
export function ResumeCard({
  href, title, subtitle, image, overlayText, progress, onRemove,
  episode, blurImage, watchPosition,
}: Props) {
  return (
    <div className="group group/cw relative w-[300px] shrink-0 snap-start lg:w-[calc((100%-40px)/3)]">
      <Link href={href} data-watch-position={watchPosition} className="block">
        <div className="relative aspect-[424/167] overflow-hidden rounded-lg bg-panel">
          <PosterImage
            src={image}
            alt=""
            episode={episode}
            className={`h-full w-full object-cover transition duration-500 group-hover/cw:scale-[1.03] ${blurImage ? "scale-110 blur-xl" : ""}`}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-bg/0 via-bg/5 to-bg/95" />
          <div className="absolute bottom-[25px] left-4 right-4 flex items-center gap-3.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand text-white group-hover/cw:bg-white group-hover/cw:text-brand">
              <FigPlayIcon className="h-5 w-5" />
            </span>
            {overlayText && <span className="truncate text-xs font-medium text-white">{overlayText}</span>}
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
