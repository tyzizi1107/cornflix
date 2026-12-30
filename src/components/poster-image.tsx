"use client";

import { useCallback, useState } from "react";
import { cn } from "@/lib/utils";

const displayed = new Set<string>();

type Props = {
  src: string | null;
  fallbackSrc?: string | null;
  landscape?: boolean;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  episode?: number;
  fit?: "cover" | "contain";
  /** Première rangée : charge tout de suite, sans attendre le défilement. */
  priority?: boolean;
  /** Largeur réellement affichée, pour les tailles d’affiche TMDB. */
  sizes?: string;
};

export function PosterImage(props: Props) {
  return <Thumbnail key={props.src} {...props} />;
}

function Thumbnail({ src, fallbackSrc, landscape, alt, className, fallbackClassName, episode, fit = "cover", priority = false, sizes }: Props) {
  // Le serveur et le premier rendu client doivent toujours produire "pending".
  // Le cache navigateur ne peut être consulté qu'une fois l'image montée.
  const [state, setState] = useState<"pending" | "ready" | "cached" | "failed">("pending");

  const ready = useCallback(() => {
    if (src) displayed.add(src);
    if (displayed.size > 1200) displayed.delete(displayed.values().next().value!);
    setState(current => current === "cached" ? current : "ready");
  }, [src]);

  const bindImage = useCallback((image: HTMLImageElement | null) => {
    if (!image) return;
    if (src && displayed.has(src)) {
      setState(current => current === "pending" ? "cached" : current);
    }
    // Une image peut avoir terminé son chargement avant l'hydratation.
    if (image.complete) {
      if (image.naturalWidth > 0) ready();
      else if (image.currentSrc) setState("failed");
    }
  }, [src, ready]);
  if (!src || state === "failed") {
    if (fallbackSrc && fallbackSrc !== src) {
      return <Thumbnail key={fallbackSrc} src={fallbackSrc} landscape={landscape} alt={alt} className={className} fallbackClassName={fallbackClassName} episode={episode} fit={fit} priority={priority} sizes={sizes} />;
    }
    const preview = landscape || episode != null;
    return (
      <span className={cn("relative block size-full bg-black", fallbackClassName)}>
        <img
          src={preview ? "/images/apercu-indisponible.png" : "/images/affiche-indisponible.png"}
          alt={preview ? "Aperçu non disponible" : "Affiche non disponible"}
          loading={priority ? "eager" : "lazy"}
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
      srcSet={sizes && /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//.test(src)
        ? [185, 342, 500, 780].map(width => `${src.replace(/\/t\/p\/(?:original|w\d+)\//, `/t/p/w${width}/`)} ${width}w`).join(", ")
        : undefined}
      sizes={sizes}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      referrerPolicy="no-referrer"
      data-thumbnail={state}
      ref={bindImage}
      onLoad={ready}
      onError={() => setState("failed")}
      className={cn("h-full w-full", fit === "contain" ? "object-contain" : "object-cover", className)}
    />
  );
}
