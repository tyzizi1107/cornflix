"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { mangaPageProxyUrl, mangaPageSourceUrl } from "@/lib/manga-pages";
import { saveMangaProgress } from "@/lib/manga-library";
import { cn } from "@/lib/utils";

export type ReaderChapter = { number: number; pages: number };

type Props = {
  slug: string;
  workTitle: string;
  variant: string;
  variantLabel: string;
  lang: string;
  langLabel: string;
  chapter: number;
  pageCount: number;
  oeuvre: string;
  chapters: ReaderChapter[];
  initialPage?: number | null;
};

function MangaPageImage({
  sourceSrc,
  proxySrc,
  alt,
  page,
  eager,
  total,
}: {
  sourceSrc: string;
  proxySrc: string;
  alt: string;
  page: number;
  eager: boolean;
  total: number;
}) {
  // 0 = source directe (rapide), puis relais serveur si bloquée/échouée.
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const url = attempt === 0
    ? sourceSrc
    : attempt === 1
      ? proxySrc
      : `${proxySrc}&retry=${attempt}`;

  // Une erreur réseau passagère ne doit pas laisser la page blanche : on
  // bascule sur le relais, puis on retente une fois automatiquement.
  useEffect(() => {
    if (status !== "error" || attempt >= 2) return;
    const timer = window.setTimeout(() => {
      setAttempt((value) => value + 1);
      setStatus("loading");
    }, 650);
    return () => window.clearTimeout(timer);
  }, [status, attempt]);

  const retry = () => {
    setAttempt((value) => Math.max(2, value + 1));
    setStatus("loading");
  };

  return (
    <div
      id={`page-${page}`}
      data-manga-page={page}
      className={cn(
        "relative flex w-full scroll-mt-28 items-center justify-center bg-[#08070a]",
        status !== "loaded" && "min-h-[55vh]",
      )}
    >
      {status === "error" ? (
        <div className="flex flex-col items-center gap-3 px-6 py-16 text-center" role="alert">
          <p className="text-sm font-semibold text-ink">Impossible de charger la page {page}.</p>
          <p className="max-w-sm text-xs text-muted">
            La connexion à la source a échoué. Vous pouvez réessayer sans quitter le chapitre.
          </p>
          <button
            type="button"
            onClick={retry}
            className="mt-1 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-110"
          >
            Réessayer
          </button>
        </div>
      ) : (
        <>
          {status !== "loaded" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-panel/60 text-xs font-medium text-muted">
              <span className="size-5 animate-spin rounded-full border-2 border-brand border-t-transparent" aria-hidden="true" />
              Chargement de la page {page} / {total}…
            </div>
          )}
          <img
            key={attempt}
            src={url}
            alt={alt}
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : "auto"}
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            ref={(image) => {
              if (!image || status !== "loading" || !image.complete) return;
              if (image.naturalWidth > 0) setStatus("loaded");
              else setStatus("error");
            }}
            onLoad={() => setStatus("loaded")}
            onError={() => setStatus("error")}
            className={cn(
              "block h-auto w-full max-w-full select-none transition-opacity duration-200",
              status === "loaded" ? "opacity-100" : "opacity-0",
            )}
          />
        </>
      )}
    </div>
  );
}

export function MangaReader({
  slug,
  workTitle,
  variant,
  variantLabel,
  lang,
  langLabel,
  chapter,
  pageCount,
  oeuvre,
  chapters,
  initialPage = null,
}: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const lastPageRef = useRef(1);
  const index = chapters.findIndex((item) => item.number === chapter);
  const previous = index > 0 ? chapters[index - 1]! : null;
  const next = index >= 0 && index < chapters.length - 1 ? chapters[index + 1]! : null;
  const query = `variant=${encodeURIComponent(variant)}&lang=${encodeURIComponent(lang)}`;
  const hrefFor = (number: number) => `/mangas/${slug}/${number}?${query}`;
  const detailHref = `/mangas/${slug}?${query}`;

  const pages = Array.from({ length: pageCount }, (_, position) => position + 1);
  const focusPage = initialPage ?? 1;

  // Reprise à la page demandée (lien « Reprendre » de l'accueil) : on recale
  // la position le temps que les pages situées au-dessus se chargent, sauf si
  // l'utilisateur reprend la main.
  useEffect(() => {
    if (!initialPage) return;
    let cancelled = false;
    const timers: number[] = [];
    const stop = () => {
      cancelled = true;
      for (const timer of timers) window.clearTimeout(timer);
    };
    const scroll = () => {
      if (cancelled) return;
      document.getElementById(`page-${initialPage}`)?.scrollIntoView({ block: "start" });
    };
    const frame = window.requestAnimationFrame(() => {
      scroll();
      for (const delay of [140, 420, 900]) timers.push(window.setTimeout(scroll, delay));
    });
    const events = ["pointerdown", "wheel", "touchstart", "keydown"] as const;
    for (const event of events) window.addEventListener(event, stop, { once: true, passive: true });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      for (const timer of timers) window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, stop);
    };
  }, [slug, chapter, initialPage]);

  // Enregistre le chapitre et la page lus, comme la progression vidéo.
  useEffect(() => {
    if (!user) return;
    const startPage = initialPage && initialPage >= 1 && initialPage <= pageCount ? initialPage : 1;
    lastPageRef.current = startPage;
    saveMangaProgress({
      slug,
      chapter,
      page: startPage,
      pageCount,
      variant,
      lang,
    });

    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const marker = window.innerHeight * 0.45;
        let activePage = 1;
        for (const node of document.querySelectorAll<HTMLElement>("[data-manga-page]")) {
          const rect = node.getBoundingClientRect();
          if (rect.top <= marker) activePage = Number(node.dataset.mangaPage) || activePage;
          else break;
        }
        if (activePage === lastPageRef.current) return;
        lastPageRef.current = activePage;
        saveMangaProgress({
          slug,
          chapter,
          page: activePage,
          pageCount,
          variant,
          lang,
        });
      });
    };
    const timer = window.setTimeout(() => {
      window.addEventListener("scroll", onScroll, { passive: true });
      onScroll();
    }, 120);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [user?.id, slug, chapter, variant, lang, pageCount, initialPage]);

  return (
    <div className="min-h-screen bg-[#08070a] pb-20 pt-16">
      <div className="sticky top-16 z-30 border-y border-line bg-bg/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:gap-3 sm:px-6">
          <Link
            href={detailHref}
            prefetch={false}
            className="flex h-9 shrink-0 items-center rounded-full border border-line px-3 text-xs font-semibold text-muted transition hover:border-brand/60 hover:text-ink"
          >
            ← Fiche
          </Link>

          <div className="order-3 min-w-0 flex-1 basis-full text-center sm:order-none sm:basis-auto">
            <p className="truncate text-sm font-bold text-ink">{workTitle}</p>
            <p className="truncate text-[11px] text-muted">
              {variantLabel} · {langLabel} · Chapitre {chapter} · {pageCount} page{pageCount > 1 ? "s" : ""}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <select
              aria-label="Choisir un chapitre"
              value={chapter}
              onChange={(event) => router.push(hrefFor(Number(event.target.value)))}
              className="h-9 max-w-[130px] rounded-lg border border-line bg-panel px-2 text-xs font-semibold text-ink outline-none focus:border-brand sm:max-w-[170px]"
            >
              {chapters.map((item) => (
                <option key={item.number} value={item.number}>
                  Chapitre {item.number}
                </option>
              ))}
            </select>
            {previous ? (
              <Link
                href={hrefFor(previous.number)}
                aria-label={`Chapitre précédent : ${previous.number}`}
                className="flex h-9 items-center rounded-lg border border-line bg-panel px-2.5 text-xs font-semibold text-ink transition hover:border-brand/60"
              >
                ← Préc.
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="flex h-9 items-center rounded-lg border border-line/60 px-2.5 text-xs font-semibold text-muted/50"
              >
                ← Préc.
              </span>
            )}
            {next ? (
              <Link
                href={hrefFor(next.number)}
                aria-label={`Chapitre suivant : ${next.number}`}
                className="flex h-9 items-center rounded-lg bg-brand px-2.5 text-xs font-semibold text-white transition hover:brightness-110"
              >
                Suiv. →
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="flex h-9 items-center rounded-lg border border-line/60 px-2.5 text-xs font-semibold text-muted/50"
              >
                Suiv. →
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[1000px] flex-col items-center bg-[#08070a] sm:px-4">
        {pages.map((page) => (
          <MangaPageImage
            key={`${chapter}-${page}`}
            sourceSrc={mangaPageSourceUrl(oeuvre, chapter, page)}
            proxySrc={mangaPageProxyUrl(oeuvre, chapter, page)}
            alt={`${workTitle} — chapitre ${chapter}, page ${page}`}
            page={page}
            eager={page >= Math.max(1, focusPage - 1) && page <= Math.min(pageCount, focusPage + 2)}
            total={pageCount}
          />
        ))}
      </div>

      <div className="mx-auto max-w-[900px] px-4 pt-10">
        <div className="rounded-3xl border border-line bg-bg-soft p-6 text-center sm:p-8">
          <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-brand-2">
            Fin du chapitre {chapter}
          </p>
          <p className="mt-2 text-sm text-muted">
            {next ? `La suite est au chapitre ${next.number}.` : "C'est le dernier chapitre disponible pour ce scan."}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {previous && (
              <Link
                href={hrefFor(previous.number)}
                className="inline-flex h-11 items-center rounded-full border border-line px-5 text-sm font-semibold text-ink transition hover:border-brand/60"
              >
                ← Chapitre {previous.number}
              </Link>
            )}
            {next && (
              <Link
                href={hrefFor(next.number)}
                className="inline-flex h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white transition hover:brightness-110"
              >
                Chapitre {next.number} →
              </Link>
            )}
            <Link
              href={detailHref}
              prefetch={false}
              className="inline-flex h-11 items-center rounded-full border border-line px-5 text-sm font-semibold text-muted transition hover:border-brand/60 hover:text-ink"
            >
              Tous les chapitres
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
