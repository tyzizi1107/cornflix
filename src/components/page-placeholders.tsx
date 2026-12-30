"use client";

import { useOptionalAuth } from "./auth/auth-provider";
import type { ReactNode } from "react";

function Frame({ children, width = "max-w-[1480px]" }: { children: ReactNode; width?: string }) {
  return (
    <div
      role="status"
      aria-label="Chargement"
      className={`mx-auto space-y-6 px-4 pb-20 pt-24 sm:px-6 lg:px-10 lg:pt-28 ${width}`}
    >
      {children}
    </div>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">{children}</h1>
      <div className="h-4 w-24 rounded-full bg-black" />
    </div>
  );
}

function PosterGrid({ list = false }: { list?: boolean }) {
  return (
    <div
      className={`grid grid-cols-2 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 ${list ? "gap-x-3 sm:gap-x-5" : "gap-x-4 xl:gap-x-5"}`}
    >
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i}>
          <div className="aspect-[2/3] rounded-xl bg-black sm:rounded-2xl" />
          <Lines />
        </div>
      ))}
    </div>
  );
}
function Lines() {
  return (
    <div className="mt-3 space-y-2">
      <div className="h-3 w-3/4 rounded-full bg-black" />
      <div className="h-2 w-2/5 rounded-full bg-black" />
    </div>
  );
}

function SearchBar() {
  return (
    <div className="flex h-[73px] items-center gap-3 border-b border-line px-4 sm:h-[81px] sm:px-7">
      <div className="size-6 rounded-full bg-black" />
      <div className="h-5 w-2/5 rounded-full bg-black" />
    </div>
  );
}
function Toolbar() {
  return (
    <div className="flex flex-wrap justify-between gap-3 px-4 py-4 sm:px-7">
      <div className="h-11 w-full rounded-full bg-black sm:w-80" />
      <div className="h-11 w-full rounded-full bg-black sm:w-56" />
    </div>
  );
}

export function CatalogueLoading() {
  return (
    <Frame>
      <Heading>Catalogue</Heading>
      <div className="rounded-3xl border border-line bg-bg-soft">
        <SearchBar />
        <Toolbar />
        <div className="grid gap-3 px-4 pb-5 sm:grid-cols-3 sm:px-7">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-11 rounded-xl bg-black" />
          ))}
        </div>
      </div>
      <PosterGrid />
    </Frame>
  );
}
export function LibraryLoading() {
  return (
    <Frame>
      <Heading>Ma liste</Heading>
      <div className="rounded-3xl border border-line bg-bg-soft">
        <SearchBar />
        <Toolbar />
      </div>
      <PosterGrid list />
    </Frame>
  );
}
export function CalendarLoading() {
  const timeline = useOptionalAuth()?.user?.preferences.calendarView === "timeline";
  return (
    <Frame>
      <div className="flex items-end justify-between gap-4">
        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">Calendrier</h1>
        <div className="h-11 w-28 rounded-full bg-black" />
      </div>
      <div className="rounded-2xl border border-line bg-bg-soft sm:rounded-3xl">
        <div className="flex justify-between gap-3 px-4 pb-4 pt-5 sm:px-6 sm:pt-6"><div className="h-5 w-32 rounded-full bg-black" /><div className="h-4 w-16 rounded-full bg-black" /></div>
        <div className="grid grid-cols-7 gap-1 px-2 pb-4 sm:gap-2 sm:px-6 sm:pb-6">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="h-[88px] rounded-xl bg-black sm:h-32 sm:rounded-2xl" />
          ))}
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-3 border-b border-line pb-5"><div className="h-12 w-full rounded-full bg-black sm:w-80" /><div className="h-12 w-full rounded-xl bg-black sm:w-80" /></div>
      <div className="h-7 w-48 rounded-full bg-black" />
      {timeline ? [1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-center gap-3 sm:gap-6">
          <div className="h-4 w-12 rounded-full bg-black sm:w-20" />
          <div className="size-2 rounded-full bg-panel-2" />
          <div className="flex min-w-0 flex-1 items-center gap-4 rounded-xl border border-line bg-bg-soft p-3"><div className="aspect-[2/3] w-14 rounded-lg bg-black sm:w-20" /><div className="flex-1"><Lines /></div></div>
        </div>
      )) : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">{Array.from({ length: 12 }, (_, i) => <div key={i} className="overflow-hidden rounded-xl border border-line bg-bg-soft sm:rounded-2xl"><div className="aspect-[2/3] bg-black" /><div className="px-3 pb-3"><Lines /><div className="mt-3 h-3 w-20 rounded-full bg-black" /></div></div>)}</div>}
    </Frame>
  );
}

export function ProfilePlaceholder() {
  return (
    <div role="status" aria-label="Chargement du compte" className="space-y-5 sm:space-y-7">
      <div className="flex h-36 items-center justify-between rounded-3xl border border-line bg-panel p-6 sm:h-44">
        <div className="h-8 w-2/5 rounded-full bg-black" />
        <div className="size-12 rounded-full bg-black" />
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[278px_minmax(0,1fr)] lg:gap-7">
        <div className="flex gap-2 rounded-full border border-line bg-panel p-1 lg:flex-col lg:rounded-3xl lg:p-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-11 w-full rounded-full bg-black" />
          ))}
        </div>
        <div className="min-w-0 space-y-6 rounded-3xl border border-line bg-panel p-6">
          <div className="h-7 w-36 rounded-lg bg-black" />
          <div className="flex flex-col items-center gap-6 sm:flex-row">
            <div className="size-28 rounded-full bg-black" />
            <div className="w-full space-y-5 sm:flex-1">
              {[1, 2].map((i) => (
                <div key={i} className="h-12 rounded-xl bg-black" />
              ))}
            </div>
          </div>
          <div className="flex gap-3 overflow-hidden border-t border-line pt-8">
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="size-14 shrink-0 rounded-full bg-black" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
export function AccountLoading() {
  return (
    <Frame width="max-w-[1320px]">
      <ProfilePlaceholder />
    </Frame>
  );
}

export function HeroPlaceholder() {
  return (
    <div
      role="status"
      aria-label="Chargement de la bannière"
      className="flex min-h-[clamp(580px,67svh,810px)] items-end bg-bg-soft"
    >
      <div className="mx-auto flex w-full max-w-[1480px] flex-col justify-between gap-7 px-4 pb-10 sm:px-6 lg:flex-row lg:items-end lg:px-10 lg:pb-14">
        <div className="w-full max-w-[620px] space-y-5">
          <div className="h-28 w-3/4 rounded-2xl bg-black sm:h-40" />
          <div className="h-5 w-1/2 rounded-full bg-black" />
          <div className="space-y-3">
            {["w-full", "w-full", "w-2/3"].map((size, i) => (
              <div key={i} className={`h-3 rounded-full bg-black ${size}`} />
            ))}
          </div>
          <div className="flex gap-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-8 w-20 rounded-full bg-black" />
            ))}
          </div>
        </div>
        <div className="flex flex-col items-center gap-3">
          <div className="h-13 w-52 rounded-full bg-black" />
          <div className="flex gap-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="size-11 rounded-full bg-black" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
export function MediaLoading({ kind = "home" }: { kind?: "home" | "show" | "film" }) {
  return (
    <>
      <HeroPlaceholder />
      <div className="mx-auto max-w-[1480px] space-y-6 overflow-hidden px-4 pb-20 sm:px-6 lg:px-10">
        {kind === "home" && (
          <div className="flex justify-center gap-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="aspect-video w-[15vw] max-w-24 rounded-xl bg-black" />
            ))}
          </div>
        )}
        {kind === "show" && <div className="h-16 rounded-2xl bg-black" />}
        <div className="mt-7 h-8 w-48 rounded-xl bg-black" />
        <div className="flex gap-5 overflow-hidden lg:mx-[52px]">
          {Array.from({ length: 7 }, (_, i) => (
            <div
              key={i}
              className={
                kind === "show"
                  ? "w-[300px] shrink-0 lg:w-[calc((100%-40px)/3)]"
                  : kind === "film"
                    ? "w-[148px] shrink-0 sm:w-[190px] lg:w-[calc((100%-80px)/5)] xl:w-[calc((100%-100px)/6)]"
                    : "home-ranked-card"
              }
            >
              <div
                className={`rounded-xl bg-black ${kind === "show" ? "aspect-[424/167]" : "aspect-[2/3]"}`}
              />
              <Lines />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
export function SeriesLoading() {
  return <MediaLoading kind="show" />;
}
export function MovieLoading() {
  return <MediaLoading kind="film" />;
}
export function PartyLoading() {
  return (
    <Frame>
      <div className="space-y-4">
        <div className="h-11 w-56 rounded bg-black" />
        <div className="h-4 w-[min(100%,520px)] rounded bg-black" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 2 }, (_, index) => (
          <div key={index} className="flex h-[270px] flex-col justify-between rounded-[24px] border border-line bg-panel p-5 sm:p-8">
            <div className="space-y-3"><div className="h-7 w-48 rounded bg-black" /><div className="h-4 w-3/4 rounded bg-black" /></div>
            <div className="h-12 rounded-xl bg-black" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="aspect-[2/3] rounded-xl bg-black" />)}
      </div>
    </Frame>
  );
}
export function NoticesLoading({ announcements = false }: { announcements?: boolean }) {
  return (
    <Frame width={announcements ? "max-w-[900px]" : "max-w-[760px]"}>
      <Heading>{announcements ? "Annonces" : "Notifications"}</Heading>
      {[1, 2, 3].map((i) => (
        <div key={i} className="flex gap-4 rounded-2xl border border-line bg-panel p-5">
          <div className="size-10 rounded-xl bg-black" />
          <div className="flex-1">
            <Lines />
            {announcements && <Lines />}
          </div>
        </div>
      ))}
    </Frame>
  );
}
export function AnnouncementsLoading() {
  return <NoticesLoading announcements />;
}
export function PlayerLoading() {
  return (
    <div role="status" aria-live="polite" aria-label="Chargement du lecteur" className="relative grid h-dvh place-items-center bg-black">
      <span aria-hidden="true" className="size-11 animate-spin rounded-full border-[3px] border-white/25 border-t-brand" />
      <span className="absolute top-[calc(50%+2.5rem)] px-4 text-center text-sm font-medium text-white/90">
        Chargement du lecteur…
      </span>
    </div>
  );
}
function ResumePlaceholders({ title, subtitle, label, count, portrait = false }: {
  title: string; subtitle: string; label: string; count: number; portrait?: boolean;
}) {
  return (
    <section>
      <div className="mb-5">
        <h2 className="font-display text-2xl font-semibold tracking-tight text-ink sm:text-[30px]">{title}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">{subtitle}</p>
      </div>
      <div role="status" aria-label={label} className="flex gap-3 overflow-hidden px-1 pb-2 sm:gap-5">
        {Array.from({ length: Math.min(count, portrait ? 5 : 4) }, (_, i) => (
          <div key={i} className={`shrink-0 ${portrait ? "w-[148px] sm:w-[190px] lg:w-[calc((100%-80px)/5)] xl:w-[calc((100%-100px)/6)]" : "w-[300px] lg:w-[calc((100%-40px)/3)]"}`}>
            <div className={`rounded-lg bg-black ${portrait ? "aspect-[2/3]" : "aspect-[424/167]"}`} />
            <Lines />
          </div>
        ))}
      </div>
    </section>
  );
}

export function EpisodePlaceholders({ title, count = 3 }: { title: string; count?: number }) {
  return <ResumePlaceholders title={title} count={count} subtitle="La suite de vos histoires préférées." label="Chargement des épisodes" />;
}

export function MangaPlaceholders({ title, count = 3, subtitle = "La suite de vos scans et webtoons préférés." }: { title: string; count?: number; subtitle?: string }) {
  return <ResumePlaceholders title={title} count={count} subtitle={subtitle} label="Chargement des mangas" portrait />;
}

export function MangaCatalogueLoading() {
  return (
    <Frame>
      <h1 className="mb-6 font-display text-4xl font-bold tracking-tight sm:text-5xl">Mangas</h1>
      <div className="rounded-3xl border border-line bg-bg-soft">
        <SearchBar />
        <Toolbar />
      </div>
      <div className="mt-8 h-7 w-40 rounded-full bg-black" />
      <PosterGrid />
    </Frame>
  );
}

export function MangaDetailLoading() {
  return (
    <div role="status" aria-label="Chargement du manga" className="relative isolate pb-24">
      <section className="bg-gradient-to-b from-panel to-bg">
        <div className="mx-auto max-w-[1480px] px-4 pb-8 pt-24 sm:px-6 lg:px-10 lg:pt-28">
          <div className="h-4 w-32 rounded-full bg-black/50" />
          <div className="mt-8 grid items-end gap-7 md:grid-cols-[200px_minmax(0,1fr)] lg:grid-cols-[245px_minmax(0,1fr)] lg:gap-10">
            <div className="aspect-[2/3] w-40 animate-pulse rounded-2xl bg-black/50 md:w-full" />
            <div className="max-w-3xl space-y-5">
              <div className="h-12 w-2/3 max-w-md animate-pulse rounded-full bg-black/50" />
              <div className="h-4 w-1/2 rounded-full bg-black/50" />
              <div className="space-y-2.5">
                <div className="h-4 w-full rounded-full bg-black/50" />
                <div className="h-4 w-4/5 rounded-full bg-black/50" />
                <div className="h-4 w-2/3 rounded-full bg-black/50" />
              </div>
              <div className="flex flex-wrap gap-3">
                <div className="h-13 w-40 rounded-2xl bg-black/50" />
                <div className="h-13 w-44 rounded-2xl bg-black/50" />
              </div>
            </div>
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-[1480px] px-4 pt-5 sm:px-6 lg:px-10">
        <div className="h-24 rounded-2xl border border-line bg-bg-soft" />
        <div className="mt-8 h-8 w-40 rounded-full bg-black" />
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {Array.from({ length: 12 }, (_, i) => <div key={i} className="animate-pulse overflow-hidden rounded-xl border border-line bg-panel"><div className="aspect-[2/3] bg-black/50" /><div className="space-y-2 px-3 py-3"><div className="h-4 w-3/4 rounded bg-black/50" /><div className="h-3 w-1/2 rounded bg-black/50" /></div></div>)}
        </div>
      </section>
    </div>
  );
}

export function MangaReaderLoading() {
  return (
    <div role="status" aria-label="Chargement du lecteur manga" className="flex h-full flex-col bg-[#101013] text-white">
      <div className="flex items-center justify-between gap-4 border-b border-white/10 bg-[#171619] px-4 py-4">
        <div className="flex items-center gap-3"><div className="size-10 animate-pulse rounded-xl bg-white/10" /><div className="h-4 w-28 animate-pulse rounded bg-white/10" /></div>
        <div className="hidden h-10 w-64 animate-pulse rounded-xl bg-white/10 sm:block" />
        <div className="h-10 w-24 animate-pulse rounded-lg bg-white/10" />
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        <div className="flex h-full max-h-[840px] w-full max-w-[500px] animate-pulse items-center justify-center rounded bg-white/5">
          <span className="text-sm text-white/50">Chargement des pages…</span>
        </div>
      </div>
      <div className="space-y-4 border-t border-white/10 bg-[#171619] px-6 py-5">
        <div className="mx-auto h-1 max-w-[900px] rounded bg-white/10" />
        <div className="mx-auto h-9 w-52 animate-pulse rounded-lg bg-white/10" />
      </div>
    </div>
  );
}
