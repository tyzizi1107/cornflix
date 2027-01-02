import Link from "next/link";
import { notFound } from "next/navigation";
import { PosterImage } from "@/components/poster-image";
import { ArrowLeftIcon } from "@/components/icons";
import { calendarReleaseMeta, calendarReleaseStatus, CalendarReleaseStatus } from "@/components/calendar/calendar-release";
import { getCalendar, getWeekInfo } from "@/lib/calendar";

import type { Metadata } from "next";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params, searchParams }: {
  params: Promise<{id:string}>;
  searchParams: Promise<{episode?:string; saison?:string}>;
}): Promise<Metadata> {
  const [{id}, query, days] = await Promise.all([params, searchParams, getCalendar()]);
  const found = days.flatMap(day => [...day.vo, ...day.vf]).find(e => e.id === id && (!query.episode || e.episode === query.episode) && (!query.saison || e.season === query.saison));
  return { title: found ? `CornFlix · Calendrier · ${found.titre}` : "CornFlix · Calendrier" };
}

export default async function CalendarEntryPage({ params, searchParams }: {
  params: Promise<{id:string}>;
  searchParams: Promise<{episode?:string; saison?:string}>;
}) {
  const [{id}, query, days] = await Promise.all([params, searchParams, getCalendar()]);
  const { week, todayIndex } = getWeekInfo();
  const matches = days.flatMap((day, index) => [...day.vo, ...day.vf].filter(e => e.id === id && (!query.episode || e.episode === query.episode) && (!query.saison || e.season === query.saison)).map(entry => ({entry,index})));
  const found = matches[0];
  if (!found) notFound();
  const {entry,index} = found;
  const tmdb = /^(tv|movie)-(\d+)$/.exec(entry.tmdbId ?? "");
  return <main className="mx-auto min-h-screen max-w-5xl px-5 pb-24 pt-28 sm:px-8">
    <Link href="/calendrier" className="mb-8 inline-flex items-center gap-2 text-sm font-medium text-muted hover:text-ink"><ArrowLeftIcon className="size-4" /> Calendrier</Link>
    <div className="grid gap-8 sm:grid-cols-[200px_1fr] sm:items-start">
      <div className="cf-poster-media w-40 overflow-hidden rounded-xl border border-line bg-panel sm:w-full"><PosterImage src={entry.affiche} alt={entry.titre}/></div>
      <div className="min-w-0">
        <p className="mb-2 text-sm font-semibold text-brand-2">{week[index].day} {week[index].date} {week[index].month}</p>
        <h1 className="font-display text-3xl font-bold text-ink sm:text-5xl">{entry.titre}</h1>
        <p className="mt-4 text-sm text-muted">{calendarReleaseMeta(entry)}{entry.releaseLang ? " · " + entry.releaseLang.toUpperCase() : ""}</p>
        <div className="mt-4"><CalendarReleaseStatus status={calendarReleaseStatus(entry,index>todayIndex)} /></div>
        {entry.episodeTitle && <h2 className="mt-6 text-lg font-semibold">{entry.episodeTitle}</h2>}
        {entry.synopsis && <p className="mt-4 leading-relaxed text-muted">{entry.synopsis}</p>}
        <p className="mt-6 text-sm text-muted">Cette sortie est répertoriée au calendrier. Elle n’est pas encore rattachée à une fiche du catalogue CornFlix.</p>
        {tmdb && <a className="mt-5 inline-flex rounded-full border border-line bg-panel px-5 py-3 text-sm font-semibold hover:border-brand" href={`https://www.themoviedb.org/${tmdb[1]}/${tmdb[2]}?language=fr-FR`} target="_blank" rel="noreferrer">Fiche TMDB</a>}
      </div>
    </div>
  </main>;
}
