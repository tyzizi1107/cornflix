"use client";

import Link from "next/link";
import { useState } from "react";
import { detailHref, isAnimeType, isFilm } from "@/lib/anime-types";
import { TitlePoster } from "./title-poster";
import { useLibrary } from "@/lib/library";
import { cn } from "@/lib/utils";
import { PendingPage } from "./pending-page";

export function Biography({ text, english }: { text: string; english: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 200 || text.split("\n").length > 4;
  return <>
    {english && <p className="mb-1 text-xs text-muted">Biographie en anglais</p>}
    <p lang={english ? "en" : "fr"} className={cn("whitespace-pre-line text-sm leading-6 text-white/85 lg:text-base lg:leading-7", long && !expanded && "line-clamp-4")}>{text}</p>
    {long && <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="mt-2 text-sm font-bold text-ink hover:text-brand-2">{expanded ? "Réduire" : "Lire la suite"}</button>}
  </>;
}

type Title = { id: string; title: string; year: number | null; poster: string | null; type: string; role: string };
const filters = ["Tout", "Films", "Séries", "Animes"] as const;
function category(item: Title) {
  return isFilm(item.type) ? "Films" : isAnimeType(item.type) ? "Animes" : "Séries";
}

export function Filmography({ items }: { items: Title[] }) {
  const [filter, setFilter] = useState<typeof filters[number]>("Tout");
  const { progress } = useLibrary();
  const shown = items.filter(item => filter === "Tout" || category(item) === filter);
  return (
    <section className="mt-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h2 className="flex items-center gap-3 font-display text-2xl font-bold tracking-tight sm:text-3xl">Filmographie <span className="font-normal text-sm text-muted">{items.length}</span></h2>
        <div role="group" aria-label="Filtrer la filmographie" className="flex flex-wrap gap-5">
          {filters.map(label => {
            const count = label === "Tout" ? items.length : items.filter(item => category(item) === label).length;
            return count > 0 && <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}
              className={cn("border-b-2 py-2 text-sm font-semibold transition-colors", filter === label ? "border-brand text-white" : "border-transparent text-muted hover:text-white")}>{label}{label !== "Tout" && ` · ${count}`}</button>;
          })}
        </div>
      </div>
      {!shown.length && <p className="text-muted">Aucun titre disponible dans le catalogue pour le moment.</p>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 xl:gap-x-5">
        {shown.map(item => <Link className="group min-w-0" key={item.id} href={detailHref(item.id, item.type)} prefetch={false}>
          <PendingPage href={detailHref(item.id, item.type)} />
          <TitlePoster title={item.title} poster={item.poster} year={item.year} type={item.type} score={null} started={!!progress[item.id]} />
          {item.role && <p className="mt-1 truncate text-xs text-muted" title={item.role}>{item.role}</p>}
        </Link>)}
      </div>
    </section>
  );
}
