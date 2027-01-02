"use client";

import { PosterHover } from "./poster-hover";
import { PosterImage } from "@/components/poster-image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AnimeDetailHero } from "@/components/anime-detail-hero";
import { ChevronRightIcon } from "@/components/icons";
import { typeLabel, isFilm, type AnimeSummary, type SeasonIndex, detailHref } from "@/lib/anime-types";
import { useOptionalAuth } from "@/components/auth/auth-provider";
import { cn } from "@/lib/utils";

export type HeroItem = {
  anime: AnimeSummary;
  playHref?: string;
  seasons?: SeasonIndex[];
};

export function HeroCarousel({ items }: { items: HeroItem[] }) {
  const auth = useOptionalAuth();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [reduced, setReduced] = useState(false);
  const manual = reduced || auth?.user?.preferences.reduceMotion;

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (paused || interacting || manual || items.length < 2) return;
    const timer = setTimeout(() => setIndex((index + 1) % items.length), 8000);
    return () => clearTimeout(timer);
  }, [items.length, index, paused, interacting, manual]);

  if (!items.length) return <EmptyHero />;
  const active = index % items.length;
  const { anime, seasons, playHref } = items[active];
  const choose = (next: number) => setIndex((next + items.length) % items.length);
  return (
    <section
      aria-label="À la une"
      aria-roledescription="carrousel"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setInteracting(true);
      }}
      onPointerLeave={() => setInteracting(false)}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false); }}
      onFocusCapture={(event) => {
        if (event.target.matches(":focus-visible")) setPaused(true);
      }}
    >
      <AnimeDetailHero
        animeId={anime.id}
        animeType={anime.type}
        featuredHref={detailHref(anime.id, anime.type)}
        titre={anime.titre}
        logo={anime.logo}
        synopsis={anime.synopsis}
        image={anime.banniere || anime.affiche}
        year={/^\d{4}/.test(anime.date) ? Number(anime.date.slice(0, 4)) : null}
        typeLabel={typeLabel(anime.type)}
        genres={anime.genres}
        playHref={playHref ?? null}
        isMovie={isFilm(anime.type)}
        seasons={seasons ?? []}
        score={anime.score}
        status={anime.status ?? null}
      />
      {items.length > 1 && (
        <div className="relative mx-auto flex max-w-[1480px] items-center justify-center gap-3 px-4 sm:px-6 lg:px-10">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {items.map(({ anime: item }, i) => (
              <button
                key={item.id}
                type="button"
                aria-label={`Voir ${item.titre}`}
                aria-pressed={i === active}
                onClick={() => choose(i)}
                className={cn(
                  "relative cf-hover-poster cf-landscape-media w-[15vw] max-w-24 overflow-hidden rounded-lg border-2 transition sm:rounded-xl",
                  i === active ? "border-brand" : "border-transparent opacity-55 hover:opacity-100",
                )}
              >
                {item.banniere || item.affiche ? (
                  <PosterImage
                    src={item.banniere || item.affiche}
                    alt=""
                    className="size-full object-cover"
                  />
                ) : (
                  i + 1
                )}
                <PosterHover />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function EmptyHero() {
  return (
    <section className="hero-canvas relative mx-auto flex min-h-[490px] w-[calc(100%-2rem)] max-w-[1376px] items-center overflow-hidden rounded-[1.4rem] border border-line bg-bg-soft sm:w-[calc(100%-3rem)] sm:rounded-[2rem]">
      <div className="relative w-full px-5 py-14 sm:px-10 lg:px-14">
        <h1 className="font-display text-4xl font-semibold leading-tight tracking-tight text-white sm:text-6xl">
          Catalogue en préparation
        </h1>
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted sm:text-base">
          Aucun titre n’est disponible pour le moment.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link
            href="/catalogue"
            className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-6 text-sm font-bold text-white transition hover:brightness-105"
          >
            Ouvrir le catalogue
            <ChevronRightIcon className="h-4 w-4" />
          </Link>
          <Link
            href="/calendrier"
            className="inline-flex h-11 items-center rounded-full border border-line px-5 text-sm font-medium text-white/80 transition hover:border-white/25 hover:text-white"
          >
            Voir le calendrier
          </Link>
        </div>
      </div>
    </section>
  );
}
