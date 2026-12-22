"use client";

import { SearchSelect } from "./search-select";
import { useEffect, useState } from "react";
import type { SearchHit } from "@/app/api/recherche/route";
import { partyItemFromHref, type PartyItem } from "@/lib/watch-party";
import type { useWatchParty } from "./use-watch-party";
import { useAuth } from "./auth/auth-provider";
import { PosterImage } from "./poster-image";

type Season = { slug: string; name: string; episodes: { number: number; titre?: string; still?: string }[] };
type Results = { hits?: SearchHit[]; seasons?: Season[] };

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
    ? "/api/watch-party/episodes?id=" + encodeURIComponent(series.id)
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
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok) throw new Error();
          const data = await response.json();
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
    media === room.media ? "En cours" : room.queue.some((item) => item.media === media) ? "✓ Ajouté" : "";
  const add = async (item: PartyItem) => {
    if (pending || state(item.media)) return;
    setNotice("");
    if (await party.action({ action: "queue", ...item, title: item.title.slice(0, 200) })) setNotice("✓ Ajouté au programme · " + item.title);
  };
  const next =
    nextHref && partyItemFromHref(nextHref, "Épisode " + nextHref.split("?")[0].split("/").at(-1), room.language);
  const season = result?.seasons?.find((s) => s.slug === slug) ?? result?.seasons?.[0];
  const episodes = season?.episodes.filter(
    (ep) =>
      String(ep.number).includes(filter.trim()) || ep.titre?.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const field =
    "w-full min-w-0 rounded-xl border border-line bg-bg px-3 py-2.5 text-sm outline-none focus:border-brand";
  const row =
    "group flex w-full items-center gap-2 rounded-2xl border border-line bg-bg-soft p-2 text-left text-sm transition hover:border-brand disabled:opacity-60";
  if (room.queue.length >= 12)
    return (
      <p role="status" className="text-xs text-muted">
        Programme complet · 12 titres
      </p>
    );
  return (
    <div className="space-y-2">
      {next && !state(next.media) && (
        <button
          type="button"
          disabled={pending}
          onClick={() => add(next)}
          className="w-full rounded-xl bg-brand py-2.5 text-sm font-semibold text-white"
        >
          + Ajouter l’épisode suivant
        </button>
      )}
      {series ? (
        <>
          <button
            type="button"
            className="text-xs font-semibold text-brand-2"
            onClick={() => {
              setSeries(null);
              setNotice("");
            }}
          >
            ← Résultats
          </button>
          <p className="text-sm font-bold">{series.title}</p>
          {season && (
            <>
              <SearchSelect label="Saison" icon={null} value={season.slug}
                options={result.seasons.map(s => ({ value: s.slug, label: s.name }))}
                onChange={value => { setSlug(value); setFilter(""); }} />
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
        <input
          type="search"
          aria-label="Rechercher un programme"
          className={field}
          placeholder="Rechercher un film, une série, un animé…"
          maxLength={120}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setNotice("");
          }}
        />
      )}
      {notice && (
        <p role="status" className="text-xs text-ink">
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
        <div key={url + slug + filter} className="max-h-64 space-y-1 overflow-y-auto overscroll-contain">
          {!series &&
            result.hits?.map((hit) => {
              const film = hit.type === "film";
              const media = JSON.stringify([hit.id, "film", 1]);
              const label = film ? state(media) : "";
              return (
                <button
                  key={hit.id}
                  type="button"
                  disabled={film && (pending || !!label)}
                  className={row}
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
                  <span className="h-14 w-10 shrink-0 overflow-hidden rounded-md">
                    <PosterImage src={hit.poster?.replace(/\/t\/p\/(original|w500)\//, "/t/p/w154/") ?? null} alt="" className="size-full object-cover" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="line-clamp-2">{hit.title}</strong>
                    <span className="text-xs text-muted">
                      {film ? "Film" : hit.type === "anime" ? "Animé" : "Série"}
                      {hit.year ? " · " + hit.year : ""}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-brand px-2.5 py-2 text-xs font-semibold text-white group-[:enabled:hover]:bg-white group-[:enabled:hover]:text-brand">
                    {label || (film ? "+ Ajouter" : "Épisodes ›")}
                  </span>
                </button>
              );
            })}
          {series &&
            episodes?.map((ep) => {
              const media = JSON.stringify([series.id, season.slug, ep.number]);
              const label = state(media);
              return (
                <button
                  type="button"
                  className={row}
                  key={ep.number}
                  disabled={pending || !!label}
                  onClick={() =>
                    add({
                      media,
                      title: series.title + " · " + season.name + " · Ép. " + ep.number,
                      language: room.language,
                    })
                  }
                >
                  <span className="relative aspect-video w-[28%] shrink-0 overflow-hidden rounded-lg">
                    <PosterImage episode={ep.number} src={ep.still ?? null} alt="" className={user?.preferences.hideEpisodeImages ? "scale-110 blur-xl" : undefined} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong>Ép. {ep.number}</strong>
                    <span className="line-clamp-2 text-xs text-muted">{ep.titre}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-brand px-2.5 py-2 text-xs font-semibold text-white group-[:enabled:hover]:bg-white group-[:enabled:hover]:text-brand">{label || "+ Ajouter"}</span>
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
