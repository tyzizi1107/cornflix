import { SectionRow } from "@/components/section-row";
import { getMangaRecommendations } from "@/lib/manga-recommendations";

import { MangaRecommendationCard } from "./manga-recommendation-card";

export async function MangaRecommendations({
  title = "Recommandations mangas",
  limit = 12,
}: {
  title?: string;
  limit?: number;
}) {
  const items = await getMangaRecommendations(limit).catch(() => []);
  if (!items.length) return null;
  return (
    <SectionRow
      title={title}
      subtitle="Des scans et webtoons à découvrir."
      href="/mangas"
      showArrows={items.length > 5}
    >
      {items.map((item) => (
        <MangaRecommendationCard key={item.slug} item={item} />
      ))}
    </SectionRow>
  );
}

