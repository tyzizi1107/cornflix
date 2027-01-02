"use client";

import { PAGE_CACHE_MS } from "@/lib/visited-pages";
import Link from "next/link";
import { PendingPage } from "./pending-page";
import { useEffect, useState } from "react";
import { ClockIcon, SearchIcon, TrashIcon } from "./icons";
import { FigListPlusIcon } from "./figma-icons";
import { SearchSelect } from "./search-select";
import { TitlePoster } from "./title-poster";
import { useLibrary } from "@/lib/library";
import { detailHref, isFilm, isAnimeType, hasAnimationGenre, type AnimeSummary } from "@/lib/anime-types";
import { normalizeTitle } from "@/lib/title-search";

const kinds = ["Tous", "Films", "Séries", "Animes"] as const;
const sorts = [
  { value: "saved", label: "Derniers ajouts" },
  { value: "played", label: "Dernières lectures" },
  { value: "title", label: "Titre de A à Z" },
  { value: "score", label: "Meilleures notes" },
];
const grid = "grid grid-cols-2 gap-x-3 gap-y-7 sm:grid-cols-3 sm:gap-x-5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6";

// Seules les métadonnées publiques sont partagées. La liste et la progression restent en direct.
const cards = new Map<string, { item: AnimeSummary; until: number }>();

const action = "inline-flex items-center gap-2 rounded-full bg-brand px-5 py-3 text-sm font-bold text-white";

export function LibraryView() {
  const { watchlist, progress, toggle } = useLibrary();
  const [items, setItems] = useState<Record<string, AnimeSummary>>(() => {
    const initial: Record<string, AnimeSummary> = {};
    for (const [id, card] of cards) if (card.until > Date.now()) initial[id] = card.item;
    return initial;
  });
  const [kind, setKind] = useState<typeof kinds[number]>("Tous");
  const [sort, setSort] = useState("saved");
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [removed, setRemoved] = useState<AnimeSummary | null>(null);
  const missing = watchlist.filter(id => !items[id]).join(",");

  useEffect(() => {
    if (!removed) return;
    const timeout = setTimeout(() => setRemoved(null), 6000);
    return () => clearTimeout(timeout);
  }, [removed]);

  useEffect(() => {
    setFailed(false);
    if (!missing) return;
    const controller = new AbortController();
    const ids = missing.split(",");
    void (async () => {
      const loaded: Record<string, AnimeSummary> = {};
      for (let i = 0; i < ids.length; i += 60) {
        try {
          const res = await fetch("/api/animes?ids=" + encodeURIComponent(ids.slice(i, i + 60).join(",")),
            { signal: controller.signal, cache: retry ? "reload" : "default" });
          if (!res.ok) continue;
          for (const item of (await res.json()).items as AnimeSummary[]) loaded[item.id] = item;
        } catch { if (controller.signal.aborted) return; }
      }
      if (controller.signal.aborted) return;
      for (const item of Object.values(loaded)) {
        cards.set(item.id, { item, until: Date.now() + PAGE_CACHE_MS });
        if (cards.size > 1000) cards.delete(cards.keys().next().value!);
      }
      if (Object.keys(loaded).some(id => ids.includes(id))) setItems(old => ({ ...old, ...loaded }));
      else setFailed(true);
    })();
    return () => controller.abort();
  }, [missing, retry]);

  const search = normalizeTitle(query);
  const saved = watchlist.flatMap(id => items[id] ? [items[id]] : []);
  const results = saved.filter(item => {
    const category = isFilm(item.type) ? "Films" : isAnimeType(item.type) || hasAnimationGenre(item.genres) ? "Animes" : "Séries";
    return (kind === "Tous" || category === kind) && (!search || [item.titre, ...item.autresNoms].some(name => normalizeTitle(name).includes(search)));
  });
  if (sort === "title") results.sort((a,b) => a.titre.localeCompare(b.titre, "fr"));
  if (sort === "score") results.sort((a,b) => (b.score || 0) - (a.score || 0));
  if (sort === "played") results.sort((a,b) => (progress[b.id]?.updatedAt || 0) - (progress[a.id]?.updatedAt || 0));

  return (
    <section>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">Ma liste</h1>
        <span className="flex items-center gap-2 text-sm text-muted" aria-live="polite">
          <FigListPlusIcon className="size-5 text-brand-2" />
          {query.trim() || kind !== "Tous" ? results.length + " sur " : ""}
          {watchlist.length} titre{watchlist.length > 1 && "s"}
        </span>
      </header>
      {watchlist.length === 0 ? (
        <div className="flex flex-col items-center rounded-3xl border border-line bg-panel/60 px-6 py-20 text-center">
          <FigListPlusIcon className="mb-5 size-12 text-brand-2" />
          <h2 className="font-display text-2xl font-semibold">Votre liste est vide</h2>
          <p className="mb-6 mt-2 max-w-md text-sm text-muted">Sur la fiche d’un film, d’une série ou d’un anime, cliquez sur l’icône de liste avec un « + » pour le retrouver ici.</p>
          <Link href="/catalogue" className={action}>Explorer le catalogue</Link>
        </div>
      ) : (
        <>
          <div className="mb-8 rounded-3xl border border-line bg-panel/50 p-3 sm:p-5">
            <label className="flex items-center gap-3 border-b border-line px-2 pb-4 pt-1">
              <SearchIcon className="size-6 shrink-0 text-brand-2" />
              <input type="search" aria-label="Rechercher dans ma liste" value={query} onChange={event => setQuery(event.target.value)}
                className="min-w-0 flex-1 bg-transparent py-2 text-lg outline-none placeholder:text-muted" placeholder="Rechercher dans ma liste…" />
            </label>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div role="group" aria-label="Type de contenu" className="flex w-full rounded-full bg-bg p-1 sm:w-auto">
                {kinds.map(value => <button key={value} aria-pressed={kind === value} onClick={() => setKind(value)}
                  className="flex-1 rounded-full px-2 py-2 text-sm font-semibold text-muted transition hover:bg-white hover:text-brand aria-pressed:bg-brand aria-pressed:text-white sm:px-6">{value}</button>)}
              </div>
              <div className="w-full sm:w-60">
                <SearchSelect label="Trier par" icon={<ClockIcon className="size-4" />} options={sorts} value={sort} onChange={setSort} />
              </div>
            </div>
          </div>
          {failed && <p role="alert" className="mb-6 text-sm text-muted">Certaines fiches sont indisponibles. <button onClick={() => setRetry(n => n+1)} className="font-bold text-brand-2">Réessayer</button></p>}
          <div className={grid}>
            {results.map(item => (
              <article key={item.id} className="relative min-w-0">
                <Link href={detailHref(item.id, item.type)} prefetch={false} className="group block">
                  <PendingPage href={detailHref(item.id, item.type)} />
                <TitlePoster title={item.titre} poster={item.affiche} type={item.type} year={Number(item.date?.slice(0,4)) || null} score={item.score} showScore={sort === "score"} started={!!progress[item.id]} hd={Boolean(item.hd)} />
                </Link>
                <button aria-label={"Retirer " + item.titre + " de ma liste"} title="Retirer de ma liste"
                  onClick={() => { toggle(item.id); setRemoved(item); }}
                  className="absolute right-2 top-2 grid size-9 place-items-center rounded-full bg-brand text-white">
                  <TrashIcon className="size-4" />
                </button>
              </article>
            ))}
            {missing && !failed && missing.split(",").slice(0,12).map(id => <div key={id} className="aspect-[2/3] rounded-2xl bg-black" />)}
          </div>
          {!results.length && !missing && <div className="py-16 text-center">
            <h2 className="mb-4 text-xl font-bold">Aucun titre ne correspond à ces filtres</h2>
            <button className={action} onClick={() => {setKind("Tous"); setQuery("");}} aria-label="Effacer les filtres" title="Effacer les filtres"><TrashIcon className="size-4" /></button>
          </div>}
        </>
      )}
      {removed && !watchlist.includes(removed.id) && <div role="status" className="fixed inset-x-4 bottom-6 z-50 mx-auto flex max-w-md items-center justify-between gap-4 rounded-2xl border border-line bg-panel p-3 pl-5 text-sm shadow-lg">
        <span className="truncate">{removed.titre} retiré de la liste</span>
        <button className={action} onClick={() => {toggle(removed.id);setRemoved(null);}}>Annuler</button>
      </div>}
    </section>
  );
}
