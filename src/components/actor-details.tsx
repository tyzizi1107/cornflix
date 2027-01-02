"use client";

import type { ActorData } from "@/lib/actor-data";
import { Filmography, Biography } from "@/components/actor-profile";
import { LazyImage } from "@/components/lazy-image";

function date(value: string) {
  return new Date(value + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function ActorDetails({ data, popup = false }: { data: ActorData; popup?: boolean }) {
  const { name, photo, backdrop, birthday, deathday, placeOfBirth, bio, bioEnglish, items } = data;
  return (
    <article className={popup ? "relative isolate overflow-hidden pb-8" : "relative isolate pb-20"}>
      {backdrop && <div aria-hidden className="absolute inset-x-0 top-0 -z-10 h-[560px] overflow-hidden">
        <LazyImage src={backdrop} alt="" className="size-full object-cover object-[center_30%] opacity-60 transition-opacity duration-300" />
        <div className="absolute inset-0 bg-linear-to-r from-bg via-bg/70 to-transparent" />
        <div className="absolute inset-0 bg-linear-to-t from-bg via-bg/50 to-transparent" />
      </div>}
      <div className={popup ? "px-4 pt-14 sm:px-7" : "mx-auto max-w-[1480px] px-4 pt-24 sm:px-6 lg:px-10 lg:pt-36"}>
      <section className={`grid grid-cols-[96px_minmax(0,1fr)] items-center gap-5 sm:grid-cols-[185px_1fr] sm:gap-x-8 sm:gap-y-4 ${popup ? "" : "pb-5 lg:grid-cols-[224px_1fr] lg:pb-10"}`}>
        <div className="relative grid aspect-[3/4] place-items-center shadow-2xl overflow-hidden rounded-2xl bg-black text-4xl font-bold text-muted sm:row-span-2">
          <LazyImage
            src={photo}
            fallbackSrc="/images/distribution-indisponible.png"
            alt={name}
            fallbackAlt="Photo non disponible"
            className="absolute inset-0 size-full object-cover object-[center_25%] transition-opacity duration-300"
            fallbackClassName="absolute inset-0 size-full object-contain transition-opacity duration-300"
          />
        </div>
        <div className="min-w-0 sm:self-end">
          <h1 className={`font-display text-3xl font-bold leading-none tracking-tight sm:text-5xl ${popup ? "" : "lg:text-7xl"}`}>{name}</h1>
          <p className="mt-3 text-sm text-muted">{[birthday && date(birthday), placeOfBirth].filter(Boolean).join(" · ")}</p>
          {deathday && <p className="mt-1 text-sm text-muted">Décès le {date(deathday)}</p>}
        </div>
        <div className="col-span-2 max-w-2xl sm:col-span-1 sm:self-start">
          {bio ? <Biography text={bio} english={bioEnglish} /> : <p className="text-sm text-muted">Biographie indisponible.</p>}
        </div>
      </section>
      <Filmography items={items} />
      </div>
    </article>
  );
}
