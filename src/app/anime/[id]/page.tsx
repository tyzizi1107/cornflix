import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CastRow } from "@/components/cast-row";
import { AnimeCard } from "@/components/anime-card";
import { InlineAnimeEditor } from "@/components/admin/inline-anime-editor";
import { AnimeDetailHero } from "@/components/anime-detail-hero";
import { SectionRow } from "@/components/section-row";
import { firstPlayable, typeLabel, watchHref } from "@/lib/anime-types";
import { getSimilar } from "@/lib/animes";
import { hiddenIds } from "@/lib/availability";
import { watchDetail } from "@/lib/watch-data";

const loadDetail = cache(watchDetail);

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const anime = await loadDetail(id);
  if (!anime) return { title: "CornFlix" };
  const hidden = await hiddenIds([id, anime.id]);
  if (hidden.has(id) || hidden.has(anime.id)) return { title: "CornFlix" };
  return {
    title: "CornFlix",
    description: anime.synopsis.slice(0, 180) || undefined,
    openGraph: { title: anime.titre, description: anime.synopsis.slice(0, 180) || undefined },
  };
}

export const dynamic = "force-dynamic";

export default async function AnimeDetailPage({ params }: PageProps) {
  const { id } = await params;
  const anime = await loadDetail(id);
  if (!anime) notFound();
  const hidden = await hiddenIds([id, anime.id]);
  if (hidden.has(id) || hidden.has(anime.id)) notFound();

  const playable = firstPlayable(anime);
  const releaseYear = anime.date ? new Date(anime.date).getFullYear() : null;
  const heroImage = anime.banniere ?? anime.affiche;
  // Le type peut arriver en "movie", "film" ou "Film" : un film n'affiche ni
  // saison, ni liste d'épisodes, ni pastille de langue cliquable.
  const isMovie = /^(movie|film)$/i.test(String(anime.type ?? "").trim());
  const hasVf = anime.languages.includes("vf");
  const hasVostfr = anime.languages.includes("vostfr");
  const playHref = playable
    ? watchHref(anime.id, playable.season.slug, playable.episode.number, playable.language)
    : null;

  return (
    <article className="relative pb-16">
      <InlineAnimeEditor animeId={anime.id} />
      <AnimeDetailHero
        key={anime.id}
        animeId={anime.id}
        titre={anime.titre}
        logo={anime.logo}
        synopsis={anime.synopsis}
        image={heroImage}
        year={releaseYear}
        typeLabel={typeLabel(anime.type)}
        genres={anime.genres}
        playHref={playHref}
        isMovie={isMovie}
        hasVostfr={hasVostfr}
        hasVf={hasVf}
        seasons={anime.index}
        score={anime.score}
      />

      <Suspense fallback={null}>
        <CastRow id={anime.id} />
      </Suspense>

      <Suspense
        fallback={
          <div
            className="mx-auto flex max-w-[1480px] gap-5 overflow-hidden px-4 pt-10 sm:px-6 lg:px-10"
            aria-label="Chargement des suggestions"
            role="status"
          >
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="aspect-[2/3] w-[148px] shrink-0 rounded-xl bg-black sm:w-[190px]" />
            ))}
          </div>
        }
      >
        <SimilarTitles anime={anime} />
      </Suspense>
    </article>
  );
}

async function SimilarTitles({ anime }: { anime: NonNullable<Awaited<ReturnType<typeof loadDetail>>> }) {
  const similar = await getSimilar(anime, 12).catch(() => []);
  if (!similar.length) return null;
  return (
    <div id="similaires" className="mx-auto mt-10 max-w-[1480px] scroll-mt-24 px-4 sm:px-6 lg:px-10">
      <SectionRow
        title="Titres similaires"
        href={`/catalogue?genre=${encodeURIComponent(anime.genres[0] ?? "")}`}
      >
        {similar.map((item) => (
          <AnimeCard key={item.id} anime={item} />
        ))}
      </SectionRow>
    </div>
  );
}
