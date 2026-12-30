import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/page-header";
import { AnnouncementManager } from "@/components/admin/announcement-manager";
import { getAllAnnouncements } from "@/lib/announcements";

export const metadata: Metadata = { title: "CornFlix · Administration · Annonces" };

export const dynamic = "force-dynamic";

export default async function AdminAnnouncementsPage() {
  const announcements = await getAllAnnouncements();
  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Contenus"
        title="Annonces"
        description="Informez les membres d’une nouveauté ou d’une maintenance, avec planification, épinglage et niveau d’importance."
      />
      <AnnouncementManager initial={announcements} />
    </div>
  );
}
