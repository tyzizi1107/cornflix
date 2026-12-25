import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "CornFlix" };
export const dynamic = "force-dynamic";

export default function AdminPage() {
  redirect("/administration/animes");
}
