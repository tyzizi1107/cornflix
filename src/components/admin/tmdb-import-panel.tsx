"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SearchIcon, SparklesIcon, ChevronRightIcon } from "@/components/icons";
import type { ManualTmdbResult } from "@/lib/manual-tmdb-import";
import { typeLabel, type PublicMediaKind } from "@/lib/anime-types";

const inputClass="h-11 min-w-0 rounded-xl border border-line bg-bg px-3 text-sm text-white outline-none focus:border-brand/60";
const primary="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white transition hover:brightness-110 disabled:opacity-50";
export function TmdbImportPanel({onImported}:{onImported:(item:ManualTmdbResult)=>void}){
  const router=useRouter();
  const [kind,setKind]=useState<PublicMediaKind>("film");
  const [mode,setMode]=useState<"title"|"id">("title");
  const [query,setQuery]=useState("");
  const [items,setItems]=useState<ManualTmdbResult[]>([]);
  const [page,setPage]=useState(1),[pages,setPages]=useState(1);
  const [searched,setSearched]=useState(false),[loading,setLoading]=useState(false);
  const [adding,setAdding]=useState<string|null>(null),[message,setMessage]=useState(""),[failed,setFailed]=useState(false);
  function resetResults(){setItems([]);setSearched(false);setPage(1);setPages(1);setMessage("");}
  async function search(nextPage=1){
    if(!query.trim()||loading||adding)return;
    setLoading(true);setMessage("");setFailed(false);
    try{
      const params=new URLSearchParams({q:query.trim(),type:kind,mode,page:String(nextPage)});
      const response=await fetch(`/api/administration/catalogue/tmdb?${params}`,{cache:"no-store"});const result=await response.json();
      if(!response.ok)throw new Error(result.error||"Recherche impossible.");
      setItems(result.items??[]);setPage(result.page??1);setPages(result.pages??1);setSearched(true);
    }catch(error){setMessage(error instanceof Error?error.message:"Recherche impossible.");setFailed(true);setItems([]);setSearched(false);}
    finally{setLoading(false);}
  }
  async function add(item:ManualTmdbResult){
    if(adding||item.added)return;setAdding(item.id);setMessage("");setFailed(false);
    try{
      const response=await fetch("/api/administration/catalogue/tmdb",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({tmdbId:item.tmdbId,type:item.type})});const result=await response.json();
      if(!response.ok||!result.item)throw new Error(result.error||"Import impossible.");
      setItems(current=>current.map(row=>row.id===item.id?result.item:row));onImported(result.item);router.refresh();
      setMessage(result.created?`« ${result.item.titre} » a été ajouté au catalogue.`:`« ${result.item.titre} » est déjà dans le catalogue.`);
    }catch(error){setFailed(true);setMessage(error instanceof Error?error.message:"Import impossible.");}finally{setAdding(null);}
  }
  return <section className="rounded-[28px] border border-line bg-panel/55 p-5 sm:p-6">
    <div className="flex items-center gap-3"><SparklesIcon className="size-5 text-brand-2"/><h2 className="text-lg font-black text-white">Ajouter depuis TMDB</h2></div>
    <form className="mt-4 grid gap-2.5 sm:grid-cols-[minmax(105px,0.8fr)_minmax(135px,1fr)_minmax(160px,2fr)_auto]" onSubmit={event=>{event.preventDefault();void search();}}>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">Type<select className={inputClass} value={kind} disabled={loading||!!adding} onChange={event=>{setKind(event.target.value as PublicMediaKind);resetResults();}}><option value="film">Film</option><option value="serie">Série</option><option value="anime">Anime</option></select></label>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">Recherche par<select className={inputClass} value={mode} disabled={loading||!!adding} onChange={event=>{setMode(event.target.value as "title"|"id");resetResults();}}><option value="title">Titre</option><option value="id">ID ou lien TMDB</option></select></label>
      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">{mode==="title"?"Titre de la fiche":"Identifiant ou lien TMDB"}<input className={inputClass} value={query} disabled={loading||!!adding} maxLength={300} onChange={event=>{setQuery(event.target.value);resetResults();}} required placeholder={mode==="title"?"Rechercher un titre…":"12345 ou lien TMDB"}/></label>
      <button type="submit" disabled={loading||!!adding||!query.trim()} className={`${primary} h-11 self-end`}><SearchIcon className="size-4"/>{loading?"Recherche…":"Rechercher"}</button>
    </form>
    {message&&<p role={failed?"alert":"status"} className={`mt-4 rounded-xl border px-3 py-2 text-sm ${failed?"border-red-400/30 bg-red-500/10 text-red-200":"border-emerald-400/20 bg-emerald-500/10 text-emerald-200"}`}>{message}</p>}
    {searched && <div className="mt-4 space-y-3">
      {items.length?<ul className="max-h-[460px] space-y-2 overflow-y-auto pr-1">{items.map(item=><li key={item.id} className="flex items-center gap-3 rounded-2xl border border-line bg-bg/45 p-2.5 sm:p-3">
        <div className="h-[74px] w-[50px] shrink-0 overflow-hidden rounded-lg bg-panel">{item.affiche&&<img src={item.affiche} alt="" loading="lazy" className="size-full object-cover"/>}</div>
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold text-white" title={item.titre}>{item.titre}</p><p className="mt-1 text-xs text-muted">{typeLabel(item.type)}{item.date?` · ${item.date.slice(0,4)}`:""} · TMDB {item.tmdbId}</p>{item.synopsis&&<p className="mt-1 line-clamp-2 text-xs text-muted">{item.synopsis}</p>}</div>
        {item.added?<Link href={item.href} className="flex shrink-0 items-center gap-1 rounded-xl border border-line px-3 py-2 text-xs font-bold text-brand-2 hover:border-brand">Voir la fiche<ChevronRightIcon className="size-3.5"/></Link>:<button type="button" className={primary} disabled={!!adding} onClick={()=>void add(item)}>{adding===item.id?"Ajout…":"Ajouter"}</button>}
      </li>)}</ul>:<p className="rounded-xl border border-dashed border-line p-4 text-center text-sm text-muted">Aucun résultat pour ce type sur cette page.</p>}
      {pages>1&&<div className="flex items-center justify-between gap-2 text-xs text-muted"><button type="button" disabled={page<=1||loading||!!adding} onClick={()=>void search(page-1)} className="rounded-lg border border-line px-3 py-2 disabled:opacity-40">Précédent</button><span>Page {page} / {pages}</span><button type="button" disabled={page>=pages||loading||!!adding} onClick={()=>void search(page+1)} className="rounded-lg border border-line px-3 py-2 disabled:opacity-40">Suivant</button></div>}
    </div>}
  </section>;
}
