import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CastRow } from "@/components/cast-row";
import { AnimeCard } from "@/components/anime-card";
import { InlineAnimeEditor } from "@/components/admin/inline-anime-editor";
import { AnimeDetailHero } from "@/components/anime-detail-hero";
import { SectionRow } from "@/components/section-row";
import { detailHref, firstPlayable, typeLabel, publicDetailLookupId, type PublicMediaKind } from "@/lib/anime-types";
import { seasonNumberOfSlug, watchUrl } from "@/lib/watch-url";
import { getSimilar } from "@/lib/animes";
import { hiddenIds } from "@/lib/availability";
import { getCatalogueDocument } from "@/lib/catalogue-db";
import { watchDetail } from "@/lib/watch-data";
import { cachedHomeLayout } from "@/lib/home-layout";
import { resolveCardDisplay } from "@/lib/card-display";

const loadDetail = cache(async (id: string, kind: PublicMediaKind) => {
  const lookup = publicDetailLookupId(id, kind);
  const result = await watchDetail(lookup);
  if (result || lookup === id) return result;
  // Anciens numéros publics : uniquement si aucun ID TMDB de cet espace ne correspond.
  const legacy = await getCatalogueDocument(id, { id: 1, mediaType: 1, format: 1 }).catch(() => null);
  if (!legacy) return null;
  const film = /^(movie-|film-)/i.test(legacy.id) || /^(movie|film)$/i.test(legacy.format ?? legacy.mediaType ?? "");
  if (film !== (kind === "film")) return null;
  return watchDetail(legacy.id);
});

export type CatalogueDetailProps = { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };

export async function catalogueDetailMetadata({ params }: CatalogueDetailProps, kind: PublicMediaKind): Promise<Metadata> {
  const { id } = await params;
  if (/^(tv|movie)-miaw-/.test(id)) return { title: "CornFlix" };
  const anime = await loadDetail(id, kind);
  if (!anime) return { title: "CornFlix" };
  const hidden = await hiddenIds([id, anime.id]);
  if (hidden.has(id) || hidden.has(anime.id)) return { title: "CornFlix" };
  const year = anime.date ? new Date(anime.date).getFullYear() : null;
  const title = `${anime.titre}${year && Number.isFinite(year) ? ` (${year})` : ""} · ${typeLabel(anime.type)} · CornFlix`;
  return {
    title,
    description: anime.synopsis.slice(0, 180) || undefined,
    openGraph: { title, description: anime.synopsis.slice(0, 180) || undefined },
  };
}

export async function CatalogueDetailPage({ params, searchParams }: CatalogueDetailProps, kind: PublicMediaKind) {
  const { id } = await params;
  const anime = await loadDetail(id, kind);
  if (!anime) notFound();
  const hidden = await hiddenIds([id, anime.id]);
  if (hidden.has(id) || hidden.has(anime.id)) notFound();
  const canonical = detailHref(anime.id, anime.type);
  if (canonical !== `/${kind}/${encodeURIComponent(id)}`) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(await (searchParams ?? Promise.resolve({})))) {
      if (Array.isArray(value)) value.forEach(item => query.append(key, item));
      else if (typeof value === "string") query.set(key, value);
    }
    redirect(canonical + (query.size ? `?${query}` : ""));
  }

  const releaseYear = anime.date ? new Date(anime.date).getFullYear() : null;
  const heroImage = anime.banniere ?? anime.affiche;
  // Le type peut arriver en "movie", "film" ou "Film" : un film n'affiche ni
  // saison, ni liste d'épisodes, ni pastille de langue cliquable.
  const isMovie = /^(movie|film)$/i.test(String(anime.type ?? "").trim());
  const homeLayout = isMovie ? null : await cachedHomeLayout().catch(() => null);
  const episodeDisplay = resolveCardDisplay("continueWatching", homeLayout?.sections.find(section => section.id === "continueWatching")?.display);
  const filmRuntime = isMovie ? anime.seasons[0]?.episodes[0]?.runtime ?? null : null;
  const playable = firstPlayable(anime);
  const playHref = playable
    ? watchUrl(
        anime,
        playable.season.slug,
        seasonNumberOfSlug(playable.season.slug),
        playable.episode.number,
      )
    : null;

  return (
    <article className="relative pb-16">
      <InlineAnimeEditor animeId={anime.id} />
      <AnimeDetailHero
        key={anime.id}
        animeId={anime.id}
        animeType={anime.type}
        titre={anime.titre}
        logo={anime.logo}
        synopsis={anime.synopsis}
        image={heroImage}
        year={releaseYear}
        runtime={filmRuntime}
        typeLabel={typeLabel(anime.type)}
        genres={anime.genres}
        playHref={playHref}
        isMovie={isMovie}
        seasons={anime.index}
        episodeDisplay={episodeDisplay}
        score={anime.score}
        status={anime.status ?? null}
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
              <div key={i} className="aspect-[2/3] cf-card-rail rounded-xl bg-black" />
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
