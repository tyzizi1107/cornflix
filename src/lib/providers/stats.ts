/**
 * Compteurs d'usage des sources de lecture.
 *
 * Chaque fois qu'un provider est réellement interrogé, on note s'il a répondu
 * et combien de flux il a rapportés. Les compteurs vivent uniquement en
 * mémoire du serveur (plus de collection MongoDB), donc repartent de zéro à
 * chaque redémarrage.
 */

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

declare global {
  // eslint-disable-next-line no-var
  var __cornProviderStats: Map<string, ProviderStats> | undefined;
}

function memory(): Map<string, ProviderStats> {
  globalThis.__cornProviderStats ??= new Map();
  return globalThis.__cornProviderStats;
}

function emptyStats(provider: string): ProviderStats {
  return {
    provider,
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

function latestIso(existing: string | null, stamp: number): string | null {
  const incoming = new Date(stamp).toISOString();
  if (!existing) return incoming;
  return Date.parse(incoming) > Date.parse(existing) ? incoming : existing;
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
  const stats = memory();
  const entry = stats.get(provider) ?? emptyStats(provider);
  const now = Date.now();
  entry.attempts += 1;
  entry.lastAttemptAt = latestIso(entry.lastAttemptAt, now);
  if (!outcome.answered) {
    entry.failures += 1;
    if (outcome.streams > 0) {
      entry.successes += 1;
      entry.streams += outcome.streams;
      entry.lastSuccessAt = latestIso(entry.lastSuccessAt, now);
    }
  } else {
    entry.answered += 1;
    if (outcome.streams > 0) {
      entry.successes += 1;
      entry.streams += outcome.streams;
      entry.lastSuccessAt = latestIso(entry.lastSuccessAt, now);
    } else {
      entry.empty += 1;
    }
  }
  stats.set(provider, entry);
}

/** Plus rien à écrire en base : conservé pour les appelants existants. */
export async function flushProviderStats(): Promise<void> {
  // Compteurs en mémoire uniquement.
}

/** Tous les compteurs connus, indexés par identifiant de provider. */
export async function getAllProviderStats(): Promise<Map<string, ProviderStats>> {
  const result = new Map<string, ProviderStats>();
  for (const [provider, entry] of memory()) {
    result.set(provider, { ...entry });
  }
  return result;
}
