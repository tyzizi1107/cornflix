"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { FigPlayIcon } from "@/components/figma-icons";
import { PosterImage } from "@/components/poster-image";
import { SectionRow } from "@/components/section-row";
import { getClientCached, peekClientCache } from "@/lib/client-cache";
import { useMangaProgress } from "@/lib/manga-library";
import { MangaPlaceholders } from "../page-placeholders";

type MangaDisplay = { titre: string; affiche: string | null; banniere: string | null };

function variantLabel(value: string): string {
  if (value === "scan") return "Scan";
  if (value === "webcomic") return "Webcomic";
  return value.replace(/[-_]+/g, " ");
}

export function MangaContinueReading({
  limit = 8,
  title = "Reprendre la lecture",
}: {
  limit?: number;
  title?: string;
}) {
  const { progress, clear } = useMangaProgress();
  const { user, loading: authLoading } = useAuth();

  // Comme pour les épisodes, la reprise est réservée aux comptes connectés.
  const entries = !authLoading && user
    ? Object.entries(progress)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, limit)
    : [];
  const slugsKey = entries.map(([slug]) => slug).join(",");

  const cacheKey = `continue-manga:${user?.id ?? "guest"}:${slugsKey}`;
  const cached = peekClientCache<{ mangas: Record<string, MangaDisplay> | null }>(cacheKey);
  const [resolved, setResolved] = useState("");
  const [mangas, setMangas] = useState<Record<string, MangaDisplay>>(cached?.mangas ?? {});

  useEffect(() => {
    if (!slugsKey) return;
    let active = true;

    const load = () => getClientCached(cacheKey, 60_000, async () => {
      const response = await fetch(
        `/api/mangas/progress-details?slugs=${encodeURIComponent(slugsKey)}`,
        { cache: "no-store" },
      );
      const data = response.ok
        ? await response.json() as { items?: Array<{ slug: string } & MangaDisplay> }
        : null;
      return {
        mangas: data?.items
          ? Object.fromEntries(data.items.map((item) => [
              item.slug,
              { titre: item.titre, affiche: item.affiche, banniere: item.banniere },
            ]))
          : null,
      };
    });

    void load()
      .then(({ mangas: loaded }) => {
        if (!active) return;
        if (loaded) setMangas(loaded);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setResolved(slugsKey);
      });

    return () => {
      active = false;
    };
  }, [slugsKey, cacheKey, user?.id]);

  const visible = entries.flatMap(([slug, entry]) => {
    const manga = mangas[slug];
    return manga ? [{ slug, entry, manga }] : [];
  });

  if (!visible.length && entries.length && resolved !== slugsKey) {
    return <MangaPlaceholders title={title} count={entries.length} />;
  }
  if (!visible.length) return null;

  return (
    <SectionRow
      title={title}
      subtitle="La suite de vos scans et webtoons préférés."
    >
      {visible.map(({ slug, entry, manga }) => {
        const page = entry.page && entry.page > 1 ? entry.page : null;
        const params = new URLSearchParams({ variant: entry.variant, lang: entry.lang });
        if (page) params.set("page", String(page));
        const href = `/mangas/${slug}/${entry.chapter}?${params.toString()}${page ? `#page-${page}` : ""}`;
        const progressPercent = entry.page && entry.pageCount && entry.pageCount > 1
          ? Math.min(100, Math.max(2, (entry.page / entry.pageCount) * 100))
          : null;
        const pageText = entry.page
          ? `Chapitre ${entry.chapter} · Page ${entry.page}${entry.pageCount ? ` / ${entry.pageCount}` : ""}`
          : `Chapitre ${entry.chapter}`;
        return (
          <div key={slug} className="group group/cw relative w-[300px] shrink-0 snap-start lg:w-[calc((100%-40px)/3)]">
            <Link href={href} className="block">
              <div className="relative aspect-[424/167] overflow-hidden rounded-lg bg-panel">
                <PosterImage
                  src={manga.banniere || manga.affiche}
                  alt=""
                  className="h-full w-full object-cover transition duration-500 group-hover/cw:scale-[1.03]"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-bg/0 via-bg/5 to-bg/95" />
                <div className="flex items-center justify-center left-4 mt-3 pr-8 pt-3">
                  <h3 className="truncate text-base font-semibold text-white">{manga.titre}</h3>
                  <p className="mt-1 truncate text-xs text-muted">
                    {variantLabel(entry.variant)} · {entry.lang.toUpperCase()}
                  </p>
                </div>
                {progressPercent !== null && (
                  <div className="absolute inset-x-4 bottom-[5px] h-[3px] rounded-sm bg-[#59564d]">
                    <div className="h-full rounded-sm bg-brand" style={{ width: `${progressPercent}%` }} />
                  </div>
                )}
              </div>
              <div className="absolute bottom-[25px] left-4 flex items-center gap-3.5">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-brand text-white group-hover/cw:bg-white group-hover/cw:text-brand">
                  <FigPlayIcon className="h-5 w-5" />
                </span>
                <span className="text-xs font-medium text-white">{pageText}</span>
              </div>
            </Link>
            <button
              type="button"
              onClick={() => clear(slug)}
              aria-label={`Retirer ${manga.titre} de la reprise`}
              className="absolute bottom-[26px] right-0 text-base font-bold leading-none text-muted transition hover:text-white"
            >
              •••
            </button>
          </div>
        );
      })}
    </SectionRow>
  );
}
