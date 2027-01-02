"use client";

import { PosterHover } from "./poster-hover";
import { EpisodeCard } from "./episode-card";
import { SeasonPosters } from "./season-posters";
import { ScrollRow } from "./scroll-row";
import { ArrowLeftIcon, CheckIcon, PlayIcon, PlusIcon, SearchIcon, SkipNextIcon } from "./icons";
import { useEffect, useState } from "react";
import type { SearchHit } from "@/app/api/recherche/route";
import { partyItemFromHref, partyMediaPath, type PartyItem } from "@/lib/watch-party";
import type { useWatchParty } from "./use-watch-party";
import { useAuth } from "./auth/auth-provider";
import { PosterImage } from "./poster-image";
import { getClientCached, peekClientCache } from "@/lib/client-cache";
import { normalizeTitle } from "@/lib/title-search";
import type { EpisodeAvailability, SeasonIndex } from "@/lib/anime-types";

type Episode = Pick<EpisodeAvailability, "number" | "titre" | "still" | "runtime" | "airDate">;
type Season = Pick<SeasonIndex, "slug" | "name" | "affiche"> & { episodes: Episode[] };
type ProgrammeDetails = { title?: string; poster?: string | null; backdrop?: string | null; seasons: Season[] };
type Results = Partial<ProgrammeDetails> & { hits?: SearchHit[] };

function detailUrl(id: string) {
  return "/api/watch-party/episodes?id=" + encodeURIComponent(id);
}

function loadProgrammeDetails(id: string) {
  const url = detailUrl(id);
  return getClientCached<ProgrammeDetails>(url, 90_000, async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Fiche indisponible");
    return response.json();
  });
}

function mediaParts(media: string) {
  const parts = partyMediaPath(media)?.split("/");
  return parts ? { id: decodeURIComponent(parts[2]), slug: decodeURIComponent(parts[3]), number: Number(parts[4]) } : null;
}

export function PartyProgramme({
  party,
  nextHref,
}: {
  party: ReturnType<typeof useWatchParty>;
  nextHref?: string;
}) {
  const { user } = useAuth();
  const { room, pending } = party;
  const [query, setQuery] = useState("");
  const [series, setSeries] = useState<SearchHit | null>(null);
  const [slug, setSlug] = useState("");
  const [filter, setFilter] = useState("");
  const [result, setResult] = useState<Results | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState("");
  const term = query.trim();
  const url = series
    ? detailUrl(series.id)
    : term.length >= 2
      ? "/api/recherche?limit=16&q=" + encodeURIComponent(term)
      : "";
  useEffect(() => {
    setResult(null);
    setError(false);
    if (!url) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const data = series ? await loadProgrammeDetails(series.id) : await fetch(url, { signal: controller.signal }).then(response => {
            if (!response.ok) throw new Error();
            return response.json();
          });
          if (!controller.signal.aborted) setResult(data);
        } catch {
          if (!controller.signal.aborted) setError(true);
        }
      },
      series ? 0 : 250,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [url, series, retry]);
  if (!room) return null;
  const state = (media: string) =>
    media === room.media ? "En cours" : room.queue.some((item) => item.media === media) ? "Ajouté" : "";
  const add = async (item: PartyItem) => {
    if (pending || state(item.media)) return;
    setNotice("");
    if (await party.action({ action: "queue", ...item, title: item.title.slice(0, 200) })) setNotice("✓ Ajouté au programme · " + item.title);
  };
  const next =
    nextHref && partyItemFromHref(nextHref, "Épisode " + nextHref.split("?")[0].split("/").at(-1), room.language);
  const playing = mediaParts(room.media);
  const currentSeason = series?.id === playing?.id ? playing?.slug : undefined;
  const season = result?.seasons?.find(s => s.slug === (slug || currentSeason)) ?? result?.seasons?.[0];
  const episodeQuery = normalizeTitle(filter);
  const episodes = season?.episodes.filter(ep => !episodeQuery || String(ep.number).includes(episodeQuery) || normalizeTitle(ep.titre ?? "").includes(episodeQuery));
  const field =
    "w-full min-w-0 rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/35 focus:border-white/35";
  const addControl =
    "grid size-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.06] text-white/80 transition group-[:enabled:hover]:border-brand group-[:enabled:hover]:bg-brand group-[:enabled:hover]:text-white";
  if (room.queue.length >= 12)
    return (
      <p role="status" className="text-xs text-muted">
        Programme complet · 12 titres
      </p>
    );
  return (
    <div className="space-y-3">
      {next && !series && !term && !state(next.media) && (
        <button
          type="button"
          disabled={pending}
          onClick={() => add(next)}
          className="group flex w-full items-center gap-3 rounded-2xl border border-brand/35 bg-brand/[0.09] p-3 text-left transition hover:border-brand hover:bg-brand/20 disabled:opacity-50"
        >
          <SkipNextIcon className="size-4 shrink-0 text-[#ffabab]" />
          <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold text-white">Ajouter l’épisode suivant</span><span className="mt-1 block text-[11px] text-white/50">{next.title}</span></span>
          <span className={addControl}><PlusIcon className="size-4" /></span>
        </button>
      )}
      {series ? (
        <>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg py-1 text-xs font-semibold text-white/60 hover:text-white"
            onClick={() => {
              setSeries(null);
              setNotice("");
            }}
          >
            <ArrowLeftIcon className="size-4" /> Résultats
          </button>
          <div className="flex items-center gap-2.5 rounded-xl bg-white/[0.04] p-2"><span className="aspect-[2/3] w-9 shrink-0 overflow-hidden rounded-md"><PosterImage src={series.poster ?? null} alt="" className="size-full object-cover" /></span><p className="line-clamp-2 text-sm font-semibold">{series.title}</p></div>
          {season && (
            <>
              {result.seasons.length > 1 && <SeasonPosters seasons={result.seasons} focused={season.slug} compact
                onSelect={value => { setSlug(value); setFilter(""); }} />}
              <div className="pt-1">
                <h3 className="text-base font-bold">Épisodes</h3>
                <p className="mt-1 text-xs text-muted">{season.name} · {season.episodes.length} épisode{season.episodes.length === 1 ? "" : "s"}</p>
              </div>
              <input
                type="search"
                aria-label="Filtrer les épisodes"
                className={field}
                placeholder="Numéro ou titre de l’épisode"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </>
          )}
        </>
      ) : (
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-white/40" />
          <input
            type="search"
            aria-label="Rechercher un programme"
            className={field + " pl-9"}
            placeholder="Film, série ou anime"
            maxLength={120}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setNotice("");
            }}
          />
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-white/[0.05] px-2.5 py-2 text-xs text-white/75">
          {notice}
        </p>
      )}
      {error ? (
        <button type="button" className="text-sm text-brand-2" onClick={() => setRetry(retry + 1)}>
          Chargement impossible · Réessayer
        </button>
      ) : url && !result ? (
        <p role="status" className="text-xs text-muted">
          Chargement…
        </p>
      ) : null}
      {url && result && (
        <div key={url + slug + filter} className={series ? "space-y-5" : "space-y-2"}>
          {!series && <h4 className="px-1 text-[11px] font-semibold text-white/45">Résultats de recherche</h4>}
          {!series && (result.hits?.some((hit) => hit.type !== "manga") ?? false) && (
            <ScrollRow label="les résultats" mobileGutter className="py-1">
              {result.hits.filter((hit) => hit.type !== "manga").map((hit) => {
                const film = hit.type === "film";
                const media = JSON.stringify([hit.id, "film", 1]);
                const label = film ? state(media) : "";
                return (
                  <button
                    key={hit.id}
                    type="button"
                    disabled={film && (pending || !!label)}
                    aria-label={`${hit.title} · ${label || (film ? "Ajouter" : "Choisir un épisode")}`}
                    aria-pressed={film ? !!label : undefined}
                    title={hit.title}
                    className="group/season w-[clamp(3.5rem,15dvh,6rem)] shrink-0 self-start snap-start rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:cursor-default"
                    onClick={() => {
                      if (film) void add({ media, title: hit.title, language: room.language });
                      else {
                        setSeries(hit);
                        setSlug("");
                        setFilter("");
                        setNotice("");
                      }
                    }}
                  >
                    <span className="relative block cf-hover-poster cf-poster-media overflow-hidden rounded-xl bg-black transition-shadow group-hover/season:ring-2 group-hover/season:ring-white group-aria-pressed/season:ring-2 group-aria-pressed/season:ring-brand group-aria-pressed/season:ring-offset-2 group-aria-pressed/season:ring-offset-bg">
                      <PosterImage src={hit.poster?.replace(/\/t\/p\/(original|w500)\//, "/t/p/w342/") ?? null} alt="" className="object-contain!" />
                      <PosterHover />
                      {label && <span className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-brand text-white"><CheckIcon className="size-3.5" /></span>}
                    </span>
                    <span className="mt-2 block truncate text-xs font-bold group-aria-pressed/season:text-brand-2">{hit.title}</span>
                    <span className="block truncate text-[10px] text-muted">
                      {label || (film ? "Film" : hit.type === "anime" ? "Anime" : "Série")}{!label && hit.year ? ` · ${hit.year}` : ""}
                    </span>
                  </button>
                );
              })}
            </ScrollRow>
          )}
          {series &&
            episodes?.map((ep) => {
              const media = JSON.stringify([series.id, season.slug, ep.number]);
              const label = state(media);
              return (
                <button
                  type="button"
                  className="group/cw block w-full rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:cursor-default aria-[current=true]:[&>div:first-child]:ring-2 aria-[current=true]:[&>div:first-child]:ring-brand"
                  key={ep.number}
                  disabled={pending || !!label}
                  aria-current={label === "En cours" ? "true" : undefined}
                  aria-label={`Épisode ${ep.number}${ep.titre ? ` · ${ep.titre}` : ""} · ${label || "Ajouter au programme"}`}
                  onClick={() =>
                    add({
                      media,
                      title: series.title + " · " + season.name + " · Ép. " + ep.number,
                      language: room.language,
                    })
                  }
                >
                  <EpisodeCard episode={ep} seasonName={season.name}
                    showEpisodeDetails={user?.preferences.showEpisodeDetails ?? true}
                    hideEpisodeImages={user?.preferences.hideEpisodeImages ?? false}
                    isCurrent={label === "En cours"}
                    action={{ icon: label ? <CheckIcon className="size-5" /> : <PlusIcon className="size-5" />, label: label || "Ajouter au programme" }} />
                </button>
              );
            })}
          {(series ? result.seasons && !episodes?.length : result.hits?.length === 0) && (
            <p className="py-2 text-sm text-muted">{series ? "Aucun épisode trouvé." : "Aucun titre trouvé."}</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Les programmes déjà ajoutés utilisent les mêmes aperçus que le sélecteur. */
export function ProgrammeQueueCard({ entry, index, playable = false }: { entry: PartyItem; index: number; playable?: boolean }) {
  const { user } = useAuth();
  const media = mediaParts(entry.media);
  const id = media?.id;
  const [detail, setDetail] = useState<ProgrammeDetails | undefined>(() => id ? peekClientCache<ProgrammeDetails>(detailUrl(id)) : undefined);
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    loadProgrammeDetails(id).then(value => {
      if (!cancelled) setDetail(value);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [id]);

  const season = detail?.seasons?.find(item => item.slug === media?.slug);
  const episode = season?.episodes.find(item => item.number === media?.number);
  const label = playable ? "Lancer le titre suivant" : index === 0 ? "Prochain programme" : `Programme ${index + 1}`;
  const order = playable ? <PlayIcon className="size-5" /> : <span className="text-sm font-bold tabular-nums">{String(index + 1).padStart(2, "0")}</span>;
  const showTitles = user?.preferences.showEpisodeDetails ?? true;
  const heading = episode && detail?.title
    ? `${detail.title} · Épisode ${episode.number}${showTitles && episode.titre ? ` · ${episode.titre}` : ""}`
    : entry.title;

  return (
    <>
      {media && media.slug !== "film" ? (
        <EpisodeCard
          episode={episode ?? { number: media.number }}
          heading={heading}
          seasonName={season?.name ?? entry.title}
          isCurrent={false}
          showEpisodeDetails={showTitles}
          hideEpisodeImages={user?.preferences.hideEpisodeImages ?? false}
          action={{ icon: order, label, play: playable }}
        />
      ) : (
        <>
          <div className="relative cf-hover-poster cf-landscape-media overflow-hidden rounded-lg bg-panel">
            <PosterImage src={detail?.backdrop || detail?.poster || null} alt="" />
            <div className="absolute inset-0 bg-gradient-to-b from-transparent to-black/85" />
            <PosterHover />
            <div className="absolute bottom-[25px] left-4 flex items-center gap-3.5">
              {!playable && <span className="grid size-10 place-items-center rounded-full bg-brand text-white">{order}</span>}
              <span className="text-xs font-medium text-white">{label}</span>
            </div>
          </div>
          <h4 className="mt-3 truncate text-base font-semibold text-white">{entry.title}</h4>
        </>
      )}
      {entry.language && <span className="mt-2 inline-block rounded-md bg-white/[0.08] px-1.5 py-1 text-[10px] font-semibold text-white/65">{entry.language.toUpperCase()}</span>}
    </>
  );
}
