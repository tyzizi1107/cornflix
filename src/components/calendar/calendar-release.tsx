import Link from "next/link";
import { PosterImage } from "@/components/poster-image";
import { ChevronRightIcon } from "@/components/icons";
import { detailHref, typeLabel } from "@/lib/anime-types";
import type { CalendarEntry } from "@/lib/calendar";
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

export type ReleaseStatus = "postponed" | "available" | "unavailable" | "next" | "upcoming" | "elapsed" | "unknown";

export function calendarReleaseStatus(entry: CalendarEntry, upcoming: boolean): ReleaseStatus {
  if (entry.reporte) return "postponed";
  if (entry.disponible === true) return "available";
  if (entry.disponible === false) return "unavailable";
  return upcoming ? "upcoming" : "unknown";
}

const statuses: Record<ReleaseStatus, { label: string; tone: string }> = {
  postponed: { label: "Reporté", tone: "text-amber-400" },
  available: { label: "Disponible", tone: "text-emerald-500" },
  unavailable: { label: "Indisponible", tone: "text-red-500" },
  next: { label: "Prochaine sortie", tone: "text-amber-400" },
  upcoming: { label: "À venir", tone: "text-muted" },
  elapsed: { label: "À vérifier", tone: "text-muted" },
  unknown: { label: "Non vérifié", tone: "text-muted" },
};

export function CalendarReleaseStatus({ status, className }: { status: ReleaseStatus; className?: string }) {
  return <span className={cn(
    "inline-flex max-w-full min-w-0 items-center gap-1.5 text-xs font-medium",
    status === "available" && "rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-1",
    status === "unavailable" && "rounded-full border border-red-500/25 bg-red-500/10 px-2 py-1",
    statuses[status].tone,
    className,
  )}>
    <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full bg-current", status === "next" && "motion-safe:animate-pulse")} />
    <span className="truncate">{statuses[status].label}</span>
  </span>;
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
};

/** A single visual treatment shared by the calendar and the home page. */
export function CalendarReleaseCard({
  entry, version, view, status, isNext, first, last, hideEpisodeImages,
}: CalendarReleaseCardProps) {
  const href = calendarReleaseHref(entry);
  const meta = calendarReleaseMeta(entry);
  const poster = (
    <PosterImage
      src={entry.affiche?.replace("/t/p/original/", "/t/p/w342/") ?? null}
      alt={entry.titre}
      className={cn(
        "motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-105",
        hideEpisodeImages && "blur-md",
      )}
    />
  );
  return view === "grid" ? (
    <Link href={href} prefetch={false} className={cn("group block h-full overflow-hidden rounded-xl border bg-bg-soft transition hover:border-brand/65 sm:rounded-2xl", status === "next" ? "border-brand/70" : "border-line")}>
      <div className="relative aspect-[2/3] overflow-hidden bg-panel">
        {poster}
        {version && <span className="absolute right-2 top-2 rounded-md border border-white/10 bg-black/75 px-2 py-1 text-[10px] font-bold text-white backdrop-blur-md">{version}</span>}
      </div>
      <div className="p-3 sm:p-3.5">
        <h3 title={entry.titre} className="line-clamp-2 min-h-[2.5em] text-sm font-bold leading-tight text-ink transition group-hover:text-brand-2 sm:text-base">{entry.titre}</h3>
        <p className="mt-1 truncate text-xs text-muted">{meta}</p>
        <div className="mt-3 border-t border-line pt-2.5"><CalendarReleaseStatus status={status} /></div>
      </div>
    </Link>
  ) : (
    <div className="relative grid grid-cols-[.75rem_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[1.5rem_minmax(0,1fr)] sm:gap-4">
      <span className="relative flex h-full items-center justify-center">
        <span
          className={cn(
            "absolute -inset-y-1.5 w-px bg-line",
            first && "top-1/2",
            last && "bottom-1/2",
          )}
        />
        <span
          className={cn(
            "relative rounded-full ring-4 ring-bg",
            status === "available" ? "size-2.5 bg-emerald-500" : status === "unavailable" ? "size-2.5 bg-red-500" : isNext ? "size-3.5 bg-brand" : "size-2.5 bg-muted/50",
          )}
        />
      </span>
      <Link
        prefetch={false}
        href={href}
        className={cn("group flex min-w-0 items-center gap-3 overflow-hidden rounded-xl border bg-bg-soft p-2.5 transition hover:border-brand/60 hover:bg-panel sm:gap-5 sm:rounded-2xl sm:p-3.5", status === "next" ? "border-brand/65 bg-brand/[.04]" : "border-line")}
      >
        <div className="aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-lg bg-panel sm:w-20">{poster}</div>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-medium text-muted">
            {version && <span className="rounded border border-line bg-panel px-1.5 py-0.5 text-[10px] font-bold text-ink">{version}</span>}
            <span>{entry.mediaType === "film" ? "Film" : entry.mediaType === "serie" ? "Série" : entry.mediaType === "scan" ? "Scan" : entry.mediaType === "webcomic" ? "Webcomic" : "Anime"}</span>
          </div>
          <h3 className="line-clamp-2 text-sm font-bold group-hover:text-brand-2 sm:text-base">
            {entry.titre}
          </h3>
          <p className="mt-1 text-xs text-muted">
            {meta}
          </p>
          {(entry.episodeTitle || entry.synopsis) && (
            <p className="mt-2 hidden truncate text-sm text-muted md:block">{entry.episodeTitle || entry.synopsis}</p>
          )}
          <div className="mt-2 sm:hidden"><CalendarReleaseStatus status={status} /></div>
        </div>
        <div className="hidden shrink-0 sm:block"><CalendarReleaseStatus status={status} /></div>
        <ChevronRightIcon className="hidden size-5 shrink-0 text-muted sm:block" />
      </Link>
    </div>
  );
}
