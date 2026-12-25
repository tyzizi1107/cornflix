import { readHomeLayout } from "@/lib/home-layout";
import { catalogueBrowserData } from "@/lib/animes";
import { HomeEditor } from "@/components/admin/home-editor";

export const dynamic = "force-dynamic";

export default async function Page() {
  const [layout, catalogue] = await Promise.all([readHomeLayout(), catalogueBrowserData()]);
  const selected = new Set([
    ...layout.hero,
    ...layout.shelves.flatMap((row) => row.ids),
    ...layout.sections.flatMap((section) => section.ids ?? []),
  ]);
  const titles = catalogue.items
    .filter((item) => selected.has(item.id))
    .map((item) => ({
      id: item.id,
      title: item.titre,
      poster: item.affiche,
    }));
  return <HomeEditor initial={layout} titles={titles} />;
}
