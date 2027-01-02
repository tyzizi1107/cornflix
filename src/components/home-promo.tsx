import { PosterHover } from "./poster-hover";
import { PosterImage } from "@/components/poster-image";
import { ChevronRightIcon } from "@/components/icons";
import Link from "next/link";
import { ScrollRow } from "./scroll-row";
import type { HomeCardDisplay } from "@/lib/card-display";
import type { AnimeSummary } from "@/lib/anime-types";

export function promoTiles(animes: AnimeSummary[]) {
  const used = new Set<string>();
  const genres = [
    "Action",
    "Comédie",
    "Animation",
    "Horreur",
    "Romance",
    "Science-Fiction",
    "Drame",
    "Aventure",
    "Crime",
    "Familial",
  ];
  return genres
    .flatMap((genre) => {
      const item = animes.find(
        (a) => !used.has(a.id) && a.genres.includes(genre) && (a.banniere || a.affiche),
      );
      if (!item) return [];
      used.add(item.id);
      return [{ genre, image: item.banniere || item.affiche, portrait: item.affiche }];
    })
    .slice(0, 6);
}

export function HomePromo({ tiles, title = "Explorer par genre", display }: {
  tiles: ReturnType<typeof promoTiles>;
  title?: string;
  display?: HomeCardDisplay;
}) {
  if (!tiles.length) return null;
  return (
    <section>
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-[30px]">
          {title}
        </h2>
        <Link
          href="/catalogue"
          aria-label="Catalogue"
          title="Catalogue"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-white"
        >
          <ChevronRightIcon className="size-5" />
        </Link>
      </div>
      <ScrollRow label={title} mobileGutter>
        {tiles.map(({ genre, image, portrait }) => (
          <Link
            key={genre}
            href={"/catalogue?genre=" + encodeURIComponent(genre)}
            className="group relative isolate flex cf-hover-poster cf-card-rail cf-home-card-media items-end overflow-hidden rounded-2xl border border-line bg-panel p-4" data-default-format={display?.format ?? "landscape"}
          >
            <PosterImage
              src={display?.format === "portrait" ? portrait || image : image}
              fallbackSrc={image}
              sizes={`(max-width: 640px) 90vw, ${display?.width ?? 440}px`}
              alt=""
              className="absolute inset-0 -z-20 size-full object-cover object-[center_30%] motion-safe:transition-transform motion-safe:duration-500 group-hover:scale-105"
            />
            <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black via-black/40 to-black/5" />
            <PosterHover />
            <span className="relative rounded-full bg-brand px-3 py-1.5 text-xs font-bold text-white transition group-hover:bg-white group-hover:text-brand sm:text-sm">
              {genre}
            </span>
          </Link>
        ))}
      </ScrollRow>
    </section>
  );
}
