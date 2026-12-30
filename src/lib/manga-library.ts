"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { ProgressBootstrap } from "./library";
import { mergeResumeProgress } from "./resume-progress-merge.mjs";
import {
  mangaProgressDepuisApi,
  mangaProgressVersApi,
  parseMangaProgressEntry,
  type MangaProgressEntry,
} from "./manga-progress";

type MangaLibrary = {
  progress: Record<string, MangaProgressEntry>;
};

const STORAGE_KEY = "animevision.manga-library.v1";
/** Le visiteur anonyme n'a pas de reprise de lecture : comme pour les vidéos. */
const ANON_SCOPE = "anon";
let lastScope = ANON_SCOPE;

function scopedKey(scope: string): string {
  return `${STORAGE_KEY}:${scope}`;
}

const EMPTY: MangaLibrary = { progress: {} };
const EMPTY_SNAPSHOT = JSON.stringify(EMPTY);

let cache: MangaLibrary | null = null;
let snapshot = EMPTY_SNAPSHOT;
const listeners = new Set<() => void>();
let storageBound = false;
let cloudSyncEnabled = false;
let cloudSyncInFlight = false;
const syncedScopes = new Set<string>();
const pushTimers = new Map<string, number>();

function sanitize(raw: unknown): MangaLibrary {
  const empty: MangaLibrary = { progress: {} };
  if (!raw || typeof raw !== "object") return empty;
  const value = raw as Partial<MangaLibrary>;
  const progress: Record<string, MangaProgressEntry> = {};
  if (value.progress && typeof value.progress === "object") {
    for (const [slug, entry] of Object.entries(value.progress)) {
      const parsed = parseMangaProgressEntry(slug, entry);
      if (parsed) progress[slug] = parsed;
    }
  }
  return { progress };
}

function readStorage(scope: string = lastScope): MangaLibrary {
  if (typeof window === "undefined" || scope === ANON_SCOPE) return { progress: {} };
  try {
    const raw = window.localStorage.getItem(scopedKey(scope));
    if (!raw) return { progress: {} };
    return sanitize(JSON.parse(raw));
  } catch {
    return { progress: {} };
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function commit(next: MangaLibrary) {
  cache = next;
  snapshot = JSON.stringify(next);
  if (lastScope !== ANON_SCOPE) {
    try {
      window.localStorage.setItem(scopedKey(lastScope), snapshot);
    } catch {
      /* quota / mode privé : on garde au moins l'état mémoire */
    }
  }
  emit();
}

function current(): MangaLibrary {
  return JSON.parse(getSnapshot()) as MangaLibrary;
}

function pushMangaProgress(entry: MangaProgressEntry, keepalive = false) {
  if (!cloudSyncEnabled || lastScope === ANON_SCOPE) return;
  void fetch("/api/bibliotheque/mangas", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      identifiantManga: entry.slug,
      progression: mangaProgressVersApi(entry),
    }),
    keepalive,
  }).then((response) => {
    if (response.status === 401) cloudSyncEnabled = false;
  }).catch(() => undefined);
}

function cancelPendingPush(slug: string) {
  const timer = pushTimers.get(slug);
  if (timer === undefined) return;
  window.clearTimeout(timer);
  pushTimers.delete(slug);
}

function flushPendingPushes(keepalive = false) {
  for (const slug of [...pushTimers.keys()]) {
    const timer = pushTimers.get(slug);
    if (timer !== undefined) window.clearTimeout(timer);
    pushTimers.delete(slug);
    const entry = current().progress[slug];
    if (entry) pushMangaProgress(entry, keepalive);
  }
}

function schedulePush(slug: string, immediate: boolean) {
  if (!cloudSyncEnabled || lastScope === ANON_SCOPE) return;
  cancelPendingPush(slug);
  const send = () => {
    pushTimers.delete(slug);
    const entry = current().progress[slug];
    if (entry) pushMangaProgress(entry);
  };
  if (immediate) {
    send();
    return;
  }
  const timer = window.setTimeout(send, 700);
  pushTimers.set(slug, timer);
}

function syncForScope(scope: string): void {
  if (scope === ANON_SCOPE || syncedScopes.has(scope)) return;
  syncedScopes.add(scope);
  void syncFromCloud(scope);
}

async function syncFromCloud(scope: string = lastScope) {
  if (scope === ANON_SCOPE || cloudSyncInFlight || typeof window === "undefined") return;
  cloudSyncInFlight = true;
  try {
    const response = await fetch("/api/bibliotheque/mangas", { cache: "no-store" });
    if (scope !== lastScope) return;
    if (response.status === 401) {
      cloudSyncEnabled = false;
      return;
    }
    if (!response.ok) return;
    if (scope !== lastScope || scope === ANON_SCOPE) return;
    const data = await response.json() as ProgressBootstrap;
    if (scope === lastScope) mergeCloudProgress(scope, data);
  } catch {
    /* La progression locale reste disponible hors ligne. */
  } finally {
    cloudSyncInFlight = false;
  }
}

function mergeCloudProgress(scope: string, data: ProgressBootstrap) {
  if (scope !== lastScope || scope === ANON_SCOPE) return;
  cloudSyncEnabled = true;
    const remote = mangaProgressDepuisApi(data.progression);
    const clearedAt = data.progressionSupprimeeLe && typeof data.progressionSupprimeeLe === "object"
      ? Object.fromEntries(
          Object.entries(data.progressionSupprimeeLe).filter(
            (entry): entry is [string, number] => typeof entry[1] === "number",
          ),
        )
      : {};
    const local = current();
    const { merged, pending } = mergeResumeProgress(local.progress, remote, clearedAt);
    for (const [, entry] of pending) pushMangaProgress(entry);
    if (JSON.stringify(merged) !== JSON.stringify(local.progress)) commit({ progress: merged });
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
    window.addEventListener("focus", () => syncForScope(lastScope));
    window.addEventListener("online", () => syncForScope(lastScope));
    window.addEventListener("pagehide", () => flushPendingPushes(true));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushPendingPushes(true);
    });
    window.setTimeout(() => syncForScope(lastScope), 0);
  }
  return () => {
    listeners.delete(listener);
  };
}

/** Bascule le store manga sur un compte (ou sur le visiteur anonyme si null). */
export function setMangaLibraryScope(userId: string | null, bootstrap?: ProgressBootstrap): void {
  const scope = userId ?? ANON_SCOPE;
  if (scope !== lastScope) {
    for (const timer of pushTimers.values()) window.clearTimeout(timer);
    pushTimers.clear();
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

/**
 * Enregistre le chapitre/page en cours de lecture. La progression est écrite
 * immédiatement en local, puis synchronisée avec le compte connecté.
 */
export function saveMangaProgress(entry: Omit<MangaProgressEntry, "updatedAt">): void {
  if (lastScope === ANON_SCOPE) return;
  const page = typeof entry.page === "number" && entry.page >= 1
    ? Math.floor(entry.page)
    : undefined;
  const pageCount = typeof entry.pageCount === "number" && entry.pageCount >= 1
    ? Math.floor(entry.pageCount)
    : undefined;
  const library = current();
  const previous = library.progress[entry.slug];
  if (
    previous &&
    previous.chapter === entry.chapter &&
    previous.page === page &&
    previous.pageCount === pageCount &&
    previous.variant === entry.variant &&
    previous.lang === entry.lang
  ) {
    return;
  }
  const immediate = !previous
    || previous.chapter !== entry.chapter
    || previous.variant !== entry.variant
    || previous.lang !== entry.lang;
  const next: MangaProgressEntry = {
    slug: entry.slug,
    chapter: entry.chapter,
    page,
    pageCount,
    variant: entry.variant,
    lang: entry.lang,
    updatedAt: Date.now(),
  };
  commit({
    ...library,
    progress: { ...library.progress, [entry.slug]: next },
  });
  schedulePush(entry.slug, immediate);
}

export function removeMangaProgress(slug: string): void {
  const library = current();
  if (!library.progress[slug]) return;
  cancelPendingPush(slug);
  const progress = { ...library.progress };
  delete progress[slug];
  commit({ ...library, progress });
  if (lastScope === ANON_SCOPE) return;
  void fetch("/api/bibliotheque/mangas", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifiantManga: slug }),
  }).catch(() => undefined);
}

export function useMangaProgress() {
  const value = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const library = useMemo(() => JSON.parse(value) as MangaLibrary, [value]);
  return {
    progress: library.progress,
    save: saveMangaProgress,
    clear: removeMangaProgress,
  };
}
