import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ChevronRightIcon, PlayIcon } from "@/components/icons";
import { PartyStartLink } from "@/components/party-start-link";
import { redirect } from "next/navigation";
import { PosterImage } from "@/components/poster-image";
import { WatchPartyJoin } from "@/components/watch-party-join";
import { getAnimeDetail, getHomeData } from "@/lib/animes";
import { getSessionUser } from "@/lib/auth";
import { detailHref, firstPlayable, typeLabel, watchHref } from "@/lib/anime-types";

export const metadata: Metadata = { title: "CornFlix · Watch Party" };
export const dynamic = "force-dynamic";

export default async function WatchPartyPage({ searchParams }: {
  searchParams: Promise<{ title?: string }>;
}) {
  const [{ title }, user] = await Promise.all([searchParams, getSessionUser()]);
  if (typeof title === "string" && /^[\w-]{1,120}$/.test(title) && user) {
    const anime = await getAnimeDetail(title);
    if (anime) {
      const first = firstPlayable(anime);
      redirect(first ? `${watchHref(anime.id, first.season.slug, first.episode.number, undefined, anime.type)}?partyCreate=1` : detailHref(anime.id, anime.type));
    }
  }

  return (
    <div className="mx-auto max-w-[1376px] px-4 pb-20 pt-24 sm:px-7">
      <header className="mb-7 flex flex-wrap items-end justify-between gap-5">
        <div>
          <h1 className="page-title text-4xl text-ink sm:text-5xl lg:text-6xl">Watch Party</h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted sm:text-base">Regardez vos films, séries et animes avec vos amis. La lecture, les pauses et les épisodes sont synchronisés pour tout le salon.</p>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2" aria-label="Créer ou rejoindre un salon">
        <article className="flex min-h-[250px] flex-col justify-between rounded-[24px] border border-line bg-panel p-5 sm:p-8">
          <div>
            <div className="mb-5 flex items-center gap-3.5">
              <div><h2 className="font-display text-2xl font-semibold text-ink">Créer un salon</h2><p className="mt-1 text-xs text-muted">Invitez vos amis.</p></div>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-muted">Choisissez le programme et gardez les commandes de la lecture pour tout le groupe.</p>
          </div>
          <Link href={user ? "#choisir" : "/connexion?next=/watch-party"}
            className="mt-6 flex h-12 items-center justify-between gap-3 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-white hover:text-brand">
            {user ? "Choisir un titre" : "Se connecter pour créer"} <ChevronRightIcon className="size-5" />
          </Link>
        </article>
        <article className="rounded-[24px] border border-line bg-panel p-5 sm:p-8">
          <div className="mb-5 flex items-center gap-3.5">
            <div><h2 className="font-display text-2xl font-semibold text-ink">Rejoindre un salon</h2><p className="mt-1 text-xs text-muted">Vous avez reçu une invitation ?</p></div>
          </div>
          <WatchPartyJoin />
        </article>
      </section>

      <section id="choisir" className="mt-12 scroll-mt-24">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="page-title text-2xl text-ink sm:text-3xl">À regarder ensemble</h2><p className="mt-1 text-sm text-muted">Choisissez directement votre premier programme.</p></div>
          <Link href="/catalogue" aria-label="Tout le catalogue" title="Tout le catalogue" className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-white transition hover:bg-white hover:text-brand"><ChevronRightIcon className="size-6" /></Link>
        </div>
        <Suspense fallback={<ul aria-label="Chargement des titres" className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">{Array.from({ length: 8 }, (_, index) => <li key={index} className="space-y-2"><div className="aspect-[2/3] rounded-xl bg-black" /><div className="h-3 w-3/4 rounded bg-black" /></li>)}</ul>}>
          <PartyRecommendations signedIn={Boolean(user)} />
        </Suspense>
      </section>
    </div>
  );
}

async function PartyRecommendations({ signedIn }: { signedIn: boolean }) {
  const home = await getHomeData().catch(() => null);
  const entries = home?.trending.slice(0, 8) ?? [];
  if (!entries.length) return <p className="text-muted">Choisissez une fiche du catalogue pour lancer une party.</p>;

  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">
      {entries.map((item) => (
        <li key={item.id}>
          <PartyStartLink animeId={item.id} href={signedIn ? `/watch-party?title=${encodeURIComponent(item.id)}` : detailHref(item.id, item.type)}
            className="group block rounded-xl focus-visible:outline">
            <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-line bg-panel">
              <PosterImage src={item.affiche} alt="" className="size-full object-cover transition duration-300 group-hover:scale-105" />
              <div className="pointer-events-none absolute inset-0 flex items-end justify-end bg-gradient-to-t from-black/60 via-transparent to-transparent p-2.5">
                <span className="grid size-9 place-items-center rounded-full bg-brand text-white transition group-hover:bg-white group-hover:text-brand"><PlayIcon className="size-5" /></span>
              </div>
            </div>
            <p className="mt-2 truncate font-display font-semibold text-ink" title={item.titre}>{item.titre}</p>
            <p className="text-xs text-muted">{typeLabel(item.type)}</p>
          </PartyStartLink>
        </li>
      ))}
    </ul>
  );
}
