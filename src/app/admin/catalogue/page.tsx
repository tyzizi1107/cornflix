import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/page-header";
import { AnimeManager } from "@/components/admin/anime-manager";

export const metadata: Metadata = { title: "CornFlix · Administration · Catalogue" };
export const dynamic = "force-dynamic";

export default function AdminCataloguePage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Contenus"
        title="Catalogue"
        description="Ajoutez un film, une série ou un anime depuis TMDB et gérez les fiches déjà enregistrées sur CornFlix."
      />
      <AnimeManager />
    </div>
  );
}
