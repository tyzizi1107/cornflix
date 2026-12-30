import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/page-header";
import { AccountManager } from "@/components/admin/account-manager";

export const metadata: Metadata = { title: "CornFlix · Administration · Comptes" };
export const dynamic = "force-dynamic";

export default function AdminAccountsPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Communauté"
        title="Comptes"
        description="Consultez les membres inscrits, fermez l’accès d’un compte ou bloquez une adresse IP à risque."
      />
      <AccountManager />
    </div>
  );
}
