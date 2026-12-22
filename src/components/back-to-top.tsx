"use client";

import { useEffect, useState } from "react";
import { ArrowUpIcon } from "@/components/icons";

/** Seuil de défilement (px) à partir duquel le bouton apparaît. */
const SHOW_AFTER = 200;
/** Marge entre le bas de l'écran et le bouton. */
const BASE_BOTTOM_MOBILE = 20;
const BASE_BOTTOM_DESKTOP = 32;
/** Espace conservé entre le bouton et le haut du footer. */
const FOOTER_GAP = 16;

export function BackToTop() {
  const [visible, setVisible] = useState(false);
  const [bottom, setBottom] = useState(BASE_BOTTOM_DESKTOP);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setVisible(window.scrollY > SHOW_AFTER);

      // Le bouton reste fixe en bas à droite, mais dès que le footer entre à
      // l'écran il remonte avec lui pour ne jamais passer par-dessus.
      const base = window.innerWidth >= 640 ? BASE_BOTTOM_DESKTOP : BASE_BOTTOM_MOBILE;
      const footer = document.querySelector("footer");
      const footerTop = footer?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY;
      const footerVisible = window.innerHeight - footerTop;
      setBottom(Math.max(base, footerVisible + FOOTER_GAP));
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label="Revenir en haut de la page"
      style={{ bottom: `${bottom}px` }}
      className={`fixed right-4 z-50 inline-flex items-center gap-2 rounded-full border border-line bg-brand px-4 py-3 text-sm font-semibold text-white shadow-[0_12px_30px_-10px_rgba(0,0,0,0.8)] transition-[opacity,transform] duration-200 sm:right-8 ${
        visible
          ? "translate-y-0 opacity-100"
          : "pointer-events-none translate-y-3 opacity-0"
      }`}
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
    >
      <ArrowUpIcon className="h-4 w-4" />
      <span>Revenir en haut</span>
    </button>
  );
}
