import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/page-header";
import { AvatarManager } from "@/components/admin/avatar-manager";

export const metadata: Metadata = { title: "CornFlix · Administration · Avatars" };
export const dynamic = "force-dynamic";

export default function AdminAvatarsPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Communauté"
        title="Avatars"
        description="Gérez la liste des icônes proposées aux utilisateurs : renommez-les, supprimez-les ou ajoutez de nouvelles images."
      />
      <AvatarManager />
    </div>
  );
}
