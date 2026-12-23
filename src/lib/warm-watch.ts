"use client";

import { orderStreams, bestQualityPixels } from "./providers/stream-order";
import { readStreams, recentStreams, rememberStreams, streamCacheKey } from "./player-stream-cache";
import { prepareVideo } from "./prepared-video";

// Deux recherches d'anticipation au plus, indépendantes du lecteur courant.
const pending = new Map<string, { task: Promise<void>; listeners: Set<(early: boolean) => void> }>();
let queued: { href: string; options: WarmOptions; pathname: string } | null = null;
const warmedPages = new Map<string, number>();
let pagePending = false;

function warmPlayerPage(href: string, key: string) {
  // Next désactive router.prefetch dans next dev. Préparer la route et le
  // module vidéo pendant que l'utilisateur lit la fiche évite la compilation
  // initiale au moment du clic. En production, le routeur gère son cache.
  if (process.env.NODE_ENV !== "development" || /^\/(watch|regarder)\//.test(location.pathname)) return;
  const now = Date.now();
  for (const [item, at] of warmedPages) if (now - at > 60_000) warmedPages.delete(item);
  if (warmedPages.has(key) || pagePending) return;
  pagePending = true;
  warmedPages.set(key, now);
  void import("../components/embed-player").catch(() => undefined);
  void fetch(href, { signal: AbortSignal.timeout(40_000), cache: "no-store" })
    .then(async response => {
      if (!response.ok) throw new Error("Page indisponible");
      await response.text();
    })
    .catch(() => warmedPages.delete(key))
    .finally(() => { pagePending = false; });
}
type WarmOptions = {
  prepareVideo?: boolean;
  position?: number;
  shouldContinue?: () => boolean;
  maxAge?: number;
  priority?: number;
};

export function warmWatch(href: string, options: WarmOptions = {}) {
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (network?.saveData || network?.effectiveType?.includes("2g") || options.shouldContinue?.() === false) return;
  const url = new URL(href, window.location.origin);
  const match = /^\/(?:regarder|watch)\/([^/]+)\/([^/]+)\/(\d+)\/?$/.exec(url.pathname);
  if (!match || url.origin !== window.location.origin || document.hidden) return;
  const [, id, slug, episode] = match;
  const season = slug === "film" ? "1" : /(?:saison-|season-)(\d+)$/i.exec(slug)?.[1];
  if (!season) return;
  const decodedId = decodeURIComponent(id);
  const key = streamCacheKey(decodedId, season, episode);
  const preference = slug === "film" || url.searchParams.get("lang") === "vf" ? "vf" : "vostfr";
  const prepare = (early = false) => {
    if (!options.prepareVideo || options.shouldContinue?.() === false) return;
    const cached = recentStreams.get(key);
    if (!cached || Date.now() - cached.at >= 60_000) return;
    const probe = document.createElement("video");
    const compatible = cached.streams.filter(item => item.language === preference &&
      (!item.tracks?.videoCodec || probe.canPlayType(`video/mp4; codecs="${item.tracks.videoCodec}"`)));
    const source = orderStreams(compatible, { preferLanguage: preference })[0];
    if (source && (!early || bestQualityPixels(source) >= 1080)) void prepareVideo(source, options.position, options.priority ?? 2);
  };
  const cached = recentStreams.get(key);
  if (cached && !cached.partial && Date.now() - cached.at < (options.maxAge ?? 45_000)) {
    if (options.prepareVideo) warmPlayerPage(href, key);
    prepare();
    return;
  }
  const existing = pending.get(key);
  if (existing) {
    existing.listeners.add(prepare);
    prepare(true);
    return;
  }
  // L'accueil peut anticiper le hero et la reprise principale en parallèle.
  // Les autres cibles attendent, afin de ne pas lancer tout le catalogue.
  if (pending.size >= 2) {
    if (options.prepareVideo && (!queued || queued.options.shouldContinue?.() === false ||
        (options.priority ?? 2) >= (queued.options.priority ?? 2))) {
      queued = { href, options, pathname: location.pathname };
    }
    return;
  }
  if (options.prepareVideo) warmPlayerPage(href, key);
  void import("hls.js").catch(() => undefined);
  const params = new URLSearchParams({ id: decodedId, season, episode, progressive: "1", prefer: preference });
  const listeners = new Set([prepare]);
  const task = readStreams(`/api/streams?${params}`, AbortSignal.timeout(45_000), payload => {
    rememberStreams(key, payload);
    for (const listener of listeners) listener(!!payload.partial);
  }).catch(() => undefined).finally(() => {
    if (pending.get(key)?.task === task) pending.delete(key);
    for (const listener of listeners) listener(false);
    const next = queued;
    queued = null;
    if (next && location.pathname === next.pathname) warmWatch(next.href, next.options);
  });
  pending.set(key, { task, listeners });
}
