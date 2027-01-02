"use client";

import { orderStreams } from "./providers/stream-order";
import { readSharedStreams, recentStreams, rememberStreams, streamCacheKey } from "./player-stream-cache";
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
  preferLanguage?: string;
};

export function warmWatch(href: string, options: WarmOptions = {}) {
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (network?.saveData || network?.effectiveType?.includes("2g") || options.shouldContinue?.() === false) return;
  const url = new URL(href, window.location.origin);
  // La reprise non résolue peut utiliser un numéro absolu : ne pas préparer
  // un autre épisode avant que le lecteur ne l'ait converti.
  if (url.origin !== window.location.origin || document.hidden || url.searchParams.get("from") === "resume") return;
  let id = "";
  let slug = "";
  let episode = "";
  const canonical = /^\/watch\/(anime|serie|film)\/(\d+)\/(\d+)\/(\d+)\/?$/.exec(url.pathname);
  if (canonical) {
    const [, kind, number, seasonNumber, episodeNumber] = canonical;
    id = `${kind === "film" ? "movie" : "tv"}-${number}`;
    slug = kind === "film" ? "film" : `saison-${seasonNumber}`;
    episode = episodeNumber!;
  } else {
    const legacy = /^\/(?:regarder|watch)\/([^/]+)\/([^/]+)\/(\d+)\/?$/.exec(url.pathname);
    if (!legacy) return;
    [, id, slug, episode] = legacy;
  }
  const season = slug === "film" ? "1" : /(?:saison-|season-)(\d+)$/i.exec(slug)?.[1];
  if (!season) return;
  const decodedId = decodeURIComponent(id);
  const key = streamCacheKey(decodedId, season, episode);
  let storedLanguage: string | null = null;
  try { storedLanguage = window.localStorage.getItem("cornflix-player-language"); } catch { /* stockage indisponible */ }
  const preferred = url.searchParams.get("lang") ?? options.preferLanguage ?? storedLanguage;
  const preference = preferred === "vo" || preferred === "vf" || preferred === "vostfr" ? preferred : slug === "film" ? "vf" : "vostfr";
  const prepare = () => {
    if (!options.prepareVideo || options.shouldContinue?.() === false) return;
    const cached = recentStreams.get(key);
    if (!cached || Date.now() - cached.at >= 60_000) return;
    const probe = document.createElement("video");
    const compatible = cached.streams.filter(item => item.language === preference &&
      (!item.tracks?.videoCodec || probe.canPlayType(`video/mp4; codecs="${item.tracks.videoCodec}"`)));
    const source = orderStreams(compatible, { preferLanguage: preference })[0];
    if (source) void prepareVideo(source, options.position, options.priority ?? 2);
  };
  const cached = recentStreams.get(key);
  if (cached && !cached.partial && Date.now() - cached.at < (options.maxAge ?? 45_000)) {
    warmPlayerPage(href, key);
    prepare();
    return;
  }
  const existing = pending.get(key);
  if (existing) {
    if (options.prepareVideo) {
      existing.listeners.add(prepare);
      prepare();
    }
    return;
  }
  // L'accueil peut anticiper le hero et la reprise principale en parallèle.
  // Les autres cibles attendent, afin de ne pas lancer tout le catalogue.
  if (pending.size >= 2) {
    if ((options.prepareVideo || (options.priority ?? 2) >= 3) && (!queued || queued.options.shouldContinue?.() === false ||
        (options.priority ?? 2) >= (queued.options.priority ?? 2))) {
      queued = { href, options, pathname: location.pathname };
    }
    return;
  }
  warmPlayerPage(href, key);
  void import("hls.js").catch(() => undefined);
  const params = new URLSearchParams({ id: decodedId, season, episode, progressive: "1", prefer: preference });
  const listeners = new Set([prepare]);
  const task = readSharedStreams(key, `/api/streams?${params}`, AbortSignal.timeout(100_000), payload => {
    rememberStreams(key, payload);
    for (const listener of listeners) listener();
  }).catch(() => undefined).finally(() => {
    if (pending.get(key)?.task === task) pending.delete(key);
    for (const listener of listeners) listener();
    const next = queued;
    queued = null;
    if (next && (location.pathname === next.pathname || location.pathname === new URL(next.href, location.origin).pathname)) warmWatch(next.href, next.options);
  });
  pending.set(key, { task, listeners });
}
