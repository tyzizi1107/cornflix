"use client";

import { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { ResumeCard } from "@/components/resume-card";
import { SectionRow } from "@/components/section-row";
import { getClientCached } from "@/lib/client-cache";
import { useMangaProgress } from "@/lib/manga-library";
import { readResumeMetadata, writeResumeMetadata } from "@/lib/resume-metadata-cache";

type MangaDisplay = { titre: string; firstChapterImage: string | null; affiche?: string | null; info?: { banniere?: string | null } | null };

function variantLabel(value: string): string {
  if (value === "scan") return "Scan";
  if (value === "webcomic") return "Webcomic";
  return value.replace(/[-_]+/g, " ");
}

export function MangaContinueReading({
  title = "Reprendre la lecture",
}: {
  title?: string;
}) {
  const { progress, clear } = useMangaProgress();
  const { user, loading: authLoading } = useAuth();

  // Comme pour les épisodes, la reprise est réservée aux comptes connectés.
  const entries = !authLoading && user
    ? Object.entries(progress)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    : [];
  const chaptersKey = entries.map(([slug, entry]) => `${slug}/${entry.variant}/${entry.lang}/${entry.chapter}`).join(",");

  const account = user?.id ?? "";
  const cached = useMemo(() => readResumeMetadata<MangaDisplay>(account, "manga"), [account]);
  const [display, setDisplay] = useState<{ account: string; items: Record<string, MangaDisplay> }>({ account: "", items: {} });
  const mangas = display.account === account ? display.items : cached;

  useEffect(() => {
    if (!account || !chaptersKey) return;
    let active = true;
    void getClientCached(`continue-manga-cover-v5:${account}:${chaptersKey}`, 60_000, async () => {
      const items: Record<string, MangaDisplay> = {};
      for (let index = 0; index < entries.length; index += 20) {
        const batch = entries.slice(index, index + 20)
          .map(([slug, entry]) => `${slug}/${entry.variant}/${entry.lang}/${entry.chapter}`)
          .join(",");
        const response = await fetch(`/api/mangas/progress-details?chapters=${encodeURIComponent(batch)}&cover=first-v5`);
        if (!response.ok) throw new Error("Métadonnées indisponibles");
        const data = await response.json() as { items?: Array<{ slug: string } & MangaDisplay> };
        for (const item of data.items ?? []) {
          items[item.slug] = { titre: item.titre, firstChapterImage: item.firstChapterImage, affiche: item.affiche, info: item.info };
        }
      }
      return items;
    }).then(items => {
      if (!active) return;
      setDisplay({ account, items });
      writeResumeMetadata(account, "manga", items);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [account, chaptersKey]);

  // La progression contient déjà le chapitre et la page : elle suffit pour
  // afficher immédiatement une carte cliquable. Les visuels suivent ensuite.
  const visible = entries.map(([slug, entry]) => ({ slug, entry, manga: mangas[slug] ?? {
    titre: slug.replace(/[-_]+/g, " ").replace(/\b\w/g, letter => letter.toUpperCase()),
    firstChapterImage: null, affiche: null,
  } }));
  if (!visible.length) return null;

  return (
    <SectionRow
      title={title}
      showArrows={visible.length > 5}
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
            subtitle={`Chapitre ${entry.chapter} · ${variantLabel(entry.variant)}`}
            image={manga.firstChapterImage || manga.affiche || null}
            fallbackImage={manga.affiche ?? null}
            landscapeImage={manga.info?.banniere}
            portrait
            overlayText={pageText}
            progress={progressPercent}
            menuActions={[
              { label: "Voir la fiche", href: `/mangas/${slug}` },
              { label: "Retirer de la reprise", onClick: () => clear(slug), danger: true },
            ]}
          />
        );
      })}
    </SectionRow>
  );
}
