"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

const displayed = new Set<string>();

type Props = {
  src: string | null;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  episode?: number;
};

export function PosterImage(props: Props) {
  return <Thumbnail key={props.src} {...props} />;
}

function Thumbnail({ src, alt, className, fallbackClassName, episode }: Props) {
  const [state, setState] = useState<"pending" | "ready" | "failed">("pending");
  const [cached] = useState(() => !!src && displayed.has(src));
  function ready() {
    if (src) displayed.add(src);
    if (displayed.size > 1200) displayed.delete(displayed.values().next().value!);
    setState("ready");
  }
  if (!src || state === "failed") {
    return (
      <span className={cn("relative block size-full bg-black", fallbackClassName)}>
        <img
          src={episode == null ? "/images/affiche-indisponible.png" : "/images/apercu-indisponible.png"}
          alt={episode == null ? "Affiche non disponible" : "Aperçu de l’épisode non disponible"}
          loading="lazy"
          decoding="async"
          className="size-full object-contain"
        />
        {episode != null && (
          <span className="absolute right-2 top-2 z-[1] rounded-full bg-brand px-2 py-1 text-[10px] font-bold text-white">
            Ép. {episode}
          </span>
        )}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      data-thumbnail={cached ? "cached" : state}
      ref={(image) => {
        if (image?.complete && state === "pending") image.naturalWidth ? ready() : setState("failed");
      }}
      onLoad={ready}
      onError={() => setState("failed")}
      className={cn("h-full w-full object-cover", className)}
    />
  );
}
