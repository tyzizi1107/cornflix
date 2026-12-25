/**
 * Vérification proactive de la disponibilité des fiches.
 *
 * Une fiche n'est jamais proposée sans avoir été vérifiée : les nouvelles
 * fiches (accueil, plan Miaw, catalogue récemment mis à jour) passent par
 * `getStreams`, qui alimente le cache `availability`. Les lots sont bornés et
 * mutualisés pour ne pas lancer des centaines de scrapers depuis une page.
 */

import { getAvailabilityEntry, getAvailabilityEntryForId, type AvailabilityStatus } from "./availability";

export type AvailabilityCheckStatus = AvailabilityStatus | "unknown";
export type AvailabilityCheckOptions = {
  force?: boolean;
  concurrency?: number;
  timeoutMs?: number;
  /** Au-delà, on ne démarre plus de nouvelle vérification (les autres restent à faire). */
  deadlineMs?: number;
};

type QueueState = {
  queue: string[];
  queued: Set<string>;
  active: number;
  limit: number;
};

const MAX_QUEUE = 120;
const DEFAULT_CONCURRENCY = 3;
const CHECK_TIMEOUT_MS = 45_000;
/** Évite qu'une fiche introuvable (ou en erreur réseau) soit rescrapée à chaque visite. */
const UNKNOWN_RETRY_MS = 2 * 60_000;
const inflight = new Map<string, Promise<AvailabilityCheckStatus>>();
const lastAttempt = new Map<string, number>();

const host = globalThis as typeof globalThis & {
  __cornAvailabilityQueue?: QueueState;
};

function queueState(): QueueState {
  host.__cornAvailabilityQueue ??= { queue: [], queued: new Set(), active: 0, limit: 1 };
  return host.__cornAvailabilityQueue;
}

function normalizeIds(ids: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id || id.length > 180 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Vérifie une fiche (ou un épisode) et met à jour le cache de disponibilité. */
export async function checkAvailabilityId(
  rawId: string,
  options: AvailabilityCheckOptions = {},
): Promise<AvailabilityCheckStatus> {
  const id = rawId.trim();
  if (!id) return "unknown";
  const force = options.force === true;
  if (!force) {
    const known = await getAvailabilityEntryForId(id);
    if (known) return known.status;
  }
  const key = `${force ? "force:" : ""}${id}`;
  const ongoing = inflight.get(key);
  if (ongoing) return ongoing;
  if (!force) {
    const attempted = lastAttempt.get(id) ?? 0;
    if (Date.now() - attempted < UNKNOWN_RETRY_MS) return "unknown";
  }
  if (lastAttempt.size > 5_000) lastAttempt.clear();

  const task = (async (): Promise<AvailabilityCheckStatus> => {
    try {
      lastAttempt.set(id, Date.now());
      const { getStreams } = await import("./providers");
      const response = await withTimeout(
        getStreams({ id, season: 1, episode: 1, force }),
        options.timeoutMs ?? CHECK_TIMEOUT_MS,
        null,
      );
      if (!response) return "unknown";
      if (response.streams.length > 0) return "available";
      const after = (await getAvailabilityEntryForId(id)) ?? (await getAvailabilityEntry(response.id));
      return after?.status ?? "unknown";
    } catch {
      return "unknown";
    }
  })().finally(() => inflight.delete(key));

  inflight.set(key, task);
  return task;
}

/** Vérifie un lot borné et renvoie le statut de chaque identifiant. */
export async function verifyAvailability(
  ids: string[],
  options: AvailabilityCheckOptions = {},
): Promise<Map<string, AvailabilityCheckStatus>> {
  const list = normalizeIds(ids);
  const results = new Map<string, AvailabilityCheckStatus>();
  if (list.length === 0) return results;
  const concurrency = Math.max(1, Math.min(8, Math.floor(options.concurrency ?? DEFAULT_CONCURRENCY)));
  const startedAt = Date.now();
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, list.length) }, async () => {
    while (cursor < list.length) {
      if (options.deadlineMs && Date.now() - startedAt >= options.deadlineMs) break;
      const id = list[cursor++]!;
      results.set(id, await checkAvailabilityId(id, options));
    }
  });
  await Promise.all(workers);
  return results;
}

async function pumpQueue(): Promise<void> {
  const state = queueState();
  while (state.active < state.limit && state.queue.length > 0) {
    const id = state.queue.shift()!;
    state.queued.delete(id);
    state.active += 1;
    void checkAvailabilityId(id)
      .catch(() => "unknown")
      .finally(() => {
        state.active -= 1;
        void pumpQueue();
      });
  }
}

/**
 * Met des fiches en file de vérification en arrière-plan. Les fiches déjà
 * connues (disponibles ou vides dans le TTL) sont écartées sans appel réseau.
 */
export function scheduleAvailabilityChecks(ids: string[], options: { limit?: number } = {}): void {
  const state = queueState();
  const budget = Math.max(1, Math.min(MAX_QUEUE, Math.floor(options.limit ?? 40)));
  let scheduled = 0;
  for (const id of normalizeIds(ids)) {
    if (scheduled >= budget || state.queue.length >= MAX_QUEUE) break;
    if (state.queued.has(id)) continue;
    state.queued.add(id);
    state.queue.push(id);
    scheduled += 1;
  }
  if (state.queue.length > 0) void pumpQueue();
}

/**
 * Priorité aux fiches fraîchement ajoutées : accueil Miaw, tri `recent` du
 * plan et documents catalogue récemment mis à jour. Utilisé par la veille.
 */
export async function verifyFreshAvailability(
  options: AvailabilityCheckOptions & { limit?: number } = {},
): Promise<{ checked: number; available: number; empty: number; unknown: number }> {
  const candidates: string[] = [];
  const add = (id: unknown) => {
    if (typeof id === "string" && id.trim()) candidates.push(id.trim());
  };

  try {
    const { homeUpdates } = await import("./miaw-updates");
    const updates = await homeUpdates();
    for (const entry of updates.recent ?? []) add(entry.id);
  } catch { /* source indisponible */ }

  try {
    const { getDb, COLLECTIONS } = await import("./mongodb");
    const db = await getDb();
    const recentPlan = await db.collection(COLLECTIONS.miawPlan)
      .find({ sort: "recent" }, { projection: { _id: 0, id: 1 } })
      .sort({ rank: 1 })
      .limit(40)
      .toArray();
    for (const entry of recentPlan) add((entry as { id?: unknown }).id);

    const recentCatalogue = await db.collection(COLLECTIONS.catalogue)
      .find(
        { $or: [
          { createdAt: { $type: "date" } },
          { updatedAt: { $type: "date" } },
          { franimeUpdatedAt: { $type: "date" } },
          { franimeUpdatedAtVf: { $type: "date" } },
          { animeSamaUpdatedAt: { $type: "date" } },
        ] },
        { projection: { _id: 0, id: 1 } },
      )
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(40)
      .toArray();
    for (const entry of recentCatalogue) add((entry as { id?: unknown }).id);
  } catch { /* base indisponible */ }

  const unique = normalizeIds(candidates);
  const unknownIds: string[] = [];
  for (const id of unique) {
    if (!(await getAvailabilityEntryForId(id))) unknownIds.push(id);
  }
  const limit = Math.max(1, Math.min(40, Math.floor(options.limit ?? 6)));
  const selected = unknownIds.slice(0, limit);
  const statuses = selected.length > 0
    ? await verifyAvailability(selected, {
        force: options.force,
        concurrency: options.concurrency ?? DEFAULT_CONCURRENCY,
        timeoutMs: options.timeoutMs,
      })
    : new Map<string, AvailabilityCheckStatus>();
  // Le reste part en file en arrière-plan pour les fiches moins prioritaires.
  if (unknownIds.length > selected.length) scheduleAvailabilityChecks(unknownIds.slice(selected.length), { limit: 12 });
  const values = [...statuses.values()];
  return {
    checked: values.length,
    available: values.filter((status) => status === "available").length,
    empty: values.filter((status) => status === "empty").length,
    unknown: values.filter((status) => status === "unknown").length,
  };
}
