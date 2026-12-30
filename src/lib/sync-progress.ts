import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";

export type SyncEventSource = "sync" | "catalogue" | "mangas" | "calendar";
export type SyncEventAction =
  | "start"
  | "step"
  | "add"
  | "update"
  | "remove"
  | "info"
  | "warning"
  | "error"
  | "done";

export type SyncEvent = {
  id: string;
  at: string;
  source: SyncEventSource;
  action: SyncEventAction;
  title?: string;
  detail?: string;
};

export type SyncProgressState = {
  running: boolean;
  target: string | null;
  startedAt: string | null;
  updatedAt: string | null;
  finishedAt: string | null;
  step: string | null;
  events: SyncEvent[];
  counts: Record<string, number>;
  result?: unknown;
};

const PROGRESS_ID = "sync-progress";
type ProgressDoc = SyncProgressState & { _id: string };
const MAX_EVENTS = 400;
const SAVE_DELAY = 350;
const COUNTED_ACTIONS: ReadonlySet<SyncEventAction> = new Set(["add", "update", "remove"]);

type Memory = {
  state?: SyncProgressState;
  seq: number;
  saveTimer?: ReturnType<typeof setTimeout>;
  saving?: Promise<void>;
  dirty?: boolean;
};

declare global {
  // eslint-disable-next-line no-var
  var __cornflixSyncProgress: Memory | undefined;
}

function memory(): Memory {
  if (!globalThis.__cornflixSyncProgress) {
    globalThis.__cornflixSyncProgress = { seq: 0 };
  }
  return globalThis.__cornflixSyncProgress;
}

function nowIso(): string {
  return new Date().toISOString();
}

function cloneState(state: SyncProgressState): SyncProgressState {
  return {
    ...state,
    events: state.events.map((event) => ({ ...event })),
    counts: { ...state.counts },
  };
}

async function flushProgress(): Promise<void> {
  const mem = memory();
  const state = mem.state;
  if (!state) return;
  if (mem.saving) {
    mem.dirty = true;
    await mem.saving;
    return;
  }
  mem.dirty = false;
  const snapshot = cloneState(state);
  mem.saving = (async () => {
    try {
      const db = await getDb();
      await scopedCollection<ProgressDoc>(db, COLLECTIONS.accueil, KINDS.veille).updateOne(
        { _id: PROGRESS_ID },
        { $set: snapshot },
        { upsert: true },
      );
    } catch {
      // Le journal en mémoire reste disponible pour l'interface.
    } finally {
      mem.saving = undefined;
      if (mem.dirty) scheduleSave();
    }
  })();
  await mem.saving;
}

function scheduleSave(): void {
  const mem = memory();
  mem.dirty = true;
  if (mem.saveTimer) return;
  mem.saveTimer = setTimeout(() => {
    mem.saveTimer = undefined;
    void flushProgress();
  }, SAVE_DELAY);
  mem.saveTimer.unref?.();
}

function pushEvent(input: Omit<SyncEvent, "id" | "at"> & { at?: string }): void {
  const mem = memory();
  const state = mem.state;
  if (!state?.running) return;
  const at = input.at ?? nowIso();
  state.events.push({
    id: `${at}-${++mem.seq}`,
    at,
    source: input.source,
    action: input.action,
    title: input.title,
    detail: input.detail,
  });
  if (state.events.length > MAX_EVENTS) {
    state.events.splice(0, state.events.length - MAX_EVENTS);
  }
  state.updatedAt = at;
  scheduleSave();
}

/** Ajoute une ligne au journal de la synchronisation active. */
export function syncEvent(input: Omit<SyncEvent, "id" | "at"> & { at?: string }): void {
  const mem = memory();
  const state = mem.state;
  if (!state?.running) return;
  if (COUNTED_ACTIONS.has(input.action)) {
    const key = `${input.source}.${input.action}`;
    state.counts[key] = (state.counts[key] ?? 0) + 1;
  }
  pushEvent(input);
}

/** Change l'étape en cours et l'ajoute au journal. */
export function syncStep(source: SyncEventSource, step: string): void {
  const mem = memory();
  const state = mem.state;
  if (!state?.running) return;
  state.step = step;
  pushEvent({ source, action: "step", title: step });
}

/**
 * Journalise une liste de titres sans saturer le flux : tous les compteurs
 * sont exacts, seules les premières lignes (puis un récapitulatif) sont gardées.
 */
export function logSyncTitles(
  source: SyncEventSource,
  action: "add" | "update" | "remove",
  items: Array<{ title: string; detail?: string }>,
  options: { limit?: number; moreLabel?: string } = {},
): void {
  const mem = memory();
  const state = mem.state;
  if (!state?.running || items.length === 0) return;
  const key = `${source}.${action}`;
  state.counts[key] = (state.counts[key] ?? 0) + items.length;
  const limit = Math.max(1, options.limit ?? 120);
  for (const item of items.slice(0, limit)) {
    pushEvent({ source, action, title: item.title, detail: item.detail });
  }
  if (items.length > limit) {
    pushEvent({
      source,
      action: "info",
      detail: `+${items.length - limit} autre${items.length - limit > 1 ? "s" : ""} ${options.moreLabel ?? "titre(s)"} (journal limité à ${limit} lignes).`,
    });
  }
}

export async function beginSyncProgress(target: string): Promise<void> {
  const mem = memory();
  mem.seq = 0;
  const at = nowIso();
  mem.state = {
    running: true,
    target,
    startedAt: at,
    updatedAt: at,
    finishedAt: null,
    step: "Préparation de la synchronisation",
    events: [],
    counts: {},
  };
  pushEvent({ source: "sync", action: "start", detail: `Cible : ${target}` });
  if (mem.saveTimer) {
    clearTimeout(mem.saveTimer);
    mem.saveTimer = undefined;
  }
  await flushProgress();
}

export async function finishSyncProgress(result: unknown): Promise<void> {
  const mem = memory();
  const state = mem.state;
  if (!state) return;
  state.result = result;
  state.finishedAt = nowIso();
  const partial = Boolean(result && typeof result === "object" && "errors" in result && Array.isArray(result.errors) && result.errors.length);
  state.step = partial ? "Synchronisation terminée avec avertissements" : "Synchronisation terminée";
  state.updatedAt = state.finishedAt;
  pushEvent({ source: "sync", action: partial ? "warning" : "done", title: state.step, at: state.finishedAt });
  state.running = false;
  if (mem.saveTimer) {
    clearTimeout(mem.saveTimer);
    mem.saveTimer = undefined;
  }
  await flushProgress();
}

export async function failSyncProgress(message = "Synchronisation impossible."): Promise<void> {
  const mem = memory();
  const state = mem.state;
  if (!state) return;
  state.running = false;
  state.finishedAt = nowIso();
  state.step = "Synchronisation interrompue";
  state.updatedAt = state.finishedAt;
  state.events.push({
    id: `${state.finishedAt}-${++mem.seq}`,
    at: state.finishedAt,
    source: "sync",
    action: "error",
    title: message,
  });
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
  if (mem.saveTimer) {
    clearTimeout(mem.saveTimer);
    mem.saveTimer = undefined;
  }
  await flushProgress();
}

function isState(value: unknown): value is SyncProgressState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SyncProgressState>;
  return typeof candidate.running === "boolean" && Array.isArray(candidate.events) && typeof candidate.counts === "object";
}

/** État courant en mémoire (ou dernier journal enregistré après redémarrage). */
export async function getSyncProgress(): Promise<SyncProgressState | null> {
  const mem = memory();
  if (mem.state) return cloneState(mem.state);
  try {
    const db = await getDb();
    const doc = await scopedCollection<ProgressDoc>(db, COLLECTIONS.accueil, KINDS.veille).findOne({ _id: PROGRESS_ID });
    if (!doc) return null;
    const { _id: _ignored, ...state } = doc;
    if (!isState(state)) return null;
    // Un journal resté « en cours » après un redémarrage ne doit pas bloquer l'interface.
    if (state.running) {
      const updated = state.updatedAt ? Date.parse(state.updatedAt) : 0;
      if (!Number.isFinite(updated) || Date.now() - updated > 30_000) {
        state.running = false;
        state.step = "Synchronisation interrompue";
        state.finishedAt = state.finishedAt ?? state.updatedAt;
        state.events.push({
          id: `${nowIso()}-interrupted`,
          at: nowIso(),
          source: "sync",
          action: "warning",
          title: "Synchronisation interrompue",
          detail: "Le serveur a redémarré pendant l’opération.",
        });
        if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
      }
    }
    return state;
  } catch {
    return null;
  }
}
