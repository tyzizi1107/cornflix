"use client";

import { useEffect, useRef, useState } from "react";
import type { AnnouncementImage } from "@/lib/db-types";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "@/components/icons";
import { ANNOUNCEMENT_IMAGE_EVENT } from "./announcement-images";

type ViewerData = {images:AnnouncementImage[];index:number};

/** Montée au niveau du site pour rester ouverte même si une notification disparaît. */
export function AnnouncementImageViewer() {
  const [data,setData]=useState<ViewerData|null>(null);
  useEffect(()=>{
    const open=(event:Event)=>{
      const detail=(event as CustomEvent<ViewerData>).detail;
      if(detail?.images?.[detail.index]) setData(detail);
    };
    window.addEventListener(ANNOUNCEMENT_IMAGE_EVENT,open);
    return ()=>window.removeEventListener(ANNOUNCEMENT_IMAGE_EVENT,open);
  },[]);
  return data ? <ImageDialog key={data.images[data.index].id} data={data} close={()=>setData(null)}/> : null;
}

function ImageDialog({data,close}:{data:ViewerData;close:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const closeButton=useRef<HTMLButtonElement>(null);
  const [index,setIndex]=useState(data.index);
  const image=data.images[index];
  const multiple=data.images.length>1;
  const move=(direction:number)=>setIndex(current=>(current+direction+data.images.length)%data.images.length);
  const [failed,setFailed]=useState<string|null>(null);
  useEffect(()=>{
    const node=dialog.current;
    if(!node) return;
    const previous=document.body.style.overflow;
    const opener=document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node.showModal();
    closeButton.current?.focus();
    document.body.style.overflow="hidden";
    return ()=>{
      if(node.open) node.close();
      document.body.style.overflow=previous;
      if(opener?.isConnected) opener.focus({preventScroll:true});
    };
  },[]);
  return <dialog ref={dialog} aria-label="Visionneuse d’images" onCancel={event=>{event.preventDefault();close();}}
    onClick={event=>{if(event.target===event.currentTarget)close();}}
    onKeyDown={event=>{
      if(!multiple) return;
      if(event.key==="ArrowLeft"){event.preventDefault();move(-1);}
      if(event.key==="ArrowRight"){event.preventDefault();move(1);}
    }}
    className="fixed inset-0 m-auto max-h-[94dvh] w-[min(1050px,calc(100%-2rem))] max-w-none overflow-hidden rounded-3xl border border-line bg-bg-soft p-0 text-ink shadow-2xl backdrop:bg-black/35">
    <div className="flex flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4 sm:px-5">
        {multiple ? <span className="text-xs font-medium text-muted" aria-live="polite">{index+1} / {data.images.length}</span> : <span aria-hidden="true"/>}
        <button ref={closeButton} type="button" onClick={close} aria-label="Fermer l’image"
          className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-panel hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
          <CloseIcon className="size-5"/>
        </button>
      </div>
      <div className="relative flex min-h-0 items-center justify-center p-3 sm:p-5">
        {failed===image.id ? <p className="p-8 text-sm text-muted">Image indisponible.</p> :
          <img src={image.url} alt={image.name} width={image.width} height={image.height} onError={()=>setFailed(image.id)}
            className="block h-auto max-h-[min(78dvh,760px)] w-auto max-w-full rounded-xl object-contain" />}
        {multiple&&<>
          <button type="button" aria-label="Image précédente" onClick={()=>move(-1)} className="absolute left-5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-black/60 text-white transition hover:bg-black/85 sm:left-7"><ChevronLeftIcon className="size-5"/></button>
          <button type="button" aria-label="Image suivante" onClick={()=>move(1)} className="absolute right-5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-black/60 text-white transition hover:bg-black/85 sm:right-7"><ChevronRightIcon className="size-5"/></button>
        </>}
      </div>
    </div>
  </dialog>;
}
