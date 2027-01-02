"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { ResumeCard } from "@/components/resume-card";
import { PosterImage } from "@/components/poster-image";
import { BookOpenIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon, CloseIcon, ListVideoIcon, PlayIcon, SearchIcon, SparklesIcon, TrashIcon } from "@/components/icons";
import { detailHref, isAnimeType, isFilm, typeLabel, watchHref, type AnimeSummary } from "@/lib/anime-types";
import { useLibrary, type ProgressEntry } from "@/lib/library";
import { useMangaProgress } from "@/lib/manga-library";
import { episodeKey as savedEpisodeKey, resumeTarget } from "@/lib/resume";
import { cn, remainingTime } from "@/lib/utils";

type HistoryCategory = "film" | "serie" | "anime" | "manga";
type KindFilter = "all" | HistoryCategory;

type MangaDisplay = {
  titre: string;
  firstChapterImage: string | null;
  affiche?: string | null;
  info?: { banniere?: string | null } | null;
};

type EpisodeDisplay = {
  seasonName: string;
  title: string | null;
  still: string | null;
  watchEpisode?: number;
  absoluteEpisode?: number | null;
  absoluteCollision?: boolean;
};

type HistoryItem = {
  key: string;
  kind: "video" | "manga";
  category: HistoryCategory;
  title: string;
  typeLabel: string;
  seasonLabel: string | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  variantLabel: string | null;
  cardSubtitle: string;
  remaining: string | null;
  durationText: string | null;
  pageLabel: string | null;
  href: string;
  detailHref: string;
  updatedAt: number;
  image: string | null;
  portraitImage: string | null;
  landscapeImage: string | null;
  progress: number | null;
  watchPosition?: number;
  blurImage: boolean;
  remove: () => void;
};

const FILTERS: Array<{ value: KindFilter; label: string }> = [
  { value: "all", label: "Tout" },
  { value: "film", label: "Films" },
  { value: "serie", label: "Séries" },
  { value: "anime", label: "Animes" },
  { value: "manga", label: "Mangas" },
];

function mangaVariantLabel(value: string) {
  if (value === "scan") return "Scan";
  if (value === "webcomic") return "Webcomic";
  return value.replace(/[-_]+/g, " ");
}

function fallbackMangaTitle(slug: string) {
  return slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function dayKey(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayLabel(timestamp: number) {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(date.getTime()) === dayKey(today.getTime())) return "Aujourd’hui";
  if (dayKey(date.getTime()) === dayKey(yesterday.getTime())) return "Hier";
  return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(date);
}

function timeLabel(timestamp: number) {
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(new Date(timestamp));
}

function durationLabel(seconds?: number) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours > 0) return `${hours} h ${String(rest).padStart(2, "0")} min`;
  return `${rest} min`;
}

function progressPercent(position?: number, duration?: number) {
  if (typeof position !== "number" || position < 5) return null;
  if (!duration || duration <= 0) return 2;
  return Math.min(100, Math.max(2, (position / duration) * 100));
}

function seasonLabelOf(name: string | undefined, slug: string) {
  const raw = (name ?? "").trim();
  if (raw) return raw;
  const match = /^saison[-_ ]?(\d+)$/i.exec(slug);
  if (match) return `Saison ${match[1]}`;
  return slug.replace(/[-_]+/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

export function HistoryView() {
  const { user, loading: authLoading } = useAuth();
  const { progress, positions, clear: clearVideo } = useLibrary();
  const { progress: mangaProgress, clear: clearManga } = useMangaProgress();
  const account = user?.id ?? "";
  const showEpisodeDetails = user?.preferences.showEpisodeDetails ?? true;
  const hideEpisodeImages = user?.preferences.hideEpisodeImages ?? false;

  const videoEntries = useMemo(
    () => Object.entries(progress)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, 60) as Array<[string, ProgressEntry]>,
    [progress],
  );
  const mangaEntries = useMemo(
    () => Object.entries(mangaProgress)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, 30),
    [mangaProgress],
  );

  const videoIds = videoEntries.map(([id]) => id).join(",");
  const chaptersKey = mangaEntries.map(([slug, entry]) => `${slug}/${entry.variant}/${entry.lang}/${entry.chapter}`).join(",");
  const metaKey = `${videoIds}|${chaptersKey}`;
  const [metadata, setMetadata] = useState<{
    account: string;
    key: string;
    animes: Record<string, AnimeSummary>;
    episodes: Record<string, EpisodeDisplay>;
    mangas: Record<string, MangaDisplay>;
  }>({ account: "", key: "", animes: {}, episodes: {}, mangas: {} });

  useEffect(() => {
    if (!account || !metaKey.trim() || metaKey === "|") return;
    let active = true;
    const videoPromise = videoIds
      ? fetch(`/api/animes?ids=${encodeURIComponent(videoIds)}`)
        .then((response) => response.ok ? response.json() : { items: [] })
        .then((data: { items?: AnimeSummary[] }) => Object.fromEntries((data.items ?? []).map((item) => [item.id, item])))
        .catch(() => ({} as Record<string, AnimeSummary>))
      : Promise.resolve({} as Record<string, AnimeSummary>);

    const episodeRequests = videoEntries.map(([id, entry]) => ({
      id,
      season: entry.season,
      episode: entry.episode,
      watchEpisode: entry.watchEpisode,
    }));
    const episodeChunks: typeof episodeRequests[] = [];
    for (let index = 0; index < episodeRequests.length; index += 20) {
      episodeChunks.push(episodeRequests.slice(index, index + 20));
    }
    const episodesPromise: Promise<Record<string, EpisodeDisplay>> = episodeChunks.length
      ? Promise.all(episodeChunks.map((items) =>
        fetch("/api/animes/progress-details", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items }),
        })
          .then((response) => response.ok ? response.json() : { items: [] })
          .then((data: { items?: Array<EpisodeDisplay & { id: string; season: string; episode: number }> }) =>
            (data.items ?? []).map((item) => ({
              key: `${item.id}:${item.season}:${item.episode}`,
              detail: {
                seasonName: item.seasonName,
                title: item.title,
                still: item.still,
                watchEpisode: item.watchEpisode,
                absoluteEpisode: item.absoluteEpisode,
                absoluteCollision: item.absoluteCollision,
              } satisfies EpisodeDisplay,
            })))
          .catch(() => []),
      )).then((chunks) => Object.fromEntries(chunks.flat().map(({ key, detail }) => [key, detail])))
      : Promise.resolve({});

    const mangaPromise = chaptersKey
      ? fetch(`/api/mangas/progress-details?chapters=${encodeURIComponent(chaptersKey)}`)
        .then((response) => response.ok ? response.json() : { items: [] })
        .then((data: { items?: Array<{ slug: string } & MangaDisplay> }) =>
          Object.fromEntries((data.items ?? []).map((item) => [item.slug, {
            titre: item.titre,
            firstChapterImage: item.firstChapterImage,
            affiche: item.affiche,
            info: item.info,
          }])))
        .catch(() => ({} as Record<string, MangaDisplay>))
      : Promise.resolve({} as Record<string, MangaDisplay>);

    void Promise.all([videoPromise, episodesPromise, mangaPromise]).then(([animes, episodes, mangas]) => {
      if (active) setMetadata({ account, key: metaKey, animes, episodes, mangas });
    });
    return () => { active = false; };
  }, [account, metaKey, videoIds, chaptersKey, videoEntries]);

  const metadataReady = metadata.account === account && metadata.key === metaKey;

  const allItems = useMemo(() => {
    const items: HistoryItem[] = [];
    for (const [id, entry] of videoEntries) {
      const anime = metadata.animes[id];
      if (!anime) continue;
      const detail = metadata.episodes[`${id}:${entry.season}:${entry.episode}`];
      const film = isFilm(anime.type);
      const category: HistoryCategory = film ? "film" : isAnimeType(anime.type) ? "anime" : "serie";
      const watchEpisode = entry.watchEpisode ?? detail?.watchEpisode;
      const animeNumbering = isAnimeType(anime.type);
      const absoluteEpisode = entry.watchEpisode ? entry.episode : detail?.absoluteEpisode;
      const episodeNumber = (animeNumbering ? absoluteEpisode : watchEpisode) ?? entry.episode;
      const resolveResume = animeNumbering
        ? !absoluteEpisode || (detail?.absoluteEpisode !== absoluteEpisode && watchEpisode !== absoluteEpisode) || detail?.absoluteCollision
        : !watchEpisode && !film;
      const href = watchHref(id, entry.season, episodeNumber, undefined, anime.type) + (resolveResume ? "?from=resume" : "");
      const remaining = remainingTime(entry);
      const durationText = durationLabel(entry.duration);
      const seasonLabel = film ? null : seasonLabelOf(detail?.seasonName || entry.seasonName, entry.season);
      const episodeTitle = !film && showEpisodeDetails ? detail?.title ?? null : null;
      const still = detail?.still || null;
      const storedPosition = positions[savedEpisodeKey(id, entry.season, entry.episode)];
      const watchPosition = user?.preferences.playerResume ? resumeTarget(storedPosition) : 0;
      const cardSubtitle = film
        ? `Film${durationText ? ` · ${durationText}` : ""}${remaining ? ` · Il reste ${remaining}` : ""}`
        : `${seasonLabel ?? "Saison"} · Épisode ${episodeNumber}${episodeTitle ? ` · ${episodeTitle}` : ""}${remaining ? ` · Il reste ${remaining}` : ""}`;
      items.push({
        key: `video:${id}`,
        kind: "video",
        category,
        title: anime.titre,
        typeLabel: typeLabel(anime.type),
        seasonLabel,
        episodeNumber: film ? null : episodeNumber,
        episodeTitle,
        variantLabel: null,
        cardSubtitle,
        remaining,
        durationText,
        pageLabel: null,
        href,
        detailHref: detailHref(id, anime.type),
        updatedAt: entry.updatedAt,
        image: still || anime.banniere || anime.affiche,
        portraitImage: anime.affiche,
        landscapeImage: still || anime.banniere || anime.affiche,
        progress: progressPercent(entry.position, entry.duration),
        watchPosition,
        blurImage: hideEpisodeImages && Boolean(still),
        remove: () => clearVideo(id),
      });
    }
    for (const [slug, entry] of mangaEntries) {
      const manga = metadata.mangas[slug] ?? { titre: fallbackMangaTitle(slug), firstChapterImage: null, affiche: null };
      const params = new URLSearchParams({ variant: entry.variant, lang: entry.lang });
      if (entry.page && entry.page > 1) params.set("page", String(entry.page));
      const pageLabel = entry.page
        ? `Page ${entry.page}${entry.pageCount ? ` / ${entry.pageCount}` : ""}`
        : entry.pageCount ? `${entry.pageCount} pages` : null;
      const variant = mangaVariantLabel(entry.variant);
      const cover = manga.firstChapterImage || manga.affiche || null;
      items.push({
        key: `manga:${slug}`,
        kind: "manga",
        category: "manga",
        title: manga.titre,
        typeLabel: "Manga",
        seasonLabel: `Chapitre ${entry.chapter}`,
        episodeNumber: null,
        episodeTitle: null,
        variantLabel: variant,
        cardSubtitle: `Chapitre ${entry.chapter} · ${variant}${pageLabel ? ` · ${pageLabel}` : ""}`,
        remaining: null,
        durationText: null,
        pageLabel,
        href: `/mangas/${slug}/${entry.chapter}?${params.toString()}${entry.page && entry.page > 1 ? `#page-${entry.page}` : ""}`,
        detailHref: `/mangas/${slug}`,
        updatedAt: entry.updatedAt,
        image: cover,
        portraitImage: cover,
        landscapeImage: manga.info?.banniere || null,
        progress: entry.page && entry.pageCount && entry.pageCount > 1
          ? Math.min(100, Math.max(2, (entry.page / entry.pageCount) * 100))
          : null,
        blurImage: false,
        remove: () => clearManga(slug),
      });
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [videoEntries, mangaEntries, metadata, positions, user?.preferences.playerResume, showEpisodeDetails, hideEpisodeImages, clearVideo, clearManga]);

  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [sort, setSort] = useState<"recent" | "old">("recent");

  const stats = useMemo(() => ({
    total: allItems.length,
    films: allItems.filter((item) => item.category === "film").length,
    series: allItems.filter((item) => item.category === "serie").length,
    animes: allItems.filter((item) => item.category === "anime").length,
    mangas: allItems.filter((item) => item.category === "manga").length,
  }), [allItems]);
  const filterCounts: Record<KindFilter, number> = {
    all: stats.total,
    film: stats.films,
    serie: stats.series,
    anime: stats.animes,
    manga: stats.mangas,
  };
  const hasActiveFilters = Boolean(query.trim()) || kind !== "all";
  function resetFilters() {
    setQuery("");
    setKind("all");
  }

  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return allItems
      .filter((item) => kind === "all" || item.category === kind)
      .filter((item) => {
        if (!words.length) return true;
        const text = [
          item.title,
          item.typeLabel,
          item.seasonLabel,
          item.episodeNumber ? `episode ${item.episodeNumber}` : "",
          item.episodeTitle,
          item.variantLabel,
          item.cardSubtitle,
        ].filter(Boolean).join(" ").toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => sort === "recent" ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt);
  }, [allItems, kind, query, sort]);

  const groups = useMemo(() => {
    const result: Array<{ key: string; label: string; items: HistoryItem[] }> = [];
    for (const item of filtered) {
      const key = dayKey(item.updatedAt);
      const last = result[result.length - 1];
      if (last && last.key === key) last.items.push(item);
      else result.push({ key, label: dayLabel(item.updatedAt), items: [item] });
    }
    return result;
  }, [filtered]);

  const resumeItems = allItems.slice(0, 2);
  const loading = authLoading || (Boolean(metaKey.trim() && metaKey !== "|") && !metadataReady);

  if (loading) {
    return (
      <div className="space-y-5" aria-busy="true">
        <div className="relative overflow-hidden rounded-[28px] border border-line bg-panel/75 p-5 sm:p-8">
          <div className="space-y-3">
            <div className="h-6 w-28 animate-pulse rounded-full bg-white/[0.07]" />
            <div className="h-12 w-64 max-w-full animate-pulse rounded-2xl bg-white/[0.08]" />
            <div className="h-3 w-full max-w-lg animate-pulse rounded-full bg-white/[0.05]" />
          </div>
          <div className="mt-7 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            {[0, 1, 2, 3, 4].map((index) => (
              <div key={index} className="h-[76px] animate-pulse rounded-2xl border border-line bg-white/[0.035]" />
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-3 rounded-3xl border border-line bg-panel/50 p-3 sm:p-4">
          <div className="h-11 w-72 animate-pulse rounded-2xl bg-white/[0.07]" />
          <div className="h-11 w-56 animate-pulse rounded-2xl bg-white/[0.05]" />
        </div>
        <div className="space-y-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-36 animate-pulse rounded-3xl border border-line bg-panel/60 sm:h-32" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="relative isolate overflow-hidden rounded-[28px] border border-line bg-panel/80 p-5 shadow-[0_30px_80px_-50px_rgba(0,0,0,0.95)] sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-28 size-96 rounded-full bg-brand/25 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 left-1/4 size-64 rounded-full bg-brand-2/10 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />
        <div className="relative flex items-start justify-between gap-6">
          <div className="min-w-0 max-w-2xl">
            <p className="inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-brand-2">
              <SparklesIcon className="size-3.5" />
              Ton espace
            </p>
            <h1 className="mt-3 font-display text-4xl font-extrabold leading-[0.95] tracking-tight text-ink sm:text-6xl">
              Historique<span className="text-brand-2">.</span>
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted">
              Retrouve tes films, épisodes et mangas avec la saison, le titre de l’épisode, la progression et le temps restant.
            </p>
            <div className="mt-5 flex flex-wrap gap-2.5">
              <Link href="/catalogue" className="group inline-flex h-10 items-center gap-2 rounded-full bg-white px-4 text-xs font-bold text-black transition hover:bg-white/85">
                Explorer le catalogue
                <ChevronRightIcon className="size-3.5 transition group-hover:translate-x-0.5" />
              </Link>
              <Link href="/demandes" className="group inline-flex h-10 items-center gap-2 rounded-full border border-line bg-white/[0.04] px-4 text-xs font-bold text-ink transition hover:border-white hover:bg-white hover:text-brand">
                Demandes d’ajout
                <ChevronRightIcon className="size-3.5 transition group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>
          {allItems.length > 0 && (
            <div className="hidden shrink-0 items-center -space-x-6 pr-3 pt-2 lg:flex" aria-hidden="true">
              {allItems.slice(0, 3).reverse().map((item, index) => {
                const src = item.portraitImage || item.image;
                return src ? (
                  <div
                    key={item.key}
                    className="relative h-44 w-28 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-bg-soft shadow-[0_24px_50px_-20px_rgba(0,0,0,0.9)]"
                    style={{ transform: `rotate(${(index - 1) * 8}deg) translateY(${index === 1 ? -10 : 6}px)`, zIndex: index }}
                  >
                    <img src={src} alt="" className="size-full object-cover" />
                    <span className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
                  </div>
                ) : null;
              })}
            </div>
          )}
        </div>
        <div className="relative mt-7 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          <Stat value={stats.total} label="Titres" icon={<ListVideoIcon className="size-4" />} accent="text-white/55" />
          <Stat value={stats.films} label="Films" icon={<PlayIcon className="size-4" />} accent="text-brand-2" />
          <Stat value={stats.series} label="Séries" icon={<ClockIcon className="size-4" />} accent="text-amber-300" />
          <Stat value={stats.animes} label="Animes" icon={<SparklesIcon className="size-4" />} accent="text-emerald-300" />
          <Stat value={stats.mangas} label="Mangas" icon={<BookOpenIcon className="size-4" />} accent="text-cyan-300" />
        </div>
      </header>

      {allItems.length === 0 ? (
        <section className="relative isolate overflow-hidden rounded-[28px] border border-dashed border-line bg-panel/50 px-5 py-16 text-center sm:px-8">
          <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 size-64 -translate-x-1/2 -translate-y-1/3 rounded-full bg-brand/20 blur-3xl" />
          <span className="relative mx-auto grid size-16 place-items-center rounded-2xl border border-brand/25 bg-brand/10 text-brand-2 shadow-[0_18px_40px_-22px_rgba(165,17,32,0.9)]">
            <ClockIcon className="size-8" />
          </span>
          <p className="relative mt-4 text-[10px] font-bold uppercase tracking-[0.18em] text-brand-2">Ton historique</p>
          <h2 className="relative mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Aucun historique pour le moment</h2>
          <p className="relative mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
            Lance un film, une série, un anime ou un manga : il apparaîtra ici avec sa progression.
          </p>
          <div className="relative mt-5 flex flex-wrap justify-center gap-2">
            <Link href="/catalogue" className="group inline-flex h-11 items-center gap-2 rounded-full bg-brand bg-[linear-gradient(135deg,#c4182a,#8a0f1b)] px-5 text-sm font-bold text-white shadow-[0_16px_34px_-18px_rgba(165,17,32,1)] transition hover:brightness-110">
              Voir le catalogue
              <ChevronRightIcon className="size-4 transition group-hover:translate-x-0.5" />
            </Link>
            <Link href="/calendrier" className="inline-flex h-11 items-center gap-2 rounded-full border border-line bg-panel/80 px-5 text-sm font-semibold text-ink transition hover:border-white hover:bg-white hover:text-brand">
              Calendrier
            </Link>
          </div>
        </section>
      ) : (
        <>
          <div className="rounded-3xl border border-line bg-panel/55 p-3 shadow-[0_24px_60px_-45px_rgba(0,0,0,0.9)] backdrop-blur-sm sm:p-4">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
              <div role="group" aria-label="Filtrer l’historique" className="flex flex-wrap gap-1 rounded-2xl border border-line bg-bg/60 p-1">
                {FILTERS.map((filter) => (
                  <button
                    key={filter.value}
                    type="button"
                    onClick={() => setKind(filter.value)}
                    aria-pressed={kind === filter.value}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-bold transition sm:text-xs",
                      kind === filter.value ? "bg-white text-brand shadow-sm" : "text-muted hover:bg-white/[0.06] hover:text-white",
                    )}
                  >
                    {filter.label}
                    <span className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px]",
                      kind === filter.value ? "bg-brand/10 text-brand" : "bg-white/[0.06] text-muted",
                    )}>
                      {filterCounts[filter.value]}
                    </span>
                  </button>
                ))}
              </div>
              <div className="relative flex h-11 min-w-[220px] flex-1 items-center gap-2 rounded-2xl border border-line bg-bg/70 px-4 transition focus-within:border-brand/70 focus-within:bg-bg-soft focus-within:ring-4 focus-within:ring-brand/10 xl:max-w-xs">
                <SearchIcon className="size-4 shrink-0 text-brand-2" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Titre, saison, épisode…"
                  aria-label="Rechercher dans l’historique"
                  className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/55 [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button type="button" onClick={() => setQuery("")} aria-label="Effacer la recherche" title="Effacer la recherche" className="grid size-7 shrink-0 place-items-center rounded-full text-muted transition hover:bg-white hover:text-brand">
                    <CloseIcon className="size-3.5" />
                  </button>
                )}
              </div>
              <div className="relative shrink-0">
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as "recent" | "old")}
                  aria-label="Trier l’historique"
                  className="h-11 w-full appearance-none rounded-2xl border border-line bg-bg/70 pl-4 pr-10 text-sm font-semibold text-ink outline-none transition hover:border-white/20 focus:border-brand/70 focus:ring-4 focus:ring-brand/10 sm:w-auto"
                >
                  <option value="recent">Plus récents</option>
                  <option value="old">Plus anciens</option>
                </select>
                <ChevronDownIcon className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-2xl border border-line px-4 text-xs font-bold text-muted transition hover:border-brand/40 hover:bg-brand hover:text-white"
                >
                  <TrashIcon className="size-3.5" />
                  Réinitialiser
                </button>
              )}
            </div>
            <p className="mt-3 flex items-center gap-2 px-1 text-[11px] text-muted">
              <span className="size-1.5 rounded-full bg-brand-2" aria-hidden="true" />
              {filtered.length} titre{filtered.length !== 1 ? "s" : ""} affiché{filtered.length !== 1 ? "s" : ""} sur {stats.total}
            </p>
          </div>

          {resumeItems.length > 0 && kind === "all" && !query.trim() && (
            <section aria-label="Reprendre">
              <h2 className="mb-3 flex items-center gap-2.5 text-[11px] font-bold uppercase tracking-[0.18em] text-muted">
                <span className="size-1.5 rounded-full bg-brand-2 shadow-[0_0_0_4px_rgba(255,151,151,0.12)]" aria-hidden="true" />
                Reprendre
                <span className="rounded-full border border-line bg-panel px-2 py-0.5 text-[10px] text-brand-2">{resumeItems.length}</span>
                <span className="h-px flex-1 bg-gradient-to-r from-line to-transparent" aria-hidden="true" />
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {resumeItems.map((item) => (
                  <ResumeCard
                    key={item.key}
                    href={item.href}
                    title={item.title}
                    subtitle={item.cardSubtitle}
                    image={item.image}
                    fallbackImage={item.portraitImage || item.image}
                    portraitImage={item.portraitImage}
                    landscapeImage={item.landscapeImage}
                    episode={item.kind === "video" && item.category !== "film" ? item.episodeNumber ?? undefined : undefined}
                    blurImage={item.blurImage}
                    watchPosition={item.watchPosition}
                    overlayText={item.remaining ? `Il reste ${item.remaining}` : item.pageLabel ?? "Reprendre"}
                    progress={item.progress}
                    menuActions={[
                      { label: "Voir la fiche", href: item.detailHref },
                      { label: "Reprendre", href: item.href },
                      { label: "Retirer de l’historique", onClick: item.remove, danger: true },
                    ]}
                  />
                ))}
              </div>
            </section>
          )}

          {groups.length === 0 ? (
            <div className="relative overflow-hidden rounded-3xl border border-dashed border-line bg-panel/40 px-5 py-12 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-2xl border border-line bg-bg-soft text-brand-2">
                <SearchIcon className="size-5" />
              </span>
              <p className="mt-4 font-display text-lg font-semibold text-ink">Aucun titre dans l’historique ne correspond</p>
              <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted">Essaie un autre mot-clé ou change de filtre.</p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 inline-flex h-10 items-center gap-2 rounded-full border border-line bg-panel px-5 text-xs font-bold text-ink transition hover:border-white hover:bg-white hover:text-brand"
              >
                <TrashIcon className="size-3.5" />
                Effacer les filtres
              </button>
            </div>
          ) : (
            <div className="space-y-8">
              {groups.map((group) => (
                <section key={group.key} aria-label={group.label}>
                  <h2 className="mb-3 flex items-center gap-2.5 text-[11px] font-bold uppercase tracking-[0.18em] text-muted first-letter:uppercase">
                    <span className="size-1.5 rounded-full bg-brand-2 shadow-[0_0_0_4px_rgba(255,151,151,0.12)]" aria-hidden="true" />
                    {group.label}
                    <span className="rounded-full border border-line bg-panel px-2 py-0.5 text-[10px] text-brand-2">{group.items.length}</span>
                    <span className="h-px flex-1 bg-gradient-to-r from-line to-transparent" aria-hidden="true" />
                  </h2>
                  <ul className="space-y-3">
                    {group.items.map((item) => (
                      <li
                        key={item.key}
                        className="group relative overflow-hidden rounded-3xl border border-line bg-panel/45 p-2.5 shadow-[0_18px_50px_-35px_rgba(0,0,0,0.9)] transition duration-300 hover:-translate-y-0.5 hover:border-brand/45 hover:bg-panel/70 sm:p-3"
                      >
                        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 size-48 rounded-full bg-brand/10 opacity-0 blur-3xl transition duration-500 group-hover:opacity-100" />
                        <div className="relative flex min-w-0 flex-col gap-3.5 sm:flex-row sm:items-center">
                          <Link
                            href={item.detailHref}
                            prefetch={false}
                            className="relative block aspect-video w-full shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-panel sm:aspect-[16/10] sm:w-48 md:w-56"
                          >
                            <PosterImage
                              src={item.image}
                              fallbackSrc={item.portraitImage}
                              landscape
                              alt=""
                              sizes="(max-width: 640px) 100vw, 224px"
                              className={cn("object-cover transition duration-500 group-hover:scale-105", item.blurImage && "scale-110 blur-xl")}
                            />
                            <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/5 to-transparent" />
                            <span className="absolute left-2.5 top-2.5 rounded-lg border border-white/15 bg-black/60 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.14em] text-white backdrop-blur-md">
                              {item.typeLabel}
                            </span>
                            {item.progress !== null && (
                              <span className="absolute inset-x-2.5 bottom-2.5 h-1.5 overflow-hidden rounded-full bg-white/25 backdrop-blur-sm">
                                <span className="block h-full rounded-full bg-gradient-to-r from-brand to-brand-2" style={{ width: `${item.progress}%` }} />
                              </span>
                            )}
                          </Link>

                          <div className="min-w-0 flex-1 px-1 pb-1 sm:px-0 sm:pb-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.seasonLabel && (
                                <span className="rounded-full border border-brand/25 bg-brand/10 px-2 py-0.5 text-[10px] font-bold text-brand-2">{item.seasonLabel}</span>
                              )}
                              {item.episodeNumber !== null && (
                                <span className="rounded-full border border-line bg-panel/70 px-2 py-0.5 text-[10px] font-bold text-muted">Épisode {item.episodeNumber}</span>
                              )}
                              {item.variantLabel && (
                                <span className="rounded-full border border-line bg-panel/70 px-2 py-0.5 text-[10px] font-bold text-muted">{item.variantLabel}</span>
                              )}
                            </div>
                            <Link
                              href={item.detailHref}
                              prefetch={false}
                              className="mt-1.5 block truncate font-display text-base font-bold tracking-tight text-ink transition hover:text-brand-2 sm:text-lg"
                            >
                              {item.title}
                            </Link>
                            {item.episodeTitle && (
                              <p className="mt-0.5 line-clamp-1 text-sm font-medium text-ink/75" title={item.episodeTitle}>
                                {item.episodeTitle}
                              </p>
                            )}
                            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted sm:text-xs">
                              {item.remaining ? (
                                <span className="inline-flex items-center gap-1.5 font-bold text-brand-2">
                                  <ClockIcon className="size-3.5" /> Il reste {item.remaining}
                                </span>
                              ) : item.pageLabel ? (
                                <span className="inline-flex items-center gap-1.5 font-bold text-brand-2">
                                  <BookOpenIcon className="size-3.5" /> {item.pageLabel}
                                </span>
                              ) : null}
                              {item.kind === "video" && item.durationText && <span>Durée {item.durationText}</span>}
                              {item.progress !== null && <span>{Math.round(item.progress)} %</span>}
                              <span className="inline-flex items-center gap-1.5 text-muted/80">
                                <ClockIcon className="size-3.5" /> Ouvert à {timeLabel(item.updatedAt)}
                              </span>
                            </p>
                            {item.progress !== null && (
                              <div className="mt-2.5 h-1.5 max-w-md overflow-hidden rounded-full bg-white/[0.08]">
                                <div className="h-full rounded-full bg-gradient-to-r from-brand to-brand-2" style={{ width: `${item.progress}%` }} />
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-2 self-end px-1 pb-1 sm:self-center sm:px-0 sm:pb-0">
                            <Link
                              href={item.href}
                              prefetch={false}
                              className="inline-flex h-10 items-center gap-2 rounded-full bg-brand bg-[linear-gradient(135deg,#c4182a,#8a0f1b)] px-4 text-xs font-bold text-white shadow-[0_14px_30px_-16px_rgba(165,17,32,1)] transition hover:brightness-110 sm:px-5"
                            >
                              <PlayIcon className="size-3.5" />
                              {item.kind === "manga" ? "Lire" : "Reprendre"}
                            </Link>
                            <button
                              type="button"
                              onClick={item.remove}
                              aria-label={`Retirer ${item.title} de l’historique`}
                              title="Retirer de l’historique"
                              className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-bg/50 text-muted transition hover:border-brand/40 hover:bg-brand hover:text-white"
                            >
                              <CloseIcon className="size-4" />
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ value, label, icon, accent }: { value: number; label: string; icon: ReactNode; accent: string }) {
  return (
    <div className="rounded-2xl border border-line bg-white/[0.035] p-3.5 backdrop-blur-sm transition duration-300 hover:border-white/20 hover:bg-white/[0.055]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">{label}</span>
        <span className={accent}>{icon}</span>
      </div>
      <p className="mt-2 font-display text-2xl font-extrabold leading-none text-ink sm:text-3xl">{value}</p>
    </div>
  );
}
