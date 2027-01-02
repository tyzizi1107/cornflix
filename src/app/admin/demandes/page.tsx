import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { AdminPageHeader } from "@/components/admin/page-header";
import { ContentRequestsAdminView } from "@/components/admin/content-requests-admin";
import { contentRequests, type ContentRequestStatus } from "@/lib/content-requests";

export const metadata: Metadata = { title: "CornFlix · Administration · Demandes d’ajout", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function ContentRequestsAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/connexion?next=/administration/demandes");
  if (user.role !== "admin") redirect("/compte");

  const { page: rawPage, status: rawStatus } = await searchParams;
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(rawPage) || 1)));
  const status: "" | ContentRequestStatus =
    rawStatus === "pending" || rawStatus === "accepted" || rawStatus === "rejected" ? rawStatus : "";
  const pending = await (await contentRequests()).countDocuments({ status: "pending" }).catch(() => 0);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Contenus"
        title="Demandes d’ajout"
        description={`${pending} demande${pending !== 1 ? "s" : ""} en attente. Vérifie si le titre existe déjà, puis accepte ou refuse : le membre reçoit une notification dans son panneau.`}
      />
      <ContentRequestsAdminView initialStatus={status} initialPage={page} />
    </div>
  );
}
