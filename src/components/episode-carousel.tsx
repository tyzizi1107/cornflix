"use client";

import { EpisodeCard } from "./episode-card";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { ScrollRow } from "@/components/scroll-row";
import { watchHref, type SeasonIndex } from "@/lib/anime-types";
import { useLibrary } from "@/lib/library";
import { PosterImage } from "./poster-image";
import { SearchIcon, CloseIcon, CheckIcon } from "./icons";
import { normalizeTitle } from "@/lib/title-search";
import { remainingTime } from "@/lib/utils";

import { episodeCompleted, episodeKey } from "@/lib/resume";
import type { AnimeLanguage } from "@/lib/anime-types";

type Props = {
  animeId: string;
  seasons: SeasonIndex[];
  language: AnimeLanguage;
};

export function EpisodeCarousel({ animeId, seasons, language }: Props) {
  const { progress, positions } = useLibrary();
  const entry = progress[animeId];
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const { user } = useAuth();
  const showTitles = user?.preferences.showEpisodeDetails ?? true;
  if (!seasons.length) return null;

  const rows = seasons.map((season) => {
    const seen = new Set<number>();
    for (const episode of season.episodes) {
      const current = entry?.season === season.slug && entry.episode === episode.number;
      const saved = positions[episodeKey(animeId, season.slug, episode.number)] ?? (current ? entry : undefined);
      if (episodeCompleted(saved)) seen.add(episode.number);
    }
    const total = season.episodes.length;
    return { season, seen, total };
  });
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const seen = rows.reduce((sum, row) => sum + row.seen.size, 0);
  // La reprise situe le lecteur dans la série, sans cocher les épisodes sautés.
  const current = rows.find((row) => row.season.slug === entry?.season);
  const active = current && (positions[episodeKey(animeId, entry.season, entry.episode)] ?? entry);
  const index = current?.season.episodes.findIndex((episode) => episode.number === entry.episode) ?? -1;
  const rank = index < 0 ? 0 : rows.slice(0, rows.indexOf(current)).reduce((sum, row) => sum + row.total, index + 1);
  const fraction = active?.duration && active.position ? Math.min(1, active.position / active.duration) : 0;
  const remaining = remainingTime(active);
  const finished = current?.seen.has(entry?.episode);
  const progressValue = rank ? rank - 1 + (finished ? 1 : fraction) : seen;
  const percent = total ? (progressValue / total) * 100 : 0;
  const percentLabel = percent > 0 && percent < 0.01 ? "< 0,01"
    : percent < 100 && percent > 99.99 ? "> 99,99"
    : percent.toLocaleString("fr-FR", { maximumFractionDigits: percent < 1 || percent > 99 ? 2 : 1 });
  const term = normalizeTitle(query);
  const number = /^(?:ep(?:isode)?\s*)?(\d+)$/.exec(term)?.[1];
  const focused = term || selected === "all" ? "" : selected || current?.season.slug || rows.find(row => row.season.episodes.length)?.season.slug;
  const visible = rows.flatMap(({ season, seen, total }) => {
    if (focused && season.slug !== focused) return [];
    const episodes = !term ? season.episodes : season.episodes.filter(episode =>
      number ? episode.number === Number(number) : showTitles && normalizeTitle(episode.titre ?? "").includes(term)
    );
    return episodes.length ? [{ season: { ...season, episodes }, complete: total > 0 && seen.size === total }] : [];
  });

  return (
    <section id="episodes" className="scroll-mt-24">
      {rank > 0 && (
        <div className="pb-2 pt-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-bold">
            <span>
              {rank ? `Épisode ${rank} sur ${total}` : `${total} épisode${total > 1 ? "s" : ""}`}
            </span>
            {rank > 0 && remaining && <span className="font-medium tabular-nums text-muted">Il reste {remaining}</span>}
            {current && focused !== current.season.slug && seasons.length > 1 && (
              <button onClick={() => { setSelected(current.season.slug); setQuery(""); }}
                className="ml-auto max-w-full truncate rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-white">
                {current.season.name}
              </button>
            )}
          </div>
          <div role="progressbar" aria-label="Avancement dans la série" aria-valuenow={percent} aria-valuemax={100} aria-valuetext={`${percentLabel} %`} className="mt-3 h-1.5 overflow-hidden rounded-full bg-line">
            <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: percent + "%", minWidth: percent > 0 ? 3 : 0 }} />
          </div>
        </div>
      )}
      {seasons.length > 1 && (
        <SeasonPosters seasons={seasons} focused={focused} onSelect={slug => {
          setSelected(slug);
          setQuery("");
        }} />
      )}
      <div className="mb-6 mt-10 flex flex-wrap items-center justify-between gap-4">
        <h2 className="flex items-center gap-3 font-display text-2xl font-bold tracking-tight sm:text-3xl">
          Épisodes
        </h2>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-panel px-4 focus-within:border-brand sm:w-64 sm:flex-none">
            <SearchIcon className="size-4 shrink-0 text-muted" />
            <input aria-label="Rechercher un épisode" value={query} onChange={event => setQuery(event.target.value)}
              placeholder={showTitles ? "Numéro ou titre" : "Numéro d’épisode"} className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted" />
            {query && <button aria-label="Effacer la recherche" onClick={() => setQuery("")}><CloseIcon className="size-4" /></button>}
          </label>
        </div>
      </div>
      {!visible.length && <div className="rounded-2xl bg-panel px-4 py-9 text-center text-muted">
        <p>Aucun épisode trouvé.</p>
        <button className="mt-4 rounded-full bg-brand px-5 py-2 text-sm font-semibold text-white" onClick={() => { setSelected("all"); setQuery(""); }}>Voir tous les épisodes</button>
      </div>}
      <div className="space-y-9">
        {visible.map(({ season, complete }) => (
          <SeasonRow key={season.slug} animeId={animeId} season={season} preferredLanguage={language} complete={complete} />
        ))}
      </div>
    </section>
  );
}

function SeasonPosters({ seasons, focused, onSelect }: {
  seasons: SeasonIndex[];
  focused?: string;
  onSelect: (slug: string) => void;
}) {
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const card = active.current;
    const row = card?.parentElement;
    if (!card || !row) return;
    const bounds = row.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    if (rect.left < bounds.left || rect.right > bounds.right) {
      row.scrollLeft += rect.left - bounds.left - (bounds.width - rect.width) / 2;
    }
  }, [focused]);

  return (
    <section aria-label="Saisons" className="mt-9">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">Saisons</h2>
        <button type="button" onClick={() => onSelect("all")} aria-pressed={!focused}
          className="text-sm font-semibold text-muted hover:text-white aria-pressed:text-brand-2">
          Toutes les saisons
        </button>
      </div>
      <ScrollRow label="les saisons" mobileGutter className="py-1">
        {seasons.map((season, index) => {
          const selected = focused === season.slug;
          const match = /^(?:Saison\s*|S)(\d+)\b\s*[-–—:]?\s*/i.exec(season.name);
          const title = match ? season.name.slice(match[0].length) : season.name;
          const label = `Saison ${match ? Number(match[1]) : index + 1}`;
          return (
            <button type="button" key={season.slug} ref={selected ? active : null}
              aria-pressed={selected} onClick={() => onSelect(season.slug)}
              className="group/season w-28 shrink-0 snap-start self-start rounded-xl text-left sm:w-36 lg:w-40">
              <span className="relative block aspect-[2/3] overflow-hidden rounded-xl bg-black transition-shadow group-hover/season:ring-2 group-hover/season:ring-white group-aria-pressed/season:ring-2 group-aria-pressed/season:ring-brand group-aria-pressed/season:ring-offset-2 group-aria-pressed/season:ring-offset-bg">
                <PosterImage src={season.affiche || null} alt="" className="object-contain!" />
              </span>
              <span className="mt-3 block text-sm font-bold group-aria-pressed/season:text-brand-2 sm:text-base">{label}</span>
              {title && <span className="block truncate text-xs text-muted sm:text-sm" title={title}>{title}</span>}
            </button>
          );
        })}
      </ScrollRow>
    </section>
  );
}

function SeasonRow({
  animeId,
  season,
  preferredLanguage, complete,
}: {
  complete: boolean;
  animeId: string;
  season: SeasonIndex;
  preferredLanguage: AnimeLanguage;
}) {
  const { progress, positions } = useLibrary();
  const { user } = useAuth();
  const hideEpisodeImages = user?.preferences.hideEpisodeImages ?? false;
  const showEpisodeDetails = user?.preferences.showEpisodeDetails ?? true;
  const entry = progress[animeId];
  const current = entry?.season === season.slug ? entry.episode : null;
  const currentCard = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const card = currentCard.current;
    const row = card?.parentElement;
    if (!card || !row) return;
    // Déplacer uniquement la rangée, sans faire défiler la page vers la saison.
    const left = row.scrollLeft + card.getBoundingClientRect().left - row.getBoundingClientRect().left;
    row.scrollTo({
      left: left - (row.clientWidth - card.offsetWidth) / 2,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.classList.contains("reduce-motion") ? "instant" : "smooth",
    });
  }, [animeId, season.slug, current, season.episodes.length]);

  return (
    <section className="relative">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold">{season.name}</h3>
        {complete && <CheckIcon aria-label="Saison terminée" className="size-4 text-brand-2" />}
        <span className="text-sm text-muted">
          {season.episodes.length} épisode{season.episodes.length > 1 ? "s" : ""}{season.year ? ` · ${season.year}` : ""}
        </span>
      </div>

      <ScrollRow label={season.name} mobileGutter>
        {season.episodes.map((episode) => {
          const playable = episode.hasVo || episode.hasVf;
          const language = preferredLanguage === "vf" && episode.hasVf ? "vf" : episode.hasVo ? "vostfr" : "vf";
          const isCurrent = current === episode.number;
          const saved = positions[episodeKey(animeId, season.slug, episode.number)] ?? (isCurrent ? entry : null);
          const card = (
            <EpisodeCard episode={episode} seasonName={season.name} saved={saved} isCurrent={isCurrent}
              hideEpisodeImages={hideEpisodeImages} showEpisodeDetails={showEpisodeDetails} />
          );

          return (
            <div
              key={episode.number}
              ref={isCurrent ? currentCard : undefined}
              className="group/cw w-[300px] shrink-0 snap-start lg:w-[calc((100%-40px)/3)]"
            >
              {playable ? (
                <Link
                  href={watchHref(animeId, season.slug, episode.number) + "?lang=" + language}
                  className="block"
                >
                  {card}
                </Link>
              ) : (
                <div className="block opacity-70">
                  {card}
                </div>
              )}
            </div>
          );
        })}
      </ScrollRow>
    </section>
  );
}
