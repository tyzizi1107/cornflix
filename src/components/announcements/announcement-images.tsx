"use client";

import type { AnnouncementImage } from "@/lib/db-types";
import { cn } from "@/lib/utils";
import { LazyImage } from "@/components/lazy-image";

export const ANNOUNCEMENT_IMAGE_EVENT = "cornflix:announcement-image";

export function AnnouncementImages({images,compact=false}:{images?:AnnouncementImage[];compact?:boolean}) {
  if(!images?.length) return null;
  return <div className={cn("mt-3 grid gap-2",compact ? "grid-cols-2" : images.length>1 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}>
    {images.map((image,index)=><button key={image.id} type="button"
      onClick={()=>window.dispatchEvent(new CustomEvent(ANNOUNCEMENT_IMAGE_EVENT,{detail:{images,index}}))}
      aria-label={`Afficher ${image.name} en grand`} aria-haspopup="dialog"
      className="block cursor-zoom-in overflow-hidden rounded-xl border border-line bg-black/20 transition hover:border-brand/50 focus-visible:outline-2 focus-visible:outline-brand">
      <LazyImage src={image.url} alt={image.name} width={image.width} height={image.height}
        className={cn("block w-full object-contain transition-opacity duration-300",compact?"max-h-28":"max-h-[420px]")} />
    </button>)}
  </div>;
}
