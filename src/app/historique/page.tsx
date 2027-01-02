import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HistoryView } from "@/components/history/history-view";
import { getSessionUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: "CornFlix · Historique",
  description: "Retrouvez les films, épisodes et mangas que vous avez commencés sur CornFlix.",
};

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const user = await getSessionUser();
  if (!user) redirect("/connexion?next=/historique");
  return (
    <main className="mx-auto max-w-[1320px] px-4 pb-20 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <HistoryView />
    </main>
  );
}
