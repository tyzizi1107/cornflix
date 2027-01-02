"use client";

import { useCallback, useState } from "react";
import { cn } from "@/lib/utils";

const displayed = new Set<string>();
/** Les affiches commencent à charger juste avant d'entrer dans l'écran. */
const LAZY_ROOT_MARGIN = "200px 200px";

type Props = {
  src: string | null;
  fallbackSrc?: string | null;
  landscape?: boolean;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  episode?: number;
  fit?: "cover" | "contain";
  /** Largeur réellement affichée, pour les tailles d’affiche TMDB. */
  sizes?: string;
};

export function PosterImage(props: Props) {
  return <Thumbnail key={props.src} {...props} />;
}

function Thumbnail({ src, fallbackSrc, landscape, alt, className, fallbackClassName, episode, fit = "cover", sizes, eager = false }: Props & { eager?: boolean }) {
  // Le serveur et le premier rendu client doivent toujours produire "pending".
  // Le cache navigateur ne peut être consulté qu'une fois l'image montée.
  const [state, setState] = useState<"pending" | "ready" | "cached" | "failed">("pending");
  // Hors écran, aucune requête n'est faite : le `src` n'est posé qu'une fois
  // l'affiche assez proche pour apparaître au défilement.
  const [inView, setInView] = useState(eager);

  const ready = useCallback(() => {
    if (src) displayed.add(src);
    if (displayed.size > 1200) displayed.delete(displayed.values().next().value!);
    setState(current => current === "cached" ? current : "ready");
  }, [src]);

  // React 19 accepte une fonction de nettoyage renvoyée par une ref :
  // l'observateur est ainsi déconnecté au démontage ou au changement de cible.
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
    if (inView) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const current = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting || entry.intersectionRatio > 0)) return;
      current.disconnect();
      setInView(true);
    }, { rootMargin: LAZY_ROOT_MARGIN });
    current.observe(image);
    return () => current.disconnect();
  }, [src, ready, inView]);

  if (!src || state === "failed") {
    if (fallbackSrc && fallbackSrc !== src) {
      return <Thumbnail key={fallbackSrc} src={fallbackSrc} landscape={landscape} alt={alt} className={className} fallbackClassName={fallbackClassName} episode={episode} fit={fit} sizes={sizes} eager={eager || state === "failed"} />;
    }
    const preview = episode != null;
    const fallback = preview
      ? { src: "/images/apercu-indisponible.png", alt: "Aperçu non disponible" }
      : landscape
        ? { src: "/images/visuel-indisponible.png", alt: "Visuel non disponible" }
        : { src: "/images/affiche-indisponible.png", alt: "Affiche non disponible" };
    return (
      <span className={cn("relative block size-full bg-black", fallbackClassName)}>
        <img
          src={fallback.src}
          alt={fallback.alt}
          loading={eager ? "eager" : "lazy"}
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
      src={inView ? src : undefined}
      srcSet={inView && sizes && /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//.test(src)
        ? [185, 342, 500, 780].map(width => `${src.replace(/\/t\/p\/(?:original|w\d+)\//, `/t/p/w${width}/`)} ${width}w`).join(", ")
        : undefined}
      sizes={inView ? sizes : undefined}
      alt={alt}
      loading={inView ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      data-thumbnail={state}
      ref={bindImage}
      onLoad={ready}
      onError={() => setState("failed")}
      className={cn(
        "h-full w-full transition-opacity duration-300",
        fit === "contain" ? "object-contain" : "object-cover",
        state === "pending" ? "opacity-0" : "opacity-100",
        className,
      )}
    />
  );
}
