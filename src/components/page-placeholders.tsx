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
      <Heading>Calendrier</Heading>
      <div className="rounded-3xl border border-line bg-bg-soft">
        <SearchBar />
        <Toolbar />
        <div className="grid grid-cols-7 gap-1 px-2 pb-3 sm:gap-2 sm:px-7 sm:pb-6">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="h-24 rounded-xl bg-black" />
          ))}
        </div>
      </div>
      <div className="h-7 w-48 rounded-full bg-black" />
      {timeline ? [1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-center gap-4">
          <div className="h-4 w-12 rounded-full bg-black" />
          <div className="aspect-[2/3] w-12 rounded-lg bg-black sm:w-16" />
          <div className="flex-1">
            <Lines />
          </div>
        </div>
      )) : <PosterGrid />}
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
                    ? "w-[148px] shrink-0 sm:w-[190px] lg:w-[calc((100%-80px)/5)]"
                    : "home-ranked-card"
              }
            >
              <div
                className={`rounded-xl bg-black ${kind === "show" ? "aspect-[424/167]" : kind === "film" ? "aspect-[246.4/300]" : "aspect-[2/3]"}`}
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
export function EpisodePlaceholders({ title, count = 3 }: { title: string; count?: number }) {
  return (
    <section>
      <h2 className="mb-5 font-display text-2xl font-semibold sm:text-[30px]">{title}</h2>
      <div
        role="status"
        aria-label="Chargement des épisodes"
        className="flex gap-5 overflow-hidden lg:mx-[52px]"
      >
        {Array.from({ length: Math.min(count, 4) }, (_, i) => (
          <div key={i} className="w-[300px] shrink-0 lg:w-[calc((100%-40px)/3)]">
            <div className="aspect-[424/167] rounded-lg bg-black" />
            <Lines />
          </div>
        ))}
      </div>
    </section>
  );
}

export function MangaPlaceholders({ title, count = 3 }: { title: string; count?: number }) {
  return (
    <section>
      <h2 className="mb-5 font-display text-2xl font-semibold sm:text-[30px]">{title}</h2>
      <div
        role="status"
        aria-label="Chargement des mangas en cours"
        className="flex gap-5 overflow-hidden lg:mx-[52px]"
      >
        {Array.from({ length: Math.min(count, 4) }, (_, i) => (
          <div key={i} className="w-[300px] shrink-0 lg:w-[calc((100%-40px)/3)]">
            <div className="aspect-[424/167] rounded-lg bg-black" />
            <Lines />
          </div>
        ))}
      </div>
    </section>
  );
}

export function MangaCatalogueLoading() {
  return (
    <Frame>
      <div className="mb-6 space-y-3">
        <div className="h-3 w-24 rounded-full bg-black" />
        <div className="h-11 w-44 rounded-full bg-black" />
        <div className="h-4 w-full max-w-xl rounded-full bg-black" />
      </div>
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
    <div role="status" aria-label="Chargement du manga" className="relative isolate pb-20">
      <section className="border-b border-line">
        <div className="mx-auto max-w-[1200px] px-4 pb-10 pt-24 sm:px-6 lg:px-10 lg:pt-28">
          <div className="h-4 w-32 rounded-full bg-black" />
          <div className="mt-6 flex flex-col gap-8 sm:flex-row sm:items-start">
            <div className="aspect-[2/3] w-[150px] shrink-0 rounded-2xl bg-black sm:w-[210px] lg:w-[230px]" />
            <div className="min-w-0 flex-1 space-y-5">
              <div className="h-3 w-32 rounded-full bg-black" />
              <div className="h-10 w-2/3 max-w-md rounded-full bg-black" />
              <div className="flex flex-wrap gap-2">
                {Array.from({ length: 4 }, (_, i) => (
                  <div key={i} className="h-7 w-20 rounded-full bg-black" />
                ))}
              </div>
              <div className="space-y-2.5">
                <div className="h-4 w-full max-w-2xl rounded-full bg-black" />
                <div className="h-4 w-full max-w-xl rounded-full bg-black" />
                <div className="h-4 w-2/3 max-w-md rounded-full bg-black" />
              </div>
              <div className="flex flex-wrap gap-3">
                <div className="h-11 w-44 rounded-full bg-black" />
                <div className="h-11 w-40 rounded-full bg-black" />
              </div>
            </div>
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-[1200px] px-4 pt-10 sm:px-6 lg:px-10">
        <div className="h-8 w-48 rounded-full bg-black" />
        <div className="mt-5 grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8">
          {Array.from({ length: 16 }, (_, i) => (
            <div key={i} className="h-[61px] rounded-xl bg-black" />
          ))}
        </div>
      </section>
    </div>
  );
}

export function MangaReaderLoading() {
  return (
    <div role="status" aria-label="Chargement du lecteur manga" className="min-h-screen bg-[#08070a] pb-20 pt-16">
      <div className="border-y border-line bg-bg/95">
        <div className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="h-9 w-20 rounded-full bg-black" />
          <div className="flex-1 space-y-2 py-1">
            <div className="mx-auto h-4 w-40 rounded-full bg-black" />
            <div className="mx-auto h-3 w-52 rounded-full bg-black" />
          </div>
          <div className="h-9 w-28 rounded-lg bg-black" />
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-[1000px] flex-col items-center pt-2 sm:px-4">
        <div className="h-[72vh] w-full max-w-[900px] animate-pulse rounded bg-panel/60">
          <span className="sr-only">Chargement des pages…</span>
        </div>
        <div className="mt-3 h-[72vh] w-full max-w-[900px] bg-panel/30" />
      </div>
    </div>
  );
}
