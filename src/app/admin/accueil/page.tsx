import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/page-header";
import { HomeEditor } from "@/components/admin/home-editor";
import { catalogueBrowserData } from "@/lib/animes";
import { readHomeLayout } from "@/lib/home-layout";

export const metadata: Metadata = { title: "CornFlix · Administration · Accueil" };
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
  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Contenus"
        title="Page d’accueil"
        description="Composez la bannière à la une, créez des sélections et choisissez l’ordre des rubriques visibles par les visiteurs."
      />
      <HomeEditor initial={layout} titles={titles} />
    </div>
  );
}
