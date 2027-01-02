"use client";

import { useEffect, useState } from "react";
import { AnimeCard } from "./anime-card";
import { MangaRecommendationCard } from "./mangas/manga-recommendation-card";
import { SectionRow } from "./section-row";
import type { LiveAddition } from "@/lib/live-additions";

const INTERVAL = 60_000;
const REFRESH_TIMEOUT = 8_000;
const MAX_ITEMS = 16;

export function LiveRecentAdditions({ title, initial }: { title: string; initial: LiveAddition[] }) {
  const [items, setItems] = useState(initial.slice(0, MAX_ITEMS));
  useEffect(() => {
    let closed = false, timer: ReturnType<typeof setTimeout> | undefined;
    let active: AbortController | undefined;
    let last = 0;
    async function refresh() {
      if (closed || document.hidden || active) return;
      if (timer) clearTimeout(timer);
      active = new AbortController();
      const controller = active;
      // Un import encore en cours ne doit pas laisser la requête bloquée.
      const cutoff = setTimeout(() => controller.abort(), REFRESH_TIMEOUT);
      try {
        const res = await fetch("/api/accueil/ajouts-recents", { cache: "no-store", signal: controller.signal });
        if (res.ok) {
          const data = await res.json() as { items?: LiveAddition[]; checkedAt?: Record<string, number> };
          // Un résultat vide (source indisponible) ne doit pas effacer le rail affiché.
          if (!closed && Array.isArray(data.items) && data.items.length) setItems(data.items.slice(0, MAX_ITEMS));
        }
      } catch { /* Garder le dernier rail connu. */ }
      finally {
        clearTimeout(cutoff);
        active = undefined;
        last = Date.now();
        if (!closed) timer = setTimeout(refresh, INTERVAL);
      }
    }
    function onVisibility() {
      if (document.hidden) { if (timer) clearTimeout(timer); }
      else if (Date.now() - last >= INTERVAL) void refresh();
      else { if (timer) clearTimeout(timer); timer = setTimeout(refresh, INTERVAL - (Date.now() - last)); }
    }
    document.addEventListener("visibilitychange", onVisibility);
    void refresh();
    return () => { closed = true; active?.abort(); if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", onVisibility); };
  }, []);
  return (
    <SectionRow title={title} href="/catalogue?sort=recent" showArrows={items.length > 5}>
      {items.length ? items.map(entry => entry.kind === "video"
        ? <AnimeCard key={`video:${entry.item.id}`} anime={entry.item} />
        : <MangaRecommendationCard key={`manga:${entry.item.slug}`} item={entry.item} />)
        : <p className="w-full rounded-2xl border border-line bg-panel/40 p-5 text-sm text-muted">Aucun nouvel ajout disponible pour le moment.</p>}
    </SectionRow>
  );
}
