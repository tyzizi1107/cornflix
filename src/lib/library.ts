"use client";

import { useMemo, useSyncExternalStore } from "react";
import { progressionDepuisApi, progressionVersApi } from "./api-localization";
import { mergeResumeProgress } from "./resume-progress-merge.mjs";
import { episodeCompleted, episodeKey, type EpisodePosition } from "./resume";

export type ProgressEntry = {
  /** Slug de la saison (ex. « saison-1 », « film »). */
  season: string;
  seasonName?: string;
  episode: number;
  /** Numéro exact attendu dans l'URL de lecture (peut différer de l'absolu). */
  watchEpisode?: number;
  language: "vostfr" | "vf" | "vo";
  updatedAt: number;
  /** Position de lecture en secondes (reprise « à la minute près »). */
  position?: number;
  /** Durée totale de l'épisode en secondes (pour la barre de progression). */
  duration?: number;
};

export type Library = {
  watchlist: string[];
  progress: Record<string, ProgressEntry>;
  /**
   * Position de lecture par ÉPISODE (`episodeKey`), et non par fiche : changer
   * de langue ou de source relançait `saveEpisode` sur la même entrée, qui
   * perdait sa position. Voir `lib/resume.ts`.
   */
  positions: Record<string, EpisodePosition>;
};

const STORAGE_KEY = "animevision.library.v2";
/** Le visiteur anonyme n'a ni reprise ni progression : la sienne est vide et rien n'y est écrit. */
const ANON_SCOPE = "anon";
let lastScope = ANON_SCOPE;

function scopedKey(scope: string): string {
  return `${STORAGE_KEY}:${scope}`;
}
const EMPTY: Library = { watchlist: [], progress: {}, positions: {} };
const EMPTY_SNAPSHOT = JSON.stringify(EMPTY);

let cache: Library | null = null;
let snapshot = EMPTY_SNAPSHOT;
const listeners = new Set<() => void>();
let storageBound = false;
let cloudSyncEnabled = false;
let cloudSyncInFlight = false;

/** Les mises à jour rapprochées sont regroupées : une seule requête par
 *  animé part au prochain vidage, avec la dernière position connue. */
const pendingPushes = new Map<string, ProgressEntry>();
let pushTimer: number | null = null;
const PUSH_DELAY_MS = 1200;

function sendProgress(animeId: string, entry: ProgressEntry, keepalive = false) {
  void fetch("/api/bibliotheque/progress", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifiantAnime: animeId, progression: progressionVersApi(entry), duree: entry.duration ?? null, position: entry.position ?? null }),
    keepalive,
  }).then((response) => {
    if (response.status === 401) {
      cloudSyncEnabled = false;
      pendingPushes.clear();
    }
  }).catch(() => undefined);
}

function flushProgressPushes(keepalive = false) {
  if (pushTimer !== null) {
    window.clearTimeout(pushTimer);
    pushTimer = null;
  }
  if (!pendingPushes.size) return;
  if (!cloudSyncEnabled || lastScope === ANON_SCOPE) {
    pendingPushes.clear();
    return;
  }
  const batch = [...pendingPushes.entries()];
  pendingPushes.clear();
  for (const [animeId, entry] of batch) sendProgress(animeId, entry, keepalive);
}

function cancelProgressPush(animeId: string) {
  pendingPushes.delete(animeId);
}

function pushProgress(animeId: string, entry: ProgressEntry) {
  if (!cloudSyncEnabled || lastScope === ANON_SCOPE) return;
  pendingPushes.set(animeId, entry);
  if (pushTimer !== null) return;
  pushTimer = window.setTimeout(() => {
    pushTimer = null;
    flushProgressPushes(false);
  }, PUSH_DELAY_MS);
}

/** Un seul démarrage de sync par portée, même sans montage React préalable. */
const syncedScopes = new Set<string>();
export type ProgressBootstrap = { progression?: unknown; progressionSupprimeeLe?: unknown };

function syncForScope(scope: string): void {
  if (scope === ANON_SCOPE || syncedScopes.has(scope)) return;
  syncedScopes.add(scope);
  void syncProgressFromCloud(scope);
}

async function syncProgressFromCloud(scope: string = lastScope) {
  // Jamais pour un visiteur anonyme : « Reprendre » et la reprise à la minute
  // sont réservés aux comptes connectés.
  if (scope === ANON_SCOPE || cloudSyncInFlight || typeof window === "undefined") return;
  cloudSyncInFlight = true;
  try {
    const response = await fetch("/api/bibliotheque/progress", { cache: "no-store" });
    if (scope !== lastScope) return;
    if (response.status === 401) {
      cloudSyncEnabled = false;
      return;
    }
    if (!response.ok) return;
    // La réponse arrive peut-être après une déconnexion ou un changement de compte.
    if (scope !== lastScope || scope === ANON_SCOPE) return;
    const data = await response.json() as ProgressBootstrap;
    if (scope === lastScope) mergeCloudProgress(scope, data);
  } catch {
    /* La progression locale reste disponible hors ligne. */
  } finally {
    cloudSyncInFlight = false;
  }
}

/** Fusionne l'état fourni par la session sans déclencher un nouvel appel. */
function mergeCloudProgress(scope: string, data: ProgressBootstrap) {
  if (scope !== lastScope || scope === ANON_SCOPE) return;
  cloudSyncEnabled = true;
    const remote = sanitize({ progress: progressionDepuisApi(data.progression) }).progress;
    const clearedAt = data.progressionSupprimeeLe && typeof data.progressionSupprimeeLe === "object"
      ? Object.fromEntries(Object.entries(data.progressionSupprimeeLe).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
      : {};
    const local = current();
    const { merged, pending } = mergeResumeProgress(local.progress, remote, clearedAt);
    for (const [id, entry] of pending) pushProgress(id, entry);
    const positions = { ...local.positions };
    for (const [id, entry] of Object.entries(merged)) {
      if (typeof entry.position !== "number" || entry.position <= 0) continue;
      const key = episodeKey(id, entry.season, entry.episode);
      if (!positions[key] || entry.updatedAt > positions[key].updatedAt) {
        positions[key] = { position: entry.position, duration: entry.duration, language: entry.language, updatedAt: entry.updatedAt, completed: episodeCompleted(positions[key]) || episodeCompleted(entry) };
      }
    }
    if (JSON.stringify(merged) !== JSON.stringify(local.progress) || JSON.stringify(positions) !== JSON.stringify(local.positions)) {
      commit({ ...local, progress: merged, positions });
    }
}

function sanitize(raw: unknown): Library {
  const empty: Library = { watchlist: [], progress: {}, positions: {} };
  if (!raw || typeof raw !== "object") return empty;

  const value = raw as Partial<Library>;
  const watchlist = Array.isArray(value.watchlist)
    ? value.watchlist.filter((id): id is string => typeof id === "string")
    : [];

  const progress: Record<string, ProgressEntry> = {};
  if (value.progress && typeof value.progress === "object") {
    for (const [animeId, entry] of Object.entries(value.progress)) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Partial<ProgressEntry>;
      if (typeof item.season !== "string" || typeof item.episode !== "number") continue;
      progress[animeId] = {
        season: item.season,
        seasonName: typeof item.seasonName === "string" ? item.seasonName : undefined,
        episode: item.episode,
        watchEpisode: Number.isSafeInteger(item.watchEpisode) && item.watchEpisode > 0 ? item.watchEpisode : undefined,
        language: item.language === "vf" ? "vf" : item.language === "vo" ? "vo" : "vostfr",
        updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
        position: typeof item.position === "number" && item.position >= 0 ? item.position : undefined,
        duration: typeof item.duration === "number" && item.duration > 0 ? item.duration : undefined,
      };
    }
  }

  // Positions par épisode. Les anciennes entrées n'en avaient pas : une
  // progression qui porte une position est convertie au passage, sinon la
  // reprise des épisodes déjà commencés serait perdue.
  const positions: Record<string, EpisodePosition> = {};
  if (value.positions && typeof value.positions === "object") {
    for (const [key, raw] of Object.entries(value.positions)) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Partial<EpisodePosition>;
      if (typeof item.position !== "number" || !(item.position > 0)) continue;
      positions[key] = {
        completed: episodeCompleted(item),
        position: item.position,
        duration: typeof item.duration === "number" && item.duration > 0 ? item.duration : undefined,
        language: item.language === "vf" ? "vf" : item.language === "vostfr" ? "vostfr" : item.language === "vo" ? "vo" : undefined,
        updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
      };
    }
  }
  for (const [animeId, entry] of Object.entries(progress)) {
    if (typeof entry.position !== "number" || !(entry.position > 0)) continue;
    const key = episodeKey(animeId, entry.season, entry.episode);
    if (!positions[key]) {
      positions[key] = {
        position: entry.position,
        duration: entry.duration,
        language: entry.language,
        updatedAt: entry.updatedAt,
      };
    }
  }

  return { watchlist, progress, positions };
}

function readStorage(scope: string = lastScope): Library {
  if (typeof window === "undefined") return { watchlist: [], progress: {}, positions: {} };
  if (scope === ANON_SCOPE) return { watchlist: [], progress: {}, positions: {} };
  try {
    const raw = window.localStorage.getItem(scopedKey(scope));
    if (!raw) return { watchlist: [], progress: {}, positions: {} };
    return sanitize(JSON.parse(raw));
  } catch {
    return { watchlist: [], progress: {}, positions: {} };
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function commit(next: Library) {
  cache = next;
  snapshot = JSON.stringify(next);
  // Rien n'est écrit pour un visiteur anonyme : pas de reprise hors connexion.
  if (lastScope !== ANON_SCOPE) {
    try {
      window.localStorage.setItem(scopedKey(lastScope), snapshot);
    } catch {
      /* quota / mode privé : on garde au moins l'état mémoire */
    }
  }
  emit();
}

function current(): Library {
  return JSON.parse(getSnapshot()) as Library;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!storageBound && typeof window !== "undefined") {
    storageBound = true;
    window.addEventListener("storage", (event) => {
      if (lastScope === ANON_SCOPE || event.key !== scopedKey(lastScope)) return;
      cache = readStorage(lastScope);
      snapshot = JSON.stringify(cache);
      emit();
    });
    window.addEventListener("animevision:auth-changed", (event) => {
      const detail = (event as CustomEvent<{ userId?: string | null }>).detail;
      cloudSyncEnabled = Boolean(detail?.userId);
      if (cloudSyncEnabled) {
        syncForScope(lastScope);
        return;
      }
      // Déconnexion : le store devient celui du visiteur anonyme, sinon les
      // reprises du compte restent visibles et s'effacent mutuellement.
      pendingPushes.clear();
      if (pushTimer !== null) {
        window.clearTimeout(pushTimer);
        pushTimer = null;
      }
      cache = readStorage(ANON_SCOPE);
      snapshot = JSON.stringify(cache);
      lastScope = ANON_SCOPE;
      cloudSyncEnabled = false;
      emit();
    });
    window.addEventListener("pagehide", () => flushProgressPushes(true));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushProgressPushes(true);
    });
    window.addEventListener("focus", () => syncForScope(lastScope));
    window.addEventListener("online", () => syncForScope(lastScope));
    window.setTimeout(() => syncForScope(lastScope), 0);
  }
  return () => {
    listeners.delete(listener);
  };
}

/** Bascule le store local sur un compte (ou sur le visiteur anonyme si null). */
export function setLibraryScope(userId: string | null, bootstrap?: ProgressBootstrap): void {
  const scope = userId ?? ANON_SCOPE;
  if (scope !== lastScope) {
    pendingPushes.clear();
    if (pushTimer !== null) { window.clearTimeout(pushTimer); pushTimer = null; }
    lastScope = scope;
    cache = readStorage(scope);
    snapshot = JSON.stringify(cache);
    cloudSyncEnabled = false;
    syncedScopes.delete(scope);
    emit();
  }
  if (scope === ANON_SCOPE) return;
  if (bootstrap) {
    syncedScopes.add(scope);
    mergeCloudProgress(scope, bootstrap);
  } else syncForScope(scope);
}

export function getSnapshot(): string {
  if (cache === null) {
    cache = readStorage();
    snapshot = JSON.stringify(cache);
  }
  return snapshot;
}

export function getServerSnapshot(): string {
  return EMPTY_SNAPSHOT;
}

export function toggleWatchlist(animeId: string): boolean {
  const library = current();
  const alreadySaved = library.watchlist.includes(animeId);
  commit({
    ...library,
    watchlist: alreadySaved
      ? library.watchlist.filter((item) => item !== animeId)
      : [animeId, ...library.watchlist],
  });
  return !alreadySaved;
}

/** Enregistre l'épisode en cours de lecture (les iframes externes ne partagent pas la position). */
export function saveEpisode(
  animeId: string,
  season: string,
  seasonName: string,
  episode: number,
  language: "vostfr" | "vf" | "vo" = "vostfr",
  watchEpisode: number = episode,
  legacyEpisode?: number,
): void {
  const library = current();
  const previous = library.progress[animeId];
  if (
    previous &&
    previous.season === season &&
    previous.episode === episode &&
    previous.watchEpisode === watchEpisode &&
    previous.language === language &&
    Date.now() - previous.updatedAt < 60_000
  ) {
    return;
  }

  // La position de l'épisode est CONSERVÉE : `saveEpisode` est rappelé à chaque
  // changement de langue ou de source, et recréait une entrée sans position —
  // c'était la cause du « ça revient au début ». Elle vit désormais à part
  // (`positions`), clé par épisode.
  const key = episodeKey(animeId, season, episode);
  const oldPosition = previous?.season === season && previous.episode === legacyEpisode && legacyEpisode !== undefined
    ? library.positions[episodeKey(animeId, season, legacyEpisode)] : undefined;
  const known = library.positions[key] ?? oldPosition;
  commit({
    ...library,
    positions: oldPosition && !library.positions[key] ? { ...library.positions, [key]: oldPosition } : library.positions,
    progress: {
      ...library.progress,
      [animeId]: { season, seasonName, episode, watchEpisode, language, updatedAt: Date.now(), position: known?.position, duration: known?.duration },
    },
  });
  pushProgress(animeId, current().progress[animeId]!);
}

/**
 * Mémorise la position de lecture d'UN ÉPISODE (en secondes).
 *
 * Appelée toutes les ~15 s par le lecteur, et à chaque changement d'épisode ou
 * de source. Écrite dans la table `positions` (clé par épisode), elle survit
 * aux changements de langue et de source, qui réécrivent l'entrée de fiche.
 */
export function savePosition(
  animeId: string,
  position: number,
  duration?: number,
  season?: string,
  episode?: number,
  language?: "vostfr" | "vf" | "vo",
): void {
  const library = current();
  const entry = library.progress[animeId];
  // L'épisode en cours vient du lecteur ; à défaut, de l'entrée de fiche.
  const seasonSlug = season ?? entry?.season;
  const episodeNumber = episode ?? entry?.episode;
  if (!seasonSlug || !episodeNumber) return;
  const seconds = Math.max(0, Math.floor(position));
  // Rien de réellement lu : on ne crée pas d'entrée (sinon les reprises
  // fantômes se multiplient).
  if (seconds < 5) return;
  const key = episodeKey(animeId, seasonSlug, episodeNumber);
  const previous = library.positions[key];
  const total = typeof duration === "number" && Number.isFinite(duration) && duration > 0
    ? Math.floor(duration)
    : previous?.duration;
  const samePosition = previous && Math.abs(previous.position - seconds) < 2;
  const sameDuration = previous && (!total || Math.abs((previous.duration ?? 0) - total) < 2);
  const completed = episodeCompleted(previous) || episodeCompleted({ position: seconds, duration: total });
  if (samePosition && sameDuration && completed === previous.completed) return;
  const next: EpisodePosition = {
    completed,
    position: seconds,
    duration: total,
    language: language ?? previous?.language ?? entry?.language,
    updatedAt: Date.now(),
  };
  commit({ ...library, positions: { ...library.positions, [key]: next } });
  // Le cloud ne connaît qu'une progression par fiche : on lui envoie la
  // position de l'épisode en cours, avec sa langue.
  if (entry) pushProgress(animeId, { ...entry, position: next.position, duration: next.duration });
}

/** Position enregistrée pour un épisode, ou `undefined`. */
export function getEpisodePosition(animeId: string, season: string, episode: number): EpisodePosition | undefined {
  return current().positions[episodeKey(animeId, season, episode)];
}

export function removeProgress(animeId: string): void {
  const library = current();
  if (!library.progress[animeId]) return;
  cancelProgressPush(animeId);
  const progress = { ...library.progress };
  delete progress[animeId];
  commit({ ...library, progress });
  void fetch("/api/bibliotheque/progress", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifiantAnime: animeId }),
  }).catch(() => undefined);
}

export function useLibrary() {
  const value = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const library = useMemo(() => JSON.parse(value) as Library, [value]);

  return {
    watchlist: library.watchlist,
    progress: library.progress,
    /** Positions par épisode (`episodeKey`) : la reprise ne dépend plus de la fiche. */
    positions: library.positions,
    isSaved: (animeId: string) => library.watchlist.includes(animeId),
    toggle: toggleWatchlist,
    saveEpisode,
    savePosition,
    clear: removeProgress,
  };
}
