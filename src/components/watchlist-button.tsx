"use client";

import { FigListPlusIcon } from "@/components/figma-icons";
import { useLibrary } from "@/lib/library";

export function WatchlistButton({ animeId }: { animeId: string }) {
  const { isSaved, toggle } = useLibrary();
  const saved = isSaved(animeId);
  const label = saved ? "Retirer de ma liste" : "Ajouter à ma liste";

  return (
    <button
      type="button"
      onClick={() => toggle(animeId)}
      aria-pressed={saved}
      aria-label={label}
      title={label}
      className="grid size-11 place-items-center rounded-full bg-brand text-white active:scale-95"
    >
      <FigListPlusIcon saved={saved} className="size-6" />
    </button>
  );
}
