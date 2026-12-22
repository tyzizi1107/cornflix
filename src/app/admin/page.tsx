import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "CornFlix" };

export default function AdminPage() {
  redirect("/administration/animes");
}
