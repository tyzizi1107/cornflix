import Link from "next/link";
import { PosterHover } from "@/components/poster-hover";
import { PosterImage } from "@/components/poster-image";
import { ChevronRightIcon } from "@/components/icons";
import { detailHref, typeLabel } from "@/lib/anime-types";
import type { CalendarEntry } from "@/lib/calendar";
import type { HomeCardDisplay } from "@/lib/card-display";
import { cn } from "@/lib/utils";

export function calendarReleaseHref(entry: CalendarEntry) {
  if (entry.mangaSlug) {
    const query = new URLSearchParams();
    if (entry.mangaVariant) query.set("variant", entry.mangaVariant);
    if (entry.mangaLang) query.set("lang", entry.mangaLang);
    return `/mangas/${encodeURIComponent(entry.mangaSlug)}${query.size ? "?" + query.toString() : ""}`;
  }
  if (entry.catalogueId) return detailHref(entry.catalogueId, entry.mediaType);
  if (entry.planningSource) {
    const params = new URLSearchParams();
    if (entry.episode) params.set("episode", entry.episode);
    if (entry.season) params.set("saison", entry.season);
    return `/calendrier/sortie/${encodeURIComponent(entry.id)}${params.size ? "?" + params.toString() : ""}`;
  }
  const id = entry.tmdbId ?? entry.id;
  return /^(tv|movie)-\d+$/.test(id) ? detailHref(id, entry.mediaType) : `/catalogue?q=${encodeURIComponent(entry.titre)}`;
}

export function calendarReleaseMeta(entry: CalendarEntry) {
  if (entry.mediaType === "scan" || entry.mediaType === "webcomic") {
    return [entry.mediaType === "scan" ? "Scan" : "Webcomic", entry.episode && `Chapitre ${entry.episode}`].filter(Boolean).join(" · ");
  }
  return entry.eventType === "added" ? "Ajout au catalogue" :
    [entry.season, entry.episode && `Épisode ${entry.episode}`].filter(Boolean).join(" · ") || typeLabel(entry.mediaType ?? "anime");
}

export function calendarReleaseType(entry: CalendarEntry) {
  if (entry.mediaType === "film") return "Film";
  if (entry.mediaType === "serie") return "Série";
  if (entry.mediaType === "scan") return "Scan";
  if (entry.mediaType === "webcomic") return "Webcomic";
  return "Anime";
}

export type ReleaseStatus = "postponed" | "available" | "unavailable" | "next" | "upcoming" | "elapsed" | "unknown";

export function calendarReleaseStatus(entry: CalendarEntry, upcoming: boolean): ReleaseStatus {
  if (entry.reporte) return "postponed";
  if (entry.disponible === true) return "available";
  if (entry.disponible === false) return "unavailable";
  return upcoming ? "upcoming" : "unknown";
}

const statuses: Record<ReleaseStatus, { label: string; tone: string }> = {
  postponed: { label: "Reporté", tone: "border-amber-400/30 bg-amber-400/10 text-amber-300" },
  available: { label: "Disponible", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" },
  unavailable: { label: "Indisponible", tone: "border-red-500/30 bg-red-500/10 text-red-400" },
  next: { label: "Prochaine sortie", tone: "border-brand/40 bg-brand/15 text-brand-2" },
  upcoming: { label: "À venir", tone: "border-line bg-panel/70 text-muted" },
  elapsed: { label: "À vérifier", tone: "border-line bg-panel/70 text-muted" },
  unknown: { label: "Non vérifié", tone: "border-line bg-panel/70 text-muted" },
};

export function CalendarReleaseStatus({ status, className }: { status: ReleaseStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none",
        statuses[status].tone,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full bg-current", status === "next" && "motion-safe:animate-pulse")}
      />
      <span className="truncate">{statuses[status].label}</span>
    </span>
  );
}

type CalendarReleaseCardProps = {
  entry: CalendarEntry;
  version: string;
  view: "grid" | "timeline";
  past: boolean;
  status: ReleaseStatus;
  isNext?: boolean;
  first?: boolean;
  last?: boolean;
  hideEpisodeImages?: boolean;
  homeDisplay?: HomeCardDisplay;
};

/** A single visual treatment shared by the calendar and the home page. */
export function CalendarReleaseCard({
  entry, version, view, status, isNext, first, last, hideEpisodeImages, homeDisplay, past,
}: CalendarReleaseCardProps) {
  const href = calendarReleaseHref(entry);
  const meta = calendarReleaseMeta(entry);
  const kind = calendarReleaseType(entry);
  const poster = (
    <PosterImage
      src={(homeDisplay?.format === "landscape" && !hideEpisodeImages ? entry.episodeStill : null) || entry.affiche}
      fallbackSrc={entry.affiche}
      landscape={homeDisplay?.format === "landscape"}
      sizes={`(max-width: 640px) ${homeDisplay?.format === "landscape" ? "90vw" : "46vw"}, ${homeDisplay?.width ?? 250}px`}
      alt={entry.titre}
      className={cn(
        "motion-safe:transition-transform motion-safe:duration-500 group-hover:scale-105",
        hideEpisodeImages && "blur-md",
      )}
    />
  );
  return view === "grid" ? (
    <Link
      href={href}
      prefetch={false}
      className={cn(
        "group flex h-full flex-col overflow-hidden rounded-2xl border bg-bg-soft transition duration-300 hover:-translate-y-1 hover:border-brand/60 hover:shadow-[0_24px_48px_-28px_rgba(0,0,0,.95)]",
        status === "next" ? "border-brand/60" : "border-line",
        past && "opacity-75",
      )}
    >
      <div className={`relative cf-hover-poster ${homeDisplay ? "cf-home-card-media" : "cf-poster-media"} overflow-hidden bg-panel`}>
        {poster}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
        <PosterHover />
        {version && (
          <span className="absolute left-2.5 top-2.5 rounded-lg border border-white/15 bg-black/65 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-white backdrop-blur-md">
            {version}
          </span>
        )}
        <span className="absolute bottom-2.5 left-2.5 rounded-full bg-black/65 px-2.5 py-1 text-[10px] font-semibold text-white/90 backdrop-blur-md">
          {kind}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3 sm:p-3.5">
        <p className="truncate text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{meta}</p>
        <h3
          title={entry.titre}
          className="line-clamp-2 min-h-[2.4em] text-sm font-bold leading-tight text-ink transition group-hover:text-brand-2 sm:text-[15px]"
        >
          {entry.titre}
        </h3>
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-2.5">
          <CalendarReleaseStatus status={status} />
          <ChevronRightIcon className="size-4 shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-brand-2" />
        </div>
      </div>
    </Link>
  ) : (
    <div className="relative grid grid-cols-[.75rem_minmax(0,1fr)] items-stretch gap-2 sm:grid-cols-[1.5rem_minmax(0,1fr)] sm:gap-4">
      <span className="relative flex items-center justify-center">
        <span
          className={cn(
            "absolute -inset-y-1.5 w-px bg-line",
            first && "top-1/2",
            last && "bottom-1/2",
          )}
        />
        <span
          className={cn(
            "relative z-10 rounded-full ring-4 ring-bg",
            status === "available"
              ? "size-2.5 bg-emerald-500"
              : status === "unavailable"
                ? "size-2.5 bg-red-500"
                : isNext || status === "next"
                  ? "size-3.5 bg-brand"
                  : "size-2.5 bg-muted/50",
          )}
        />
      </span>
      <Link
        prefetch={false}
        href={href}
        className={cn(
          "group flex min-w-0 items-center gap-3 overflow-hidden rounded-2xl border bg-bg-soft p-2.5 transition duration-300 hover:border-brand/60 hover:bg-panel sm:gap-4 sm:p-3",
          status === "next" ? "border-brand/60 bg-brand/[.05]" : "border-line",
          past && "opacity-75",
        )}
      >
        <div className="relative cf-hover-poster cf-poster-media w-16 shrink-0 overflow-hidden rounded-xl bg-panel sm:w-24">
          {poster}
          <PosterHover />
        </div>
        <div className="min-w-0 flex-1 py-0.5">
          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
            {version && (
              <span className="rounded-md border border-line bg-panel px-1.5 py-0.5 text-[10px] font-bold text-ink">
                {version}
              </span>
            )}
            <span>{kind}</span>
          </div>
          <h3 className="line-clamp-2 text-sm font-bold leading-tight text-ink transition group-hover:text-brand-2 sm:text-base">
            {entry.titre}
          </h3>
          <p className="mt-1 text-xs text-muted">{meta}</p>
          {(entry.episodeTitle || entry.synopsis) && (
            <p className="mt-1.5 hidden truncate text-sm text-muted/85 md:block">
              {entry.episodeTitle || entry.synopsis}
            </p>
          )}
          <div className="mt-2 sm:hidden">
            <CalendarReleaseStatus status={status} />
          </div>
        </div>
        <div className="hidden shrink-0 sm:block">
          <CalendarReleaseStatus status={status} />
        </div>
        <span className="hidden size-9 shrink-0 place-items-center rounded-full border border-line text-muted transition group-hover:border-brand group-hover:bg-brand group-hover:text-white sm:grid">
          <ChevronRightIcon className="size-4" />
        </span>
      </Link>
    </div>
  );
}
