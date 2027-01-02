import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ContentRequestsView } from "@/components/requests/content-requests-view";
import { getSessionUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: "CornFlix · Demandes d’ajout",
  description: "Proposez l’ajout d’un film, d’une série, d’un anime ou d’un manga sur CornFlix.",
};

export const dynamic = "force-dynamic";

export default async function ContentRequestsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/connexion?next=/demandes");
  return (
    <main className="mx-auto max-w-[1320px] px-4 pb-20 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <ContentRequestsView />
    </main>
  );
}
