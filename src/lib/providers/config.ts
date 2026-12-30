/**
 * Configuration des sources de lecture, réglable depuis `/admin/providers`.
 *
 * Deux niveaux, dans cet ordre :
 *
 *   1. **Le code** — `PROVIDERS` dans `index.ts` : une source existe parce
 *      qu'un fichier de provider la définit. L'administration ne peut pas en
 *      inventer une.
 *   2. **La base** — collection `sources` : par provider, l'état activé /
 *      désactivé, l'URL du site, et les gabarits d'URL de ses lecteurs.
 *
 * Le code reste donc la vérité sur *ce qui est lu*, et la base sur *comment on
 * l'appelle* : c'est ce qui permet de changer un domaine mort sans redéployer.
 *
 * Le cache mémoire est de 30 s : une modification dans l'administration prend
 * effet sans redémarrer le serveur, mais les lectures en cours ne relisent pas
 * Mongo à chaque requête (une recherche de flux en déclenche plusieurs).
 */

import type { WithId } from "mongodb";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

/** Document `sources` : un par provider. */
export type ProviderConfigDoc = {
  /** Identifiant du provider (`lumioo`, `webflix`, …). */
  provider: string;
  enabled: boolean;
  /** Domaine de base du site source (change quand le domaine meurt). */
  site?: string;
  /** Gabarits d'URL des lecteurs du site, par identifiant de source. */
  templates?: Record<string, string>;
  /** Hôte annexe (bibliothèque HLS, CDN…). */
  nebule?: string;
  /**
   * Lecteurs activés du site (`source3`, `source6`…). `undefined` = les défauts
   * du code. C'est ce qui distingue « je désactive une source » de « je n'ai
   * jamais touché à ce provider ».
   */
  enabledSources?: string[];
  /**
   * Source retirée depuis le centre de contrôle : elle n'est plus interrogée
   * et n'apparaît plus dans le sélecteur, mais reste restaurable.
   */
  retired?: boolean;
  retiredAt?: Date | null;
  retiredBy?: string | null;
  updatedAt?: Date;
  updatedBy?: string;
};

export type ProviderConfig = {
  provider: string;
  enabled: boolean;
  site?: string;
  templates?: Record<string, string>;
  nebule?: string;
  enabledSources?: string[];
  retired: boolean;
  retiredAt?: string | null;
  retiredBy?: string | null;
  updatedAt?: string | null;
};

function toConfig(doc: ProviderConfigDoc): ProviderConfig {
  return {
    provider: doc.provider,
    enabled: doc.enabled !== false,
    site: doc.site || undefined,
    templates: doc.templates ?? undefined,
    nebule: doc.nebule || undefined,
    enabledSources: Array.isArray(doc.enabledSources) ? doc.enabledSources : undefined,
    retired: doc.retired === true,
    retiredAt: doc.retiredAt ? new Date(doc.retiredAt).toISOString() : null,
    retiredBy: typeof doc.retiredBy === "string" ? doc.retiredBy : null,
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : null,
  };
}

const CACHE_MS = 30_000;
let cache: { at: number; configs: Map<string, ProviderConfig> } | null = null;

/** Toutes les configurations enregistrées, indexées par provider. */
export async function getProviderConfigs(force = false): Promise<Map<string, ProviderConfig>> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.configs;
  try {
    const db = await getDb();
    const docs = await scopedCollection<ProviderConfigDoc>(db, COLLECTIONS.accueil, KINDS.source).find({}).toArray();
    const configs = new Map<string, ProviderConfig>();
    for (const doc of docs as Array<WithId<ProviderConfigDoc>>) {
      if (doc.provider) configs.set(doc.provider, toConfig(doc));
    }
    cache = { at: Date.now(), configs };
    return configs;
  } catch (error) {
    // Mongo injoignable : on garde les valeurs par défaut du code plutôt que
    // de faire échouer toutes les lectures.
    console.error("[sources] lecture de la configuration impossible:", (error as Error).message);
    return cache?.configs ?? new Map();
  }
}

/** Configuration d'un provider (`null` = jamais réglé : défauts du code). */
export async function getProviderConfig(provider: string): Promise<ProviderConfig | null> {
  const configs = await getProviderConfigs();
  return configs.get(provider) ?? null;
}

/** Enregistre (ou remplace) la configuration d'un provider. */
export async function saveProviderConfig(
  provider: string,
  patch: Partial<Omit<ProviderConfigDoc, "provider">>,
  updatedBy?: string,
): Promise<ProviderConfig> {
  const db = await getDb();
  const now = new Date();
  const existing = await scopedCollection<ProviderConfigDoc>(db, COLLECTIONS.accueil, KINDS.source).findOne({ provider });
  const next: ProviderConfigDoc = {
    provider,
    enabled: patch.enabled ?? existing?.enabled ?? true,
    site: patch.site !== undefined ? patch.site : existing?.site,
    templates: patch.templates !== undefined ? patch.templates : existing?.templates,
    nebule: patch.nebule !== undefined ? patch.nebule : existing?.nebule,
    enabledSources: patch.enabledSources !== undefined ? patch.enabledSources : existing?.enabledSources,
    retired: patch.retired !== undefined ? patch.retired === true : existing?.retired === true,
    retiredAt: patch.retiredAt !== undefined
      ? patch.retiredAt
      : patch.retired === true
        ? (existing?.retired ? existing.retiredAt ?? now : now)
        : patch.retired === false
          ? null
          : existing?.retiredAt ?? null,
    retiredBy: patch.retiredBy !== undefined
      ? patch.retiredBy
      : patch.retired === true
        ? (existing?.retiredBy ?? updatedBy ?? null)
        : patch.retired === false
          ? null
          : existing?.retiredBy ?? null,
    updatedAt: now,
    updatedBy,
  };
  await scopedCollection<ProviderConfigDoc>(db, COLLECTIONS.accueil, KINDS.source).updateOne(
    { provider },
    { $set: next },
    { upsert: true },
  );
  cache = null;
  return toConfig(next);
}

/** Oublie le cache (après une écriture, ou pour un test). */
export function clearProviderConfigCache(): void {
  cache = null;
}
