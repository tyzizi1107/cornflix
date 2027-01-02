"use client";

import { useCallback, useState } from "react";

/** Les images commencent à charger juste avant d'entrer dans l'écran. */
const LAZY_ROOT_MARGIN = "200px 200px";

type Props = {
  src?: string | null;
  fallbackSrc?: string;
  alt: string;
  fallbackAlt?: string;
  className?: string;
  fallbackClassName?: string;
  width?: number;
  height?: number;
};

/** Image simple (photo, annonce) chargée seulement à l'approche de l'écran. */
export function LazyImage(props: Props) {
  return <LazyThumbnail key={props.src ?? ""} {...props} />;
}

function LazyThumbnail({ src, fallbackSrc, alt, fallbackAlt = "Image non disponible", className, fallbackClassName, width, height }: Props) {
  const [inView, setInView] = useState(false);
  const [state, setState] = useState<"pending" | "ready" | "failed">("pending");
  const [failed, setFailed] = useState(false);
  const target = failed ? fallbackSrc : src || fallbackSrc || null;
  const fallbackShown = !src || failed;

  const bindImage = useCallback((image: HTMLImageElement | null) => {
    if (!image) return;
    if (image.complete && image.naturalWidth > 0) setState("ready");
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
  }, [inView, target]);

  if (!target) return null;

  return (
    <img
      src={inView ? target : undefined}
      alt={fallbackShown ? fallbackAlt : alt}
      width={width}
      height={height}
      loading={inView ? "eager" : "lazy"}
      decoding="async"
      data-lazy={state}
      ref={bindImage}
      onLoad={() => setState("ready")}
      onError={() => {
        if (fallbackSrc && !failed) {
          setFailed(true);
          setState("pending");
        } else {
          setState("failed");
        }
      }}
      style={state === "ready" ? undefined : { opacity: 0 }}
      className={fallbackShown ? fallbackClassName ?? className : className}
    />
  );
}
