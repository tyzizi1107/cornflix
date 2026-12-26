"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { ResumeCard } from "@/components/resume-card";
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
      showArrows={visible.length > 3}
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
          ? `Page ${entry.page}${entry.pageCount ? ` / ${entry.pageCount}` : ""}`
          : undefined;
        return (
          <ResumeCard
            key={slug}
            href={href}
            title={manga.titre}
            subtitle={`Chapitre ${entry.chapter} · ${variantLabel(entry.variant)} · ${entry.lang.toUpperCase()}`}
            image={manga.banniere || manga.affiche}
            overlayText={pageText}
            progress={progressPercent}
            onRemove={() => clear(slug)}
          />
        );
      })}
    </SectionRow>
  );
}
