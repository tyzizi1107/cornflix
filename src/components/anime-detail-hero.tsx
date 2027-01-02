"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { episodeKey, resumeTarget } from "@/lib/resume";
import { warmWatch } from "@/lib/warm-watch";
import { PartyIcon } from "./party-icon";
import { PartyStartLink } from "@/components/party-start-link";
import { useEffect, useState } from "react";
import { HeroBackdrop } from "@/components/hero-backdrop";
import { FigInfoIcon, FigPlayIcon } from "@/components/figma-icons";
import { useAuth } from "@/components/auth/auth-provider";
import { useLibrary } from "@/lib/library";
import { productionStatus, watchHref, type SeasonIndex } from "@/lib/anime-types";
import { EpisodeCarousel } from "@/components/episode-carousel";
import { WatchlistButton } from "@/components/watchlist-button";
import { cn, movieDuration } from "@/lib/utils";
import { StarRating } from "@/components/star-rating";
import { ChevronRightIcon } from "@/components/icons";
import { HomeCardDisplayScope } from "@/components/home-card-display";
import { defaultCardDisplay, type HomeCardDisplay } from "@/lib/card-display";

type Props = {
  animeId: string;
  animeType?: string;
  titre: string;
  logo: string | null;
  synopsis: string;
  image: string | null;
  year: number | null;
  /** Durée du film en minutes (les séries et animes n'en affichent pas ici). */
  runtime?: number | null;
  typeLabel: string;
  genres: string[];
  playHref: string | null;
  isMovie: boolean;
  seasons: SeasonIndex[];
  score: number;
  status?: string | null;
  featuredHref?: string;
  episodeDisplay?: HomeCardDisplay;
};

export function AnimeDetailHero({
  animeId,
  animeType,
  titre,
  logo,
  synopsis,
  image,
  year,
  runtime,
  typeLabel,
  genres,
  playHref,
  isMovie,
  seasons,
  score,
  status,
  featuredHref,
  episodeDisplay = defaultCardDisplay("continueWatching"),
}: Props) {
  const { progress, positions } = useLibrary();
  const { user, loading } = useAuth();
  const router = useRouter();
  const entry = progress[animeId];

  const [expanded, setExpanded] = useState(false);
  const [shareStatus, setShareStatus] = useState("");
  const season = user && entry ? seasons.find((item) => item.slug === entry.season) : null;
  const resume = season?.episodes.find((item) => item.number === entry.episode);
  const path = resume ? watchHref(animeId, season.slug, resume.number, undefined, animeType) : playHref;
  const target = path;
  const position = user?.preferences.playerResume && resume
    ? resumeTarget(positions[episodeKey(animeId, entry.season, entry.episode)])
    : 0;
  const count = seasons.reduce((sum, item) => sum + item.episodes.length, 0);
  const production = !isMovie ? productionStatus(status) : null;
  useEffect(() => {
    // Le hero d’accueil défile tout seul : aucune compilation de lecteur
    // tant que le visiteur n’a pas choisi un programme.
    if (!target || loading || featuredHref) return;
    const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (network?.saveData || network?.effectiveType?.includes("2g")) return;
    const timer = window.setTimeout(() => {
      if (document.hidden) return;
      router.prefetch(target, { kind: PrefetchKind.FULL });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [target, loading, router, featuredHref]);

  const heading = logo ? (
    <img
      src={logo}
      alt={titre}
      referrerPolicy="no-referrer"
      className={
        featuredHref
          ? "h-28 w-[min(100%,460px)] object-contain object-left-bottom drop-shadow-xl sm:h-40"
          : "max-h-40 max-w-[min(100%,460px)] drop-shadow-xl"
      }
    />
  ) : (
    titre
  );

  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: titre, url: location.href });
      else {
        await navigator.clipboard.writeText(location.href);
        setShareStatus("Lien copié");
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setShareStatus("Copie impossible");
    }
    setTimeout(() => setShareStatus(""), 2500);
  }

  return (
    <>
      <section className="hero-canvas relative isolate text-white">
        <div className="absolute inset-x-0 top-0 -bottom-40 -z-10 overflow-hidden">
          <HeroBackdrop image={image} />
          <div className="absolute inset-0 max-lg:bg-black/30 bg-[linear-gradient(90deg,rgba(15,9,10,.9),rgba(15,9,10,.55)_44%,rgba(15,9,10,.25))]" />
          <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(15,9,10,.72),transparent_25%,rgba(15,9,10,.12)_45%,rgba(15,9,10,.68)_75%,var(--color-bg)_100%)]" />
        </div>
        <div className="mx-auto flex min-h-[clamp(580px,67svh,810px)] max-w-[1480px] flex-col justify-end gap-7 px-4 pt-48 pb-10 sm:px-6 lg:flex-row lg:items-end lg:justify-between lg:px-10 lg:pb-14">
          <div className={cn("min-w-0 max-w-[620px]", featuredHref && "w-full")}>
            <h1 className="font-display text-4xl font-bold tracking-tight sm:text-6xl">
              {featuredHref ? (
                <Link href={featuredHref} className="flex h-28 items-end sm:h-40">
                  {logo ? heading : <span className="line-clamp-2 break-words">{titre}</span>}
                </Link>
              ) : (
                heading
              )}
            </h1>
            <div
              className={cn(
                "mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold text-white/80",
                featuredHref && "h-12 content-start sm:h-5",
              )}
            >
              {year && <span>{year}</span>}
              <span>{typeLabel}</span>
              {production && (
                <span className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                  production.ongoing
                    ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200"
                    : "border-white/15 bg-white/10 text-white/75",
                )}>
                  <span className={cn("size-1.5 rounded-full", production.ongoing ? "bg-emerald-400" : "bg-white/50")} />
                  {production.label}
                </span>
              )}
              {runtime ? <span>{movieDuration(runtime)}</span> : null}
              {!isMovie && count > 0 && (
                <span>
                  {seasons.length} saison{seasons.length > 1 && "s"} · {count} ép.
                </span>
              )}
            </div>
            <p
              className={cn(
                "mt-4 leading-7 text-white/85",
                !expanded && "line-clamp-3",
                featuredHref && "h-[5.25rem] break-words",
              )}
            >
              {synopsis || "Synopsis indisponible pour le moment."}
            </p>
            {featuredHref ? (
              <Link href={featuredHref} className="mt-1 inline-flex items-center gap-1 text-sm font-semibold hover:underline">
                Voir la fiche<ChevronRightIcon className="size-4" />
              </Link>
            ) : (
              synopsis &&
              synopsis.length > 100 && (
                <button
                  aria-expanded={expanded}
                  className="mt-1 text-sm font-semibold hover:underline"
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? "Réduire" : "Lire la suite"}
                </button>
              )
            )}
            <div
              className={
                featuredHref
                  ? "no-scrollbar mt-5 flex h-8 gap-2 overflow-x-auto whitespace-nowrap"
                  : "mt-5 flex flex-wrap gap-2"
              }
            >
              {(featuredHref ? genres.slice(0, 4) : genres).map((genre) => (
                <Link
                  key={genre}
                  href={`/catalogue?genre=${encodeURIComponent(genre)}`}
                  className="rounded-full bg-brand text-white px-3.5 py-2 text-xs font-semibold"
                >
                  {genre}
                </Link>
              ))}
            </div>
          </div>
          <div className={cn("flex shrink-0 flex-col items-center gap-3", featuredHref && "w-full lg:w-[330px]")}>
            {score > 0 && (
              <StarRating score={score} size="text-2xl sm:text-3xl" className="drop-shadow-[0_2px_10px_rgba(225,29,46,.45)]" />
            )}
            <div className="flex flex-wrap items-center gap-2">
              {target ? (
                <Link
                  href={target}
                  prefetch={featuredHref ? false : undefined}
                  data-watch-position={position}
                  onClick={() => {
                    performance.mark("cornflix:watch-click");
                    warmWatch(target, { priority: 5, prepareVideo: true, preferLanguage: user?.preferences.preferredLanguage });
                  }}
                  className={cn(
                    "inline-flex h-13 items-center justify-center gap-2 rounded-2xl bg-brand px-5 text-sm font-bold text-white transition",
                    featuredHref && "w-56",
                  )}
                >
                  <FigPlayIcon className="size-5" />
                  {resume ? "Reprendre" : "Regarder"}
                  {resume && !isMovie && (
                    <span className="rounded-lg bg-black/10 px-2 py-1 text-xs">
                      S{seasons.indexOf(season) + 1} E{resume.number}
                    </span>
                  )}
                </Link>
              ) : featuredHref ? (
                <Link
                  href={featuredHref}
                  className="grid h-13 w-56 place-items-center rounded-2xl bg-brand text-sm font-bold text-white"
                >
                  Découvrir
                </Link>
              ) : (
                <span>Aucun lecteur disponible</span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <WatchlistButton animeId={animeId} />
              {target && (
                <PartyStartLink
                  animeId={animeId}
                  href={target + (target.includes("?") ? "&" : "?") + "partyCreate=1"}
                  label="Démarrer une Watch Party"
                  className="grid size-11 place-items-center rounded-full bg-brand text-white"
                >
                  <PartyIcon />
                </PartyStartLink>
              )}
              {featuredHref ? (
                <Link
                  href={featuredHref}
                  aria-label="Plus d’infos"
                  title="Plus d’infos"
                  className="grid size-11 place-items-center rounded-full bg-brand text-white"
                >
                  <FigInfoIcon className="size-5" />
                </Link>
              ) : (
                <button
                  onClick={share}
                  aria-label="Partager"
                  title="Partager"
                  className="grid size-11 place-items-center rounded-full bg-brand text-white"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="18" cy="5" r="4" />
                    <circle cx="18" cy="19" r="4" />
                    <circle cx="5" cy="12" r="4" />
                    <path stroke="currentColor" strokeWidth="2" d="M5 12 18 5M5 12l13 7" />
                  </svg>
                </button>
              )}
            </div>
            <span role="status" className="empty:hidden text-sm">
              {shareStatus}
            </span>
          </div>
        </div>
      </section>
      {!featuredHref && !isMovie && (
        <div className="relative mx-auto max-w-[1480px] px-4 sm:px-6 lg:px-10">
          <HomeCardDisplayScope display={episodeDisplay}>
            <EpisodeCarousel animeId={animeId} animeType={animeType} seasons={seasons} />
          </HomeCardDisplayScope>
        </div>
      )}
    </>
  );
}
