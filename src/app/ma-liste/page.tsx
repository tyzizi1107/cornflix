import type { Metadata } from "next";
import { LibraryView } from "@/components/library-view";

export const metadata: Metadata = {
  title: "Ma liste · CornFlix",
  description: "Retrouvez vos films, séries et animés enregistrés sur CornFlix.",
};

export default function MyListPage() {
  return (
    <div className="mx-auto min-h-screen max-w-[1480px] px-4 pb-24 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <LibraryView />
    </div>
  );
}
