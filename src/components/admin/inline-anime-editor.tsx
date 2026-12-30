"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { CloseIcon, EditIcon } from "@/components/icons";

const AnimeManager = dynamic(() => import("./anime-manager").then((module) => module.AnimeManager), {
  loading: () => (
    <div role="status" className="h-64 rounded-xl bg-black" aria-label="Chargement de la fiche" />
  ),
});

export function InlineAnimeEditor({ animeId }: { animeId: string }) {
  const { user, loading } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  if (loading || user?.role !== "admin") return null;
  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-20 z-20 mx-auto flex max-w-[1480px] justify-end px-4 sm:px-6 lg:top-24 lg:px-10">
        <button
          type="button"
          aria-label="Modifier la fiche"
          title="Modifier la fiche"
          aria-haspopup="dialog"
          className="pointer-events-auto grid size-11 place-items-center rounded-full bg-brand text-white"
          onClick={() => {
            setOpen(true);
            dialog.current?.showModal();
          }}
        >
          <EditIcon className="size-5" />
        </button>
      </div>
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-label="Modifier la fiche"
        className="m-auto max-h-[90dvh] w-[min(96vw,1280px)] overflow-y-auto overscroll-contain rounded-3xl border border-line bg-bg p-4 text-ink backdrop:bg-black/80 sm:p-7"
      >
        <header className="sticky -top-4 z-20 mb-5 flex items-center justify-between bg-bg py-3 sm:-top-7">
          <h2 className="text-xl font-bold">Modifier la fiche</h2>
          <button
            type="button"
            aria-label="Fermer"
            onClick={() => dialog.current?.close()}
            className="grid size-10 place-items-center rounded-full bg-brand text-white"
          >
            <CloseIcon className="size-4" />
          </button>
        </header>
        {open && <AnimeManager key={animeId} initialAnimeId={animeId} onRemoved={() => dialog.current?.close()} />}
      </dialog>
    </>
  );
}
