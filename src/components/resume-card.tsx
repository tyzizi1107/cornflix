"use client";

import { PosterHover } from "./poster-hover";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useHomeCardDisplay } from "./home-card-display";
import { PosterImage } from "@/components/poster-image";
import { cn } from "@/lib/utils";

export type ResumeMenuAction = {
  label: string;
  href?: string;
  onClick?: () => void;
  danger?: boolean;
};

type Props = {
  href: string;
  prefetchHref?: string;
  title: string;
  subtitle: string;
  image: string | null;
  fallbackImage?: string | null;
  overlayText?: string;
  progress: number | null;
  menuActions: ResumeMenuAction[];
  episode?: number;
  blurImage?: boolean;
  watchPosition?: number;
  portrait?: boolean;
  portraitImage?: string | null;
  landscapeImage?: string | null;
};

/** Présentation commune aux reprises de visionnage et de lecture. */
export function ResumeCard({
  href, prefetchHref, title, subtitle, image, fallbackImage, overlayText, progress, menuActions,
  episode, blurImage, watchPosition, portrait: defaultPortrait = false, portraitImage, landscapeImage,
}: Props) {
  const display = useHomeCardDisplay();
  const portrait = display ? display.format === "portrait" : defaultPortrait;
  const chosenImage = (portrait ? portraitImage : landscapeImage) || image;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ left: number; up: boolean; top?: number; bottom?: number } | null>(null);
  const menuOpen = menu !== null;

  const openMenu = () => {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const width = 208;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
    const up = rect.top > 240;
    setMenu(up
      ? { left, up, bottom: window.innerHeight - rect.top + 8 }
      : { left, up, top: rect.bottom + 8 });
  };

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMenu(null); };
    const dismiss = () => setMenu(null);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [menuOpen]);

  const itemClass = (danger?: boolean) => cn(
    "flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium transition hover:bg-white hover:text-brand",
    danger ? "text-brand-2" : "text-ink",
  );

  return (
    <div className="group group/cw relative cf-card-rail" data-default-format={portrait ? "portrait" : "landscape"}>
      <Link href={href} prefetch={false} data-prefetch-href={prefetchHref} data-watch-position={watchPosition} className="block">
        <div className="relative cf-hover-poster overflow-hidden rounded-xl bg-panel cf-home-card-media" data-default-format={portrait ? "portrait" : "landscape"}>
          <PosterImage
            src={chosenImage}
            fallbackSrc={fallbackImage}
            landscape={!portrait}
            alt=""
            episode={episode}
            fit={portrait && defaultPortrait ? "contain" : "cover"}
            sizes={`(max-width: 640px) ${portrait ? "46vw" : "90vw"}, ${display?.width ?? (portrait ? 250 : 440)}px`}
            className={`h-full w-full transition duration-500 group-hover/cw:scale-[1.03] ${blurImage && chosenImage === image ? "scale-110 blur-xl" : ""}`}
          />
          {overlayText && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 to-transparent" />}
          <PosterHover play />
          <div className={`absolute flex items-center ${portrait ? "bottom-4 left-3 right-3 gap-2" : "bottom-[25px] left-4 right-4 gap-3.5"}`}>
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
        ref={buttonRef}
        type="button"
        onClick={() => { if (menuOpen) setMenu(null); else openMenu(); }}
        aria-label={`Actions pour ${title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className={cn(
          "absolute bottom-[22px] right-0 grid size-8 place-items-center rounded-lg text-base font-bold leading-none text-muted transition hover:bg-panel-2 hover:text-white",
          menuOpen && "bg-panel-2 text-white",
        )}
      >
        •••
      </button>
      {menu && typeof document !== "undefined" && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions pour ${title}`}
          style={{
            position: "fixed",
            left: menu.left,
            ...(menu.up ? { bottom: menu.bottom } : { top: menu.top }),
            zIndex: 80,
          }}
          className="w-52 rounded-xl border border-line bg-bg-soft p-1.5 shadow-[0_24px_60px_-24px_rgba(0,0,0,.9)]"
        >
          {menuActions.map((action) => action.href ? (
            <Link
              key={action.label}
              href={action.href}
              prefetch={false}
              role="menuitem"
              onClick={() => setMenu(null)}
              className={itemClass(action.danger)}
            >
              {action.label}
            </Link>
          ) : (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              onClick={() => { setMenu(null); action.onClick?.(); }}
              className={itemClass(action.danger)}
            >
              {action.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
