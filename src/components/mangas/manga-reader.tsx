"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import { getReadingSpread, getMangaKeyboardAction, type MangaReadingMode } from "@/lib/manga-reader-layout";
import { mangaVariantDisplayLabel } from "@/lib/mangas-types";
import type { MangaVariant } from "@/lib/mangas-types";
import styles from "./manga-reader.module.css";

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
  chapterPath?: string;
  pageCount: number;
  oeuvre: string;
  chapters: ReaderChapter[];
  initialPage?: number | null;
  initialMode?: MangaReadingMode;
  variants: MangaVariant[];
};

function MangaPageImage({
  sourceSrc,
  proxySrc,
  alt,
  page,
  eager,
  total,
  continuous,
}: {
  sourceSrc: string;
  proxySrc: string;
  alt: string;
  page: number;
  eager: boolean;
  total: number;
  continuous: boolean;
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
        styles.page,
        continuous ? styles.continuousPage : styles.pagedPage,
        status !== "loaded" && styles.pendingPage,
      )}
    >
      {status === "error" ? (
        <div className="flex flex-col items-center gap-3 px-6 py-16 text-center" role="alert">
          <p className="text-sm font-semibold text-white">Impossible de charger la page {page}.</p>
          <p className="max-w-sm text-xs text-white/60">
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
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#181719] text-xs font-medium text-white/60">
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
              styles.image,
              status === "loaded" ? "opacity-100" : "opacity-0",
            )}
          />
        </>
      )}
    </div>
  );
}

const MODES = [
  { value: "book", label: "Livre" },
  { value: "slide", label: "Slide" },
  { value: "scroll", label: "Défilement" },
] as const;

function ModeIcon({ mode }: { mode: MangaReadingMode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {mode === "book" ? (
        <path d="M12 5.5C9 3.8 5.8 3.7 2.5 5v14c3.3-1.3 6.5-1.2 9.5.5 3-1.7 6.2-1.8 9.5-.5V5c-3.3-1.3-6.5-1.2-9.5.5zm0 0v14" />
      ) : mode === "slide" ? (
        <><rect x="7" y="3" width="10" height="18" rx="1.5" /><path d="m4 10-2 2 2 2m16-4 2 2-2 2" /></>
      ) : (
        <><rect x="6" y="3" width="12" height="7" rx="1" /><rect x="6" y="14" width="12" height="7" rx="1" /></>
      )}
    </svg>
  );
}

export function MangaReader({
  slug, workTitle, variant, variantLabel, lang, langLabel, chapter, chapterPath, pageCount,
  oeuvre, chapters, initialPage = null, initialMode = "book", variants,
}: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const [mode, setMode] = useState<MangaReadingMode>(initialMode);
  const [page, setPage] = useState(Math.min(pageCount, Math.max(1, initialPage ?? 1)));
  const [wide, setWide] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef(page);
  const restorePage = useRef(page);
  const restoring = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const index = chapters.findIndex((item) => item.number === chapter);
  const previous = index > 0 ? chapters[index - 1] : null;
  const next = index >= 0 && index < chapters.length - 1 ? chapters[index + 1] : null;
  const continuous = mode === "scroll";
  const double = mode === "book" && wide;
  const spread = getReadingSpread(page, pageCount, double);
  const first = spread[0];
  const last = spread[spread.length - 1];
  const atStart = first === 1;
  const atEnd = last === pageCount;
  const query = new URLSearchParams({ variant, lang, ...(mode !== "book" ? { mode } : {}) });
  const hrefFor = (number: number) => `/mangas/${slug}/${number}?${query}`;
  const detailHref = `/mangas/${slug}?${new URLSearchParams({ variant, lang })}`;
  const currentLabel = mangaVariantDisplayLabel({ key: variant, label: variantLabel }, variants);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 760px)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  function updatePage(value: number) {
    const target = Math.min(pageCount, Math.max(1, value));
    pageRef.current = target;
    setPage(target);
  }

  function goToPage(value: number) {
    restoring.current = false;
    updatePage(value);
    if (continuous) {
      // Le défilement programmatique ne doit pas enregistrer les pages intermédiaires.
      stageRef.current?.querySelector(`#page-${pageRef.current}`)?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }

  function changeMode(value: MangaReadingMode) {
    if (value === mode) return;
    restorePage.current = pageRef.current;
    restoring.current = value === "scroll";
    setMode(value);
    const url = new URL(window.location.href);
    if (value === "book") url.searchParams.delete("mode");
    else url.searchParams.set("mode", value);
    window.history.replaceState(null, "", url);
  }

  function turn(direction: -1 | 1) {
    const target = direction === 1 ? last + 1 : first - 1;
    if (target >= 1 && target <= pageCount) goToPage(target);
  }

  // La reprise en mode défilement se recale pendant le chargement des images.
  useEffect(() => {
    if (!continuous) return;
    const stage = stageRef.current;
    if (!stage) return;
    restoring.current = true;
    const scroll = () => {
      if (!restoring.current) return;
      stage.querySelector(`#page-${restorePage.current}`)?.scrollIntoView({ block: "start", behavior: "instant" });
    };
    scroll();
    const timers = [150, 450, 900].map((delay) => window.setTimeout(scroll, delay));
    const done = window.setTimeout(() => { restoring.current = false; }, 950);
    const stop = () => { restoring.current = false; };
    for (const event of ["pointerdown", "wheel", "touchstart", "keydown"]) stage.addEventListener(event, stop, { passive: true });
    return () => {
      timers.forEach(window.clearTimeout);
      window.clearTimeout(done);
      for (const event of ["pointerdown", "wheel", "touchstart", "keydown"]) stage.removeEventListener(event, stop);
      restoring.current = false;
    };
  }, [continuous]);

  // La progression suit la page réellement affichée, indépendamment du mode.
  useEffect(() => {
    if (!user) return;
    saveMangaProgress({ slug, chapter, page: atEnd ? pageCount : page, pageCount, variant, lang });
  }, [user?.id, slug, chapter, page, pageCount, variant, lang, atEnd]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("input, select, textarea, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=slider]")) return;
      if (event.key === " " && target?.closest("button, a, [role=button]")) return;
      const action = getMangaKeyboardAction(event.key, event.shiftKey);
      if (!action) return;
      event.preventDefault();
      switch (action) {
        case "previous-page": turn(-1); break;
        case "next-page": turn(1); break;
        case "first-page": goToPage(1); break;
        case "last-page": goToPage(pageCount); break;
        case "previous-chapter":
          if (previous && !event.repeat) router.push(hrefFor(previous.number));
          break;
        case "next-chapter":
          if (next && !event.repeat) router.push(hrefFor(next.number));
          break;
        case "book":
        case "slide":
        case "scroll":
          if (!event.repeat) changeMode(action);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, page, pageCount, double, slug, chapter, variant, lang, previous?.number, next?.number, router]);

  function onScroll() {
    if (!continuous || restoring.current) return;
    const stage = stageRef.current;
    if (!stage) return;
    const marker = stage.getBoundingClientRect().top + stage.clientHeight * 0.45;
    let active = 1;
    for (const node of stage.querySelectorAll<HTMLElement>("[data-manga-page]")) {
      if (node.getBoundingClientRect().top > marker) break;
      active = Number(node.dataset.mangaPage);
    }
    if (stage.scrollHeight - stage.scrollTop - stage.clientHeight < 3) active = pageCount;
    if (active !== pageRef.current) updatePage(active);
  }

  function renderPage(number: number) {
    return (
      <MangaPageImage
        key={`${oeuvre}-${chapter}-${number}`}
        sourceSrc={mangaPageSourceUrl(oeuvre, chapterPath ?? chapter, number)}
        proxySrc={mangaPageProxyUrl(oeuvre, chapterPath ?? chapter, number)}
        alt={`${workTitle} — chapitre ${chapter}, page ${number}`}
        page={number}
        eager={!continuous || Math.abs(number - page) <= 2}
        total={pageCount}
        continuous={continuous}
      />
    );
  }

  const pageLabel = first === last ? `Page ${first}` : `Pages ${first}–${last}`;
  const progress = (last / pageCount) * 100;

  return (
    <div className={styles.reader}>
      <header className={styles.header}>
        <div className={styles.identity}>
          <Link href={detailHref} prefetch={false} aria-label="Retour à la fiche" title="Retour à la fiche" className={styles.iconButton}>
            <ArrowLeftIcon className="size-5" />
          </Link>
          <div className={styles.heading}>
            <h1 title={workTitle}>{workTitle}</h1>
            <p>{currentLabel} · {langLabel}</p>
          </div>
        </div>

        <div className={styles.modes} role="group" aria-label="Mode de lecture">
          {MODES.map((item) => (
            <button key={item.value} type="button" aria-pressed={mode === item.value} onClick={() => changeMode(item.value)} className={styles.modeButton}>
              <ModeIcon mode={item.value} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        <div className={styles.chapterControls}>
          <div className={styles.selectWrap}>
            <select aria-label="Choisir le chapitre" value={chapter} onChange={(event) => router.push(hrefFor(Number(event.target.value)))}>
              {chapters.map((item) => <option key={item.number} value={item.number}>Chapitre {item.number}</option>)}
            </select>
          </div>
          {variants.length > 1 && (
            <div className={styles.selectWrap}>
              <select aria-label="Choisir la version" value={variant} onChange={(event) => {
                const selected = variants.find((item) => item.key === event.target.value);
                if (!selected) return;
                const selectedLang = selected.langs.find((item) => item.code === lang) ?? selected.langs.find((item) => item.code === "vf") ?? selected.langs[0];
                if (!selectedLang) return;
                const params = new URLSearchParams(query);
                params.set("variant", selected.key);
                params.set("lang", selectedLang.code);
                router.push(`/mangas/${slug}/${chapter}?${params}`);
              }}>
                {variants.map((item) => <option key={item.key} value={item.key}>{mangaVariantDisplayLabel(item, variants)}</option>)}
              </select>
            </div>
          )}
        </div>
      </header>

      <div className={cn(styles.stage, continuous && styles.stageScroll)} ref={stageRef} onScroll={onScroll}
        onTouchStart={(event) => {
          touchStart.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
        }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          touchStart.current = null;
          if (!start || continuous || event.touches.length) return;
          const touch = event.changedTouches[0];
          if (!touch) return;
          const dx = touch.clientX - start.x;
          const dy = touch.clientY - start.y;
          if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) turn(dx < 0 ? 1 : -1);
        }}
        onTouchCancel={() => { touchStart.current = null; }}
      >
        {continuous ? (
          <div className={styles.scrollPages}>
            {Array.from({ length: pageCount }, (_, i) => renderPage(i + 1))}
          </div>
        ) : (
          <>
            <button type="button" className={cn(styles.sideTurn, styles.leftTurn)} onClick={() => turn(-1)}
              disabled={atStart} aria-label="Page précédente">
              <ChevronLeftIcon className="size-6" />
            </button>
            <div className={cn(styles.spread, spread.length === 2 && styles.doubleSpread)} aria-label={pageLabel} dir="ltr">
              {spread.map(renderPage)}
            </div>
            <button type="button" className={cn(styles.sideTurn, styles.rightTurn)} onClick={() => turn(1)}
              disabled={atEnd} aria-label="Page suivante">
              <ChevronRightIcon className="size-6" />
            </button>
          </>
        )}
      </div>

      <footer className={styles.footer}>
        <div className={styles.progressRow}>
          <div className={styles.progressText} aria-live="polite">
            <strong>{pageLabel}</strong><span> / {pageCount}</span>
          </div>
          <input type="range" min={1} max={pageCount} value={page} disabled={pageCount <= 1}
            onChange={(event) => goToPage(Number(event.target.value))} aria-label="Aller à la page"
            aria-valuetext={`Page ${page} sur ${pageCount}`} className={styles.progress}
            style={{ "--read-progress": `${pageCount > 1 ? ((page - 1) / (pageCount - 1)) * 100 : 100}%` } as React.CSSProperties} />
          <span className={styles.percent}>{Math.round(progress)} %</span>
        </div>
        <div className={styles.navigation}>
          <div className={styles.chapterLinkWrap}>
            {previous ? <Link className={styles.chapterLink} href={hrefFor(previous.number)} prefetch={false} title={`Chapitre ${previous.number}`}>
              <ChevronLeftIcon className="size-4" /><span>Chap. {previous.number}</span></Link> : <span className={styles.chapterLink} aria-disabled="true"><ChevronLeftIcon className="size-4" /><span>Chap. préc.</span></span>}
          </div>
          <div className={styles.pageNavigation}>
            <button type="button" className={styles.pageButton} onClick={() => turn(-1)} disabled={atStart}>
              <ChevronLeftIcon className="size-4" /> <span>Précédente</span>
            </button>
            {atEnd && next ? (
              <Link className={cn(styles.pageButton, styles.nextPage)} href={hrefFor(next.number)} prefetch={false}>
                <span>Chapitre suivant</span><ChevronRightIcon className="size-4" />
              </Link>
            ) : (
              <button type="button" className={cn(styles.pageButton, styles.nextPage)} onClick={() => turn(1)} disabled={atEnd}>
                <span>Suivante</span><ChevronRightIcon className="size-4" />
              </button>
            )}
          </div>
          <div className={cn(styles.chapterLinkWrap, styles.nextChapterWrap)}>
            {next ? <Link className={styles.chapterLink} href={hrefFor(next.number)} prefetch={false} title={`Chapitre ${next.number}`}><span>Chap. {next.number}</span><ChevronRightIcon className="size-4" /></Link> :
              <Link className={styles.chapterLink} href={detailHref} prefetch={false}><span>Tous les chap.</span><ChevronRightIcon className="size-4" /></Link>}
          </div>
        </div>
      </footer>
    </div>
  );
}
