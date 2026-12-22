"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CloseIcon } from "./icons";
import { loadActor } from "./load-actor";
import { ActorDetails } from "./actor-details";
import type { ActorData } from "@/lib/actor-data";

export function ActorLink({ id, name, className, children }: {
  id: number; name: string; className: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const href = `/acteur/${id}`;
  return <>
    <a href={href} className={className} aria-haspopup="dialog" onClick={event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      setOpen(true);
    }}>{children}</a>
    {open && <ActorDialog id={String(id)} name={name} close={() => setOpen(false)} />}
  </>;
}

/** Fenêtre de fiche acteur, chargée à la demande. */
export function ActorDialog({ id, name, close }: { id: string; name: string; close: () => void }) {
  const [data, setData] = useState<ActorData | null>();
  const href = `/acteur/${id}`;

  useEffect(() => {
    let active = true;
    setData(undefined);
    loadActor(id)
      .then(actor => { if (active) setData(actor); })
      .catch(() => { if (active) setData(null); });
    return () => { active = false; };
  }, [id]);

  return (
    <ActorPopup name={name} close={close}>
      {data === undefined ? (
        <div role="status" className="p-6 pt-16">
          <div className="flex items-center gap-5">
            <div className="aspect-[3/4] w-24 rounded-2xl bg-black sm:w-44" />
            <p className="text-xl font-bold">{name}</p>
          </div>
          <div className="mt-10 grid grid-cols-2 gap-4 sm:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => <div key={i} className="aspect-[2/3] rounded-xl bg-black" />)}
          </div>
        </div>
      ) : data ? <ActorDetails data={data} popup /> : <p className="p-12 text-center">Chargement impossible. <a className="underline" href={href}>Ouvrir la fiche</a></p>}
    </ActorPopup>
  );
}

function ActorPopup({ name, close, children }: { name: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    const previous = document.body.style.overflow;
    node.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      node.close();
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <dialog ref={dialog} aria-label={name} onCancel={close}
      onClick={event => { if (event.target === dialog.current) close(); }}
      className="fixed inset-x-0 top-[max(4dvh,calc(50dvh-395px))] bottom-auto mx-auto my-0 max-h-none w-[min(900px,calc(100%-1.5rem))] max-w-none overflow-hidden rounded-3xl border border-line bg-bg-soft p-0 text-ink shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm">
      <button type="button" aria-label="Fermer la fiche" onClick={close}
        className="absolute right-3 top-3 z-10 grid size-9 place-items-center rounded-full bg-panel hover:bg-panel-2">
        <CloseIcon className="size-5" />
      </button>
      <div className="max-h-[min(790px,92dvh)] overflow-y-auto overscroll-contain text-left"
        onClick={event => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && (event.target as Element).closest("a")) close();
        }}>
        {children}
      </div>
    </dialog>
  );
}
