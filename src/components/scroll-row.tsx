"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

type Props = {
  children: ReactNode;
  /** Classe du conteneur défilant (largeurs de vignettes, gouttières). */
  className?: string;
  /** Ce que la rangée contient, pour l'étiquette des boutons. */
  label?: string;
  /** Gouttière nulle sur téléphone : la rangée colle au bord comme avant. */
  mobileGutter?: boolean;
  showArrows?: boolean;
};

/**
 * Rangée défilante horizontale avec flèches gauche/droite.
 *
 * Les deux flèches vivent dans une **gouttière de 52 px** réservée à côté de la
 * rangée (`lg:pl-[52px] lg:pr-[52px]`) : elles ne se superposent jamais aux
 * affiches ni aux vignettes, même en fin de course. Le conteneur défilant n'a
 * aucun décalage interne, donc `snap-start` cale chaque carte sur le bord de la
 * zone visible, pas sous une flèche.
 */
export function ScrollRow({ children, className, label = "la liste", mobileGutter = false, showArrows = true }: Props) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(true);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const update = () => {
      const overflow = scroller.scrollWidth - scroller.clientWidth > 2;
      setHasOverflow((previous) => (previous === overflow ? previous : overflow));
    };
    update();
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resizeObserver?.observe(scroller);
    const mutationObserver = typeof MutationObserver === "undefined" ? null : new MutationObserver(update);
    mutationObserver?.observe(scroller, { childList: true, subtree: true });
    window.addEventListener("resize", update);
    const frame = window.requestAnimationFrame(update);
    return () => {
      window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const arrows = showArrows && hasOverflow;

  const scrollBy = (direction: 1 | -1) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollBy({ left: direction * Math.max(280, scroller.clientWidth * 0.85), behavior: "smooth" });
  };

  return (
    // Sur téléphone (`mobileGutter`), la rangée touche le bord : les flèches
    // sont masquées là, le glissement au doigt suffit. Dès `lg`, une gouttière
    // de 52 px de chaque côté garde les flèches hors des affiches.
    <div className="group/row relative">
      <div
        ref={scrollerRef}
        className={cn(
          "no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-2 sm:gap-5 lg:scroll-px-[52px]",
          arrows
            ? mobileGutter ? "mx-0 lg:mx-[52px]" : "mx-[48px] lg:mx-[52px]"
            : "mx-0",
          className,
        )}
      >
        {children}
      </div>

      {arrows && <>
      <button
        type="button"
        aria-label={`Faire défiler ${label} vers la gauche`}
        onClick={() => scrollBy(-1)}
        style={{ left: "4px" }}
        className="absolute top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white bg-white text-brand opacity-0 shadow-[0_4px_16px_rgba(165,17,32,0.35)] backdrop-blur-md transition duration-300 ease-out hover:border-brand hover:bg-brand hover:text-white focus-visible:border-brand focus-visible:bg-brand focus-visible:text-white focus-visible:opacity-100 group-hover/row:opacity-100 lg:grid"
      >
        <ChevronLeftIcon className="h-5 w-5" />
      </button>
      <button
        type="button"
        aria-label={`Faire défiler ${label} vers la droite`}
        onClick={() => scrollBy(1)}
        style={{ right: "4px" }}
        className="absolute top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white bg-white text-brand opacity-0 shadow-[0_4px_16px_rgba(165,17,32,0.35)] backdrop-blur-md transition duration-300 ease-out hover:border-brand hover:bg-brand hover:text-white focus-visible:border-brand focus-visible:bg-brand focus-visible:text-white focus-visible:opacity-100 group-hover/row:opacity-100 lg:grid"
      >
        <ChevronRightIcon className="h-5 w-5" />
      </button>
      </>}
    </div>
  );
}
