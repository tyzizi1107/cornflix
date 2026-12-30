import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MangaChapters } from "@/components/mangas/manga-chapters";
import { MangaDetailActions } from "@/components/mangas/manga-detail-actions";
import { mangaVariantDisplayLabel } from "@/lib/mangas-types";
import { PosterImage } from "@/components/poster-image";
import { HeroBackdrop } from "@/components/hero-backdrop";
import { ArrowLeftIcon, AlertTriangleIcon } from "@/components/icons";
import { StarRating } from "@/components/star-rating";
import { getMangaEntry, resolveMangaDisplayInfo, resolveMangaSelection } from "@/lib/mangas";
import { detailHref } from "@/lib/anime-types";
import { mangaCoverDisplayUrl, mangaFirstChapterImage, mangaTmdbPoster } from "@/lib/manga-pages";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ variant?: string; lang?: string; retry?: string }>;
};

function normalizeSlug(value: string): string {
  try { return decodeURIComponent(value).trim().toLowerCase(); }
  catch { return value.trim().toLowerCase(); }
}

function catalogueHref(info: { catalogueId: string; catalogueType: string }): string {
  return detailHref(info.catalogueId, info.catalogueType);
}

export async function generateMetadata({ params }: Pick<PageProps, "params">): Promise<Metadata> {
  const slug = normalizeSlug((await params).slug);
  const entry = /^[a-z0-9._-]+$/.test(slug) ? await getMangaEntry(slug).catch(() => null) : null;
  if (!entry) return { title: "CornFlix · Mangas" };
  // La fiche ne doit pas attendre TMDB pour simplement fournir son titre.
  const info = entry.info;
  const titre = info?.titre ?? entry.titre;
  const year = info?.year ? ` (${info.year})` : "";
  const description = info?.synopsis?.trim() || `Lire les scans de ${titre} sur CornFlix.`;
  return {
    title: `${titre}${year} · Manga · CornFlix`,
    description: description.slice(0, 180),
    openGraph: { title: titre, description: description.slice(0, 180), images: entry.affiche ? [{ url: entry.affiche }] : undefined },
  };
}

export default async function MangaDetailPage({ params, searchParams }: PageProps) {
  const slug = normalizeSlug((await params).slug);
  if (!/^[a-z0-9._-]+$/.test(slug)) notFound();
  const query = await searchParams;
  const entry = await getMangaEntry(slug);
  if (!entry) notFound();

  const resolved = await resolveMangaSelection(entry, { variant: query.variant, lang: query.lang, retry: query.retry === "1" });
  if (!resolved) notFound();
  const { selection, meta, fallback } = resolved;
  const info = await resolveMangaDisplayInfo(entry, meta).catch(() => null);
  const variantLabel = mangaVariantDisplayLabel({ ...selection.variant, label: meta?.variantLabel ?? selection.variant.label }, entry.variants);
  const queryString = new URLSearchParams({ variant: selection.variant.key, lang: selection.lang.code });
  const retryQuery = new URLSearchParams({ retry: "1", ...(query.variant ? { variant: query.variant } : {}), ...(query.lang ? { lang: query.lang } : {}) });
  const titre = info?.titre ?? entry.titre;
  const fallbackPoster = mangaTmdbPoster(info, entry.affiche);
  const poster = mangaCoverDisplayUrl(mangaFirstChapterImage(meta)) ?? fallbackPoster;
  const synopsis = info?.synopsis ?? meta?.synopsis ?? null;
  const chapters = meta?.chapters ?? [];
  const firstChapter = chapters[0];
  const lastChapter = chapters[chapters.length - 1];

  return (
    <div className="relative isolate pb-24">
      <section className="hero-canvas relative isolate text-white">
        <div className="absolute inset-x-0 top-0 -bottom-28 -z-10 overflow-hidden">
          <HeroBackdrop image={info?.banniere ?? poster} />
          <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(15,9,10,.94),rgba(15,9,10,.72)_45%,rgba(15,9,10,.35))]" />
          <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(15,9,10,.75),transparent_35%,rgba(15,9,10,.55)_70%,var(--color-bg)_100%)]" />
        </div>

        <div className="mx-auto max-w-[1480px] px-4 pb-8 pt-24 sm:px-6 lg:px-10 lg:pt-28">
          <Link href="/mangas" prefetch={false} className="inline-flex items-center gap-2 text-sm font-semibold text-white/75 transition hover:text-white">
            <ArrowLeftIcon className="size-4" /> Tous les mangas
          </Link>
          <div className="mt-8 grid items-end gap-7 md:grid-cols-[200px_minmax(0,1fr)] lg:grid-cols-[245px_minmax(0,1fr)] lg:gap-10">
            <div className="aspect-[2/3] w-40 overflow-hidden rounded-2xl border border-white/15 bg-panel shadow-2xl md:w-full">
              <PosterImage src={poster} fallbackSrc={fallbackPoster} alt={titre} />
            </div>
            <div className="min-w-0 max-w-3xl">
              <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">{titre}</h1>
              <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold text-white/80">
                {info && info.score > 0 && <StarRating score={info.score} />}
                {info?.year && <span>{info.year}</span>}
                <span>Manga</span>
                {chapters.length > 0 && <span>{chapters.length} chapitre{chapters.length > 1 ? "s" : ""}</span>}
                <span>{selection.lang.label}</span>
                <span>{variantLabel}</span>
              </div>
              {synopsis && <p className="mt-4 max-w-2xl leading-7 text-white/85">{synopsis}</p>}
              {Boolean(info?.genres.length) && (
                <div className="mt-5 flex flex-wrap gap-2">
                  {info?.genres.slice(0, 6).map((genre) => <span key={genre} className="rounded-full bg-brand px-3.5 py-2 text-xs font-semibold text-white">{genre}</span>)}
                </div>
              )}
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <MangaDetailActions slug={slug} variant={selection.variant.key} lang={selection.lang.code} chapters={chapters} />
                {info?.catalogueId && <Link href={catalogueHref({ catalogueId: info.catalogueId, catalogueType: info.catalogueType ?? "serie" })} prefetch={false}
                  className="inline-flex h-13 items-center gap-2 rounded-2xl border border-white/20 bg-black/20 px-5 text-sm font-bold text-white transition hover:bg-white/15">
                  Voir l’anime
                </Link>}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1480px] px-4 pt-5 sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-end justify-between gap-5 rounded-2xl border border-line bg-bg-soft p-4 sm:p-5">
          <div className="min-w-0">
            <p className="mb-2 text-xs font-semibold text-muted">Version</p>
            <div className="flex flex-wrap gap-1.5 rounded-xl bg-panel p-1">
              {entry.variants.map((variant) => {
                const active = variant.key === selection.variant.key;
                const lang = variant.langs.find((item) => item.code === selection.lang.code) ?? variant.langs.find((item) => item.code === "vf") ?? variant.langs[0];
                if (!lang) return null;
                return <Link key={variant.key}
                  href={`/mangas/${slug}?${new URLSearchParams({ variant: variant.key, lang: lang.code })}`}
                  prefetch={false} aria-current={active ? "page" : undefined}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${active ? "bg-brand text-white" : "text-muted hover:bg-panel-2 hover:text-ink"}`}>
                  {active ? variantLabel : mangaVariantDisplayLabel(variant, entry.variants)}
                </Link>;
              })}
            </div>
          </div>
          {selection.variant.langs.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold text-muted">Langue</p>
              <div className="flex flex-wrap gap-1.5 rounded-xl bg-panel p-1">
                {selection.variant.langs.map((lang) => (
                  <Link key={lang.code}
                    href={`/mangas/${slug}?${new URLSearchParams({ variant: selection.variant.key, lang: lang.code })}`}
                    prefetch={false} aria-current={lang.code === selection.lang.code ? "page" : undefined}
                    className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${lang.code === selection.lang.code ? "bg-brand text-white" : "text-muted hover:bg-panel-2 hover:text-ink"}`}>
                    {lang.label}
                  </Link>
                ))}
              </div>
            </div>
          )}
          {firstChapter !== undefined && lastChapter !== undefined && <p className="pb-2 text-sm text-muted">Chapitres {firstChapter} à {lastChapter}</p>}
        </div>

        {fallback && <p className="mt-3 text-sm text-muted">La version par défaut ne répond pas. Une autre version disponible est affichée.</p>}
        {meta && chapters.length ? (
          <div className="pt-8"><MangaChapters key={queryString.toString()} slug={slug} variant={selection.variant.key} lang={selection.lang.code} chapters={chapters} counts={meta.counts} oeuvre={meta.oeuvre} chapterPaths={meta.chapterPaths} /></div>
        ) : (
          <div className="mt-8 flex flex-col items-center rounded-2xl border border-line bg-bg-soft px-5 py-12 text-center">
            <AlertTriangleIcon className="size-8 text-brand-2" />
            <h2 className="mt-4 font-display text-xl font-bold text-ink">Chapitres momentanément indisponibles</h2>
            <p className="mt-2 max-w-md text-sm text-muted">La source n’a pas fourni la liste des chapitres. Réessayez dans quelques instants ou choisissez une autre version si elle est disponible.</p>
            <a href={`/mangas/${slug}?${retryQuery}`} className="mt-5 inline-flex h-11 items-center rounded-xl bg-brand px-5 text-sm font-semibold text-white">Réessayer</a>
          </div>
        )}
      </section>
    </div>
  );
}
