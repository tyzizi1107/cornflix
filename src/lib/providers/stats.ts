/**
 * Compteurs d'usage des sources de lecture.
 *
 * Chaque fois qu'un provider est réellement interrogé par `/api/streams`, on
 * note s'il a répondu et combien de flux il a rapportés. L'administration s'en
 * sert pour repérer les sources « qui n'ont jamais servi » ou qui ne marchent
 * plus, avant de les retirer.
 *
 * Les incréments sont agrégés en mémoire puis écrits par lots dans Mongo
 * (collection `sourceStats`) pour ne pas ajouter une écriture à chaque
 * recherche de flux.
 */

import type { AnyBulkWriteOperation } from "mongodb";
import { COLLECTIONS } from "@/lib/mongodb";

export type ProviderStats = {
  provider: string;
  /** Nombre de fois où la source a été interrogée. */
  attempts: number;
  /** Nombre de réponses complètes (hors timeout / erreur réseau). */
  answered: number;
  /** Nombre de recherches ayant rapporté au moins un flux résolu. */
  successes: number;
  /** Nombre total de flux résolus servis par la source. */
  streams: number;
  /** Recherches terminées sans aucun flux ni erreur (souvent : rien à jouer). */
  empty: number;
  /** Timeouts ou erreurs réseau. */
  failures: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
};

type StatsDelta = {
  attempts: number;
  answered: number;
  successes: number;
  streams: number;
  empty: number;
  failures: number;
  lastAttemptAt: number | null;
  lastSuccessAt: number | null;
};

type StatsMemory = {
  pending: Map<string, StatsDelta>;
  timer: NodeJS.Timeout | null;
  flushing: Promise<void> | null;
};

declare global {
  // eslint-disable-next-line no-var
  var __cornProviderStats: StatsMemory | undefined;
}

function memory(): StatsMemory {
  globalThis.__cornProviderStats ??= { pending: new Map(), timer: null, flushing: null };
  return globalThis.__cornProviderStats;
}

function emptyDelta(): StatsDelta {
  return {
    attempts: 0,
    answered: 0,
    successes: 0,
    streams: 0,
    empty: 0,
    failures: 0,
    lastAttemptAt: null,
    lastSuccessAt: null,
  };
}

/**
 * Enregistre une interrogation de provider. `answered` = false quand le budget
 * a expiré ou qu'une erreur réseau est survenue ; `streams` = flux résolus.
 */
export function recordProviderAttempt(
  provider: string,
  outcome: { answered: boolean; streams: number },
): void {
  if (!provider) return;
  const mem = memory();
  const delta = mem.pending.get(provider) ?? emptyDelta();
  const now = Date.now();
  delta.attempts += 1;
  delta.lastAttemptAt = Math.max(delta.lastAttemptAt ?? 0, now);
  if (!outcome.answered) {
    delta.failures += 1;
    if (outcome.streams > 0) {
      delta.successes += 1;
      delta.streams += outcome.streams;
      delta.lastSuccessAt = Math.max(delta.lastSuccessAt ?? 0, now);
    }
  } else {
    delta.answered += 1;
    if (outcome.streams > 0) {
      delta.successes += 1;
      delta.streams += outcome.streams;
      delta.lastSuccessAt = Math.max(delta.lastSuccessAt ?? 0, now);
    } else {
      delta.empty += 1;
    }
  }
  mem.pending.set(provider, delta);
  if (!mem.timer) {
    mem.timer = setTimeout(() => {
      mem.timer = null;
      void flushProviderStats();
    }, 4_000);
    mem.timer.unref?.();
  }
}

/** Écrit les compteurs en attente dans Mongo (silencieux si la base manque). */
export async function flushProviderStats(): Promise<void> {
  const mem = memory();
  if (mem.flushing) return mem.flushing;
  if (mem.pending.size === 0) return;
  const batch = new Map(mem.pending);
  mem.pending.clear();
  mem.flushing = (async () => {
    try {
      const { getDb } = await import("@/lib/mongodb");
      const db = await getDb();
      const collection = db.collection<Record<string, unknown>>(COLLECTIONS.sourceStats);
      const ops = [...batch.entries()].map(([provider, delta]) => {
        const inc: Record<string, number> = {
          attempts: delta.attempts,
          answered: delta.answered,
          successes: delta.successes,
          streams: delta.streams,
          empty: delta.empty,
          failures: delta.failures,
        };
        const max: Record<string, Date> = {};
        if (delta.lastAttemptAt) max.lastAttemptAt = new Date(delta.lastAttemptAt);
        if (delta.lastSuccessAt) max.lastSuccessAt = new Date(delta.lastSuccessAt);
        return {
          updateOne: {
            filter: { provider },
            update: {
              $setOnInsert: { provider },
              $inc: inc,
              ...(Object.keys(max).length ? { $max: max } : {}),
              $set: { updatedAt: new Date() },
            },
            upsert: true,
          },
        };
      });
      if (ops.length) await collection.bulkWrite(ops as unknown as AnyBulkWriteOperation<Record<string, unknown>>[], { ordered: false });
    } catch {
      // Base indisponible : on remet les compteurs en attente pour la suite.
      for (const [provider, delta] of batch) {
        const current = mem.pending.get(provider) ?? emptyDelta();
        current.attempts += delta.attempts;
        current.answered += delta.answered;
        current.successes += delta.successes;
        current.streams += delta.streams;
        current.empty += delta.empty;
        current.failures += delta.failures;
        current.lastAttemptAt = Math.max(current.lastAttemptAt ?? 0, delta.lastAttemptAt ?? 0) || null;
        current.lastSuccessAt = Math.max(current.lastSuccessAt ?? 0, delta.lastSuccessAt ?? 0) || null;
        mem.pending.set(provider, current);
      }
    } finally {
      mem.flushing = null;
    }
  })();
  await mem.flushing;
}

/** Tous les compteurs connus, indexés par identifiant de provider. */
export async function getAllProviderStats(): Promise<Map<string, ProviderStats>> {
  await flushProviderStats();
  const result = new Map<string, ProviderStats>();
  try {
    const { getDb } = await import("@/lib/mongodb");
    const db = await getDb();
    const docs = await db.collection<Record<string, unknown>>(COLLECTIONS.sourceStats).find({}).toArray();
    for (const doc of docs) {
      const provider = typeof doc.provider === "string" ? doc.provider : "";
      if (!provider) continue;
      result.set(provider, toStats(provider, doc));
    }
  } catch {
    // Sans Mongo, on rend au moins les compteurs en mémoire.
  }
  // Compteurs encore en attente (flush échoué ou pas encore déclenché).
  for (const [provider, delta] of memory().pending) {
    const existing = result.get(provider) ?? toStats(provider, {});
    result.set(provider, {
      ...existing,
      attempts: existing.attempts + delta.attempts,
      answered: existing.answered + delta.answered,
      successes: existing.successes + delta.successes,
      streams: existing.streams + delta.streams,
      empty: existing.empty + delta.empty,
      failures: existing.failures + delta.failures,
      lastAttemptAt: latestIso(existing.lastAttemptAt, delta.lastAttemptAt),
      lastSuccessAt: latestIso(existing.lastSuccessAt, delta.lastSuccessAt),
    });
  }
  return result;
}

function toStats(provider: string, doc: Record<string, unknown>): ProviderStats {
  const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  const iso = (value: unknown) => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(String(value));
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  };
  return {
    provider,
    attempts: num(doc.attempts),
    answered: num(doc.answered),
    successes: num(doc.successes),
    streams: num(doc.streams),
    empty: num(doc.empty),
    failures: num(doc.failures),
    lastAttemptAt: iso(doc.lastAttemptAt),
    lastSuccessAt: iso(doc.lastSuccessAt),
  };
}

function latestIso(existing: string | null, stamp: number | null): string | null {
  if (!stamp) return existing;
  const incoming = new Date(stamp).toISOString();
  if (!existing) return incoming;
  return Date.parse(incoming) > Date.parse(existing) ? incoming : existing;
}
