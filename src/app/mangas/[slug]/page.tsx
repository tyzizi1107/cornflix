import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MangaChapters } from "@/components/mangas/manga-chapters";
import { PosterImage } from "@/components/poster-image";
import { getMangaEntry, getMangaScanMeta, resolveMangaInfo, selectMangaVariant } from "@/lib/mangas";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ variant?: string; lang?: string }>;
};

function normalizeSlug(value: string): string {
  try {
    return decodeURIComponent(value).trim().toLowerCase();
  } catch {
    return value.trim().toLowerCase();
  }
}

function catalogueHref(info: { catalogueId: string; catalogueType: string }): string {
  return info.catalogueType === "film" ? `/movie/${info.catalogueId}` : `/serie/${info.catalogueId}`;
}

export async function generateMetadata({ params }: Pick<PageProps, "params">): Promise<Metadata> {
  const slug = normalizeSlug((await params).slug);
  const entry = /^[a-z0-9._-]+$/.test(slug) ? await getMangaEntry(slug).catch(() => null) : null;
  if (!entry) return { title: "Mangas · CornFlix" };
  const selection = selectMangaVariant(entry);
  const meta = selection
    ? await getMangaScanMeta(slug, selection.variant.key, selection.lang.code).catch(() => null)
    : null;
  const info = await resolveMangaInfo(entry, meta).catch(() => null);
  const titre = info?.titre ?? entry.titre;
  const description = info?.synopsis?.trim() || `Lire les scans de ${titre} en ligne sur CornFlix.`;
  return {
    title: `${titre} · Mangas · CornFlix`,
    description: description.slice(0, 180),
    openGraph: {
      title: titre,
      description: description.slice(0, 180),
      images: info?.affiche ? [{ url: info.affiche }] : undefined,
    },
  };
}

export default async function MangaDetailPage({ params, searchParams }: PageProps) {
  const slug = normalizeSlug((await params).slug);
  if (!/^[a-z0-9._-]+$/.test(slug)) notFound();
  const query = await searchParams;
  const entry = await getMangaEntry(slug);
  if (!entry) notFound();

  const selection = selectMangaVariant(entry, query.variant, query.lang);
  if (!selection) notFound();
  const meta = await getMangaScanMeta(slug, selection.variant.key, selection.lang.code);
  // Titre, synopsis, affiche, genres… viennent du catalogue CornFlix ou de
  // TMDB (synchronisés dans `mangas`) ; Anime-Sama ne sert que de repli.
  const info = await resolveMangaInfo(entry, meta).catch(() => null);
  const variantLabel = meta?.variantLabel ?? selection.variant.label;
  const queryString = `variant=${encodeURIComponent(selection.variant.key)}&lang=${encodeURIComponent(selection.lang.code)}`;
  const titre = info?.titre ?? entry.titre;
  const poster = info?.affiche ?? entry.affiche ?? meta?.affiche ?? null;
  const backdrop = info?.banniere ?? poster;
  const synopsis = info?.synopsis ?? (info?.source === "anime-sama" ? meta?.synopsis ?? null : null);
  const chapters = meta?.chapters ?? [];
  const firstChapter = chapters[0];
  const lastChapter = chapters[chapters.length - 1];

  return (
    <div className="relative isolate pb-20">
      <section className="relative overflow-hidden border-b border-line">
        <div className="absolute inset-0 -z-10">
          {backdrop && (
            <img
              src={backdrop}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="h-full w-full scale-110 object-cover opacity-25 blur-2xl"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-bg/70 via-bg/85 to-bg" />
        </div>

        <div className="mx-auto max-w-[1200px] px-4 pb-10 pt-24 sm:px-6 lg:px-10 lg:pt-28">
          <Link
            href="/mangas"
            prefetch={false}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-ink"
          >
            ← Tous les mangas
          </Link>

          <div className="mt-6 flex flex-col gap-8 sm:flex-row sm:items-start">
            <div className="w-[150px] shrink-0 sm:w-[210px] lg:w-[230px]">
              <div className="aspect-[2/3] overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl shadow-black/50">
                <PosterImage src={poster} alt={titre} />
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-brand-2">
                Manga · {variantLabel}
              </p>
              <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl lg:text-5xl">
                {titre}
              </h1>
              {meta?.oeuvre?.trim() && meta.oeuvre.trim() !== titre && (
                <p className="mt-1.5 text-sm font-medium text-muted">{meta.oeuvre.trim()}</p>
              )}

              {(info?.year || (info?.genres?.length ?? 0) > 0 || (info?.score ?? 0) > 0) && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {info?.year && (
                    <span className="rounded-full border border-line bg-panel px-3 py-1 text-xs font-semibold text-ink">
                      {info.year}
                    </span>
                  )}
                  {info && info.score > 0 && (
                    <span className="rounded-full border border-line bg-panel px-3 py-1 text-xs font-semibold text-brand-2">
                      ★ {info.score.toFixed(1)}
                    </span>
                  )}
                  {info?.genres.slice(0, 4).map((genre) => (
                    <span
                      key={genre}
                      className="rounded-full border border-line bg-panel px-3 py-1 text-xs font-semibold text-muted"
                    >
                      {genre}
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-5 flex flex-wrap gap-4 text-xs font-semibold text-muted">
                <span>{meta ? `${chapters.length} chapitre${chapters.length > 1 ? "s" : ""}` : "Chapitres en chargement"}</span>
                {meta && firstChapter !== undefined && lastChapter !== undefined && (
                  <span>
                    Du chapitre {firstChapter} au {lastChapter}
                  </span>
                )}
              </div>

              {entry.variants.length > 0 && (
                <div className="mt-5">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-muted">Versions</p>
                  <div className="flex flex-wrap gap-2">
                    {entry.variants.map((variant) => {
                      const active = variant.key === selection.variant.key;
                      const label = active ? variantLabel : variant.label;
                      const lang = variant.langs.some((item) => item.code === selection.lang.code)
                        ? selection.lang.code
                        : variant.langs[0]?.code;
                      if (!lang) return null;
                      return (
                        <Link
                          key={variant.key}
                          href={`/mangas/${slug}?variant=${encodeURIComponent(variant.key)}&lang=${encodeURIComponent(lang)}`}
                          prefetch={false}
                          aria-current={active ? "page" : undefined}
                          className={
                            active
                              ? "rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white"
                              : "rounded-full border border-line bg-panel px-4 py-2 text-xs font-semibold text-muted transition hover:border-brand/60 hover:text-ink"
                          }
                        >
                          {label}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}

              {selection.variant.langs.length > 1 && (
                <div className="mt-3">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-muted">Langues</p>
                  <div className="flex flex-wrap gap-2">
                    {selection.variant.langs.map((item) => {
                      const active = item.code === selection.lang.code;
                      return (
                        <Link
                          key={item.code}
                          href={`/mangas/${slug}?variant=${encodeURIComponent(selection.variant.key)}&lang=${encodeURIComponent(item.code)}`}
                          prefetch={false}
                          aria-current={active ? "page" : undefined}
                          className={
                            active
                              ? "rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white"
                              : "rounded-full border border-line bg-panel px-4 py-2 text-xs font-semibold text-muted transition hover:border-brand/60 hover:text-ink"
                          }
                        >
                          {item.label}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}

              {synopsis && (
                <p className="mt-5 max-w-2xl text-sm leading-relaxed text-muted">{synopsis}</p>
              )}

              {info?.catalogueId && (
                <div className="mt-4">
                  <Link
                    href={catalogueHref({ catalogueId: info.catalogueId, catalogueType: info.catalogueType ?? "serie" })}
                    prefetch={false}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-2 transition hover:text-ink"
                  >
                    Voir la fiche de l’animé →
                  </Link>
                </div>
              )}

              {firstChapter !== undefined && lastChapter !== undefined ? (
                <div className="mt-6 flex flex-wrap gap-3">
                  <Link
                    href={`/mangas/${slug}/${firstChapter}?${queryString}`}
                    prefetch={false}
                    className="inline-flex h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white transition hover:brightness-110"
                  >
                    Lire le chapitre {firstChapter}
                  </Link>
                  {lastChapter !== firstChapter && (
                    <Link
                      href={`/mangas/${slug}/${lastChapter}?${queryString}`}
                      prefetch={false}
                      className="inline-flex h-11 items-center rounded-full border border-line px-5 text-sm font-semibold text-ink transition hover:border-brand/60"
                    >
                      Dernier chapitre ({lastChapter})
                    </Link>
                  )}
                </div>
              ) : (
                <div className="mt-6 rounded-2xl border border-line bg-panel/70 px-5 py-4 text-sm text-muted">
                  {meta
                    ? "Aucun chapitre n'est disponible pour cette version pour le moment."
                    : "Impossible de charger les chapitres pour le moment."}{" "}
                  <Link href={`/mangas/${slug}?${queryString}`} className="font-semibold text-brand-2 hover:underline">
                    Réessayer
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {chapters.length > 0 && meta && (
        <section className="mx-auto max-w-[1200px] px-4 pt-10 sm:px-6 lg:px-10">
          <MangaChapters
            slug={slug}
            variant={selection.variant.key}
            lang={selection.lang.code}
            chapters={chapters}
            counts={meta.counts}
          />
        </section>
      )}
    </div>
  );
}
