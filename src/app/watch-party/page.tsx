import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { PartyStartLink } from "@/components/party-start-link";
import { redirect } from "next/navigation";
import { PosterImage } from "@/components/poster-image";
import { WatchPartyJoin } from "@/components/watch-party-join";
import { getAnimeDetail, getHomeData } from "@/lib/animes";
import { getSessionUser } from "@/lib/auth";
import { detailHref, firstPlayable, typeLabel, watchHref } from "@/lib/anime-types";

export const metadata: Metadata = { title: "Watch Party · CornFlix" };
export const dynamic = "force-dynamic";

export default async function WatchPartyPage({ searchParams }: {
  searchParams: Promise<{ title?: string }>;
}) {
  const [{ title }, user] = await Promise.all([searchParams, getSessionUser()]);
  if (typeof title === "string" && /^[\w-]{1,120}$/.test(title) && user) {
    const anime = await getAnimeDetail(title);
    if (anime) {
      const first = firstPlayable(anime);
      redirect(first ? `${watchHref(anime.id, first.season.slug, first.episode.number)}?partyCreate=1` : detailHref(anime.id));
    }
  }

  return (
    <div className="mx-auto max-w-[1376px] px-4 pb-20 pt-24 sm:px-7">
      <section className="grid gap-8 rounded-[2rem] border border-line bg-gradient-to-br from-panel via-bg-soft to-brand/15 p-6 sm:p-10 lg:grid-cols-[1fr_390px] lg:items-end lg:p-14">
        <div>
          <h1 className="page-title text-5xl text-ink sm:text-6xl">Watch Party</h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-muted">
            Choisissez un titre, envoyez le lien à vos amis et lancez la lecture quand tout le monde est prêt. Les pauses et les changements d’épisode sont synchronisés.
          </p>
          <Link href={user ? "#choisir" : "/connexion?next=/watch-party"}
            className="mt-6 inline-flex rounded-full bg-brand px-5 py-3 text-sm font-semibold text-white">
            {user ? "Choisir un titre" : "Se connecter pour créer"}
          </Link>
        </div>
        <div className="rounded-2xl border border-line bg-panel p-4 sm:p-5"><WatchPartyJoin /></div>
      </section>

      <section id="choisir" className="mt-12 scroll-mt-24">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="page-title text-3xl text-ink">À regarder ensemble</h2>
          <Link href="/catalogue" className="text-sm font-semibold text-brand-2">Tout le catalogue</Link>
        </div>
        <Suspense fallback={<p role="status" className="text-muted">Chargement des titres…</p>}>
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
          <PartyStartLink animeId={item.id} href={signedIn ? `/watch-party?title=${encodeURIComponent(item.id)}` : detailHref(item.id)}
            className="group block rounded-xl focus-visible:outline">
            <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-line bg-panel">
              <PosterImage src={item.affiche} alt="" className="transition group-hover:scale-105" />
            </div>
            <p className="mt-2 truncate font-display font-semibold text-ink" title={item.titre}>{item.titre}</p>
            <p className="text-xs text-muted">{typeLabel(item.type)}</p>
          </PartyStartLink>
        </li>
      ))}
    </ul>
  );
}
