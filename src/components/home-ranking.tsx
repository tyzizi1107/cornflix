"use client";

import Link from "next/link";
import { PendingPage } from "./pending-page";
import { useState } from "react";
import { detailHref, typeLabel, type AnimeSummary } from "@/lib/anime-types";
import { PosterImage } from "./poster-image";
import { ScrollRow } from "./scroll-row";
import { StarRating } from "./star-rating";

export function HomeRanking({
  groups,
  title = "Top 10 des mieux notés",
}: {
  groups: { label: string; items: AnimeSummary[] }[];
  title?: string;
}) {
  const [index, select] = useState(0);
  const group = groups[index] ?? groups[0];
  if (!group) return null;
  return (
    <section className="home-top-ten group/row">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-[30px]">
          {title}
        </h2>
        <div className="flex rounded-full border border-line bg-panel p-1">
          {groups.map(({ label }, i) => (
            <button
              key={label}
              aria-pressed={i === index}
              onClick={() => select(i)}
              className={
                "rounded-full px-3 py-2 text-xs font-bold transition sm:px-5 sm:text-sm " +
                (i === index ? "bg-brand text-white" : "text-muted hover:bg-white hover:text-brand")
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <ScrollRow key={group.label} label={group.label} mobileGutter>
        {group.items.map((anime, i) => (
          <Link key={anime.id} href={detailHref(anime.id, anime.type)} className="home-ranked-card group/rank">
            <PendingPage href={detailHref(anime.id, anime.type)} />
            <div className="home-rank-poster">
              <PosterImage
                src={anime.affiche}
                alt={anime.titre}
                className="transition-transform duration-500 group-hover/rank:scale-105"
              />
              <span className="home-rank-number" aria-hidden="true">
                {i + 1}
              </span>
            </div>
            <span className="home-rank-title">{anime.titre}</span>
            <span className="home-rank-meta">
              {typeLabel(anime.type)} {anime.date?.slice(0, 4)}{anime.score > 0 && <> · <StarRating score={anime.score} size="text-[10px]" className="align-middle" /></>}
            </span>
          </Link>
        ))}
      </ScrollRow>
    </section>
  );
}
