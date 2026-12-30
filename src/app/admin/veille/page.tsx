import type { Metadata } from "next";
import { WatchPanel } from "@/components/admin/watch-panel";

export const metadata: Metadata = { title: "Synchronisation — Administration" };
export const dynamic = "force-dynamic";

export default function AdminVeillePage() {
  return <WatchPanel />;
}
