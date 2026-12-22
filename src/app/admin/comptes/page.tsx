import type { Metadata } from "next";
import { AccountManager } from "@/components/admin/account-manager";

export const metadata: Metadata = { title: "CornFlix" };
export const dynamic = "force-dynamic";

export default function AdminAccountsPage() {
  return <AccountManager />;
}
