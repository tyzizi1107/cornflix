/**
 * Cache de disponibilité des sources.
 *
 * Interroger les providers coûte plusieurs secondes : on ne peut donc pas le
 * faire pour chaque fiche d'une liste. Ce cache retient, avec un TTL, ce que
 * l'on sait déjà :
 *  - `unknown` : jamais testé (rien à cacher au catalogue) ;
 *  - `available` : au moins un flux a été résolu ;
 *  - `empty` : vérifié, aucun flux (la fiche/l'épisode est masqué).
 *
 * Il est alimenté par `/api/streams` (à chaque lecture réelle), par le
 * préchauffage de `/api/availability` et par des lots bornés de vérification
 * (nouveautés / arrière-plan). Stockage mémoire du process, plus une copie
 * disque optionnelle pour survivre à un redémarrage en développement.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

export type AvailabilityStatus = "available" | "empty";

type AvailabilityEntry = {
  status: AvailabilityStatus;
  at: number;
  /** Nombre de flux trouvés (0 pour `empty`). */
  count: number;
  providers?: string[];
  /** Vrai si au moins un flux résolu propose 720p ou mieux. */
  hd?: boolean;
};

const STORE_KEY = "av_stream_availability";
/** Un épisode vide est re-testé plus souvent qu'une fiche qui marche. */
const TTL_AVAILABLE_MS = 6 * 60 * 60_000;
/**
 * Un « vide » est provisoire : les sources FR tombent et reviennent sans
 * prévenir. On le re-teste au bout de 20 minutes au lieu de masquer un animé
 * qui marche pendant 2 h.
 */
const TTL_EMPTY_MS = 20 * 60_000;
const MAX_ENTRIES = 5_000;

const store = new Map<string, AvailabilityEntry>();
let diskLoaded = false;
let diskWriteTimer: NodeJS.Timeout | null = null;

function storePath(): string | null {
  if (process.env.AVAILABILITY_STORE === "off") return null;
  return path.join(process.cwd(), ".cache", `${STORE_KEY}.json`);
}

function ttlFor(status: AvailabilityStatus): number {
  return status === "available" ? TTL_AVAILABLE_MS : TTL_EMPTY_MS;
}

async function loadFromDisk(): Promise<void> {
  if (diskLoaded) return;
  diskLoaded = true;
  const file = storePath();
  if (!file) return;
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Record<string, AvailabilityEntry>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry.at !== "number") continue;
      if (now - entry.at > ttlFor(entry.status)) continue;
      store.set(key, entry);
    }
  } catch {
    // Pas de fichier (premier lancement) ou illisible : on repart à vide.
  }
}

function scheduleDiskWrite(): void {
  if (diskWriteTimer) return;
  diskWriteTimer = setTimeout(() => {
    diskWriteTimer = null;
    const file = storePath();
    if (!file) return;
    const payload = JSON.stringify(Object.fromEntries(store));
    fs.mkdir(path.dirname(file), { recursive: true })
      .then(() => fs.writeFile(file, payload, "utf8"))
      .catch(() => undefined);
  }, 2_000);
  // Ne bloque pas l'arrêt du process.
  diskWriteTimer.unref?.();
}

/** Clé d'une fiche : `tv-123` ; d'un épisode : `tv-123/s2e5`. */
export function availabilityKey(id: string, season?: number | null, episode?: number | null): string {
  if (season === null || season === undefined) return id;
  const ep = episode === null || episode === undefined ? 1 : episode;
  return `${id}/s${season}e${ep}`;
}

export async function getAvailability(key: string): Promise<AvailabilityStatus | null> {
  await loadFromDisk();
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > ttlFor(entry.status)) {
    store.delete(key);
    return null;
  }
  return entry.status;
}

function availabilityEntrySync(key: string): AvailabilityEntry | null {
  const entry = store.get(key);
  if (!entry) return null;
  return Date.now() - entry.at > ttlFor(entry.status) ? null : entry;
}

export async function getAvailabilityEntry(key: string): Promise<AvailabilityEntry | null> {
  await loadFromDisk();
  return availabilityEntrySync(key);
}

/**
 * Les fiches du catalogue portent un numéro public (`/anime/299`) mais leurs
 * flux sont mémorisés sous l'identifiant interne (`movie-1260649`). On résout
 * les numéros en interne pour que le masquage s'applique aux deux formes.
 */
let numeroAliases: Map<string, string> | null = null;
let numeroAliasesAt = 0;
let numeroAliasesPending: Promise<Map<string, string>> | null = null;

async function numeroAliasMap(): Promise<Map<string, string>> {
  if (numeroAliases && Date.now() - numeroAliasesAt < 5 * 60_000) return numeroAliases;
  if (numeroAliasesPending) return numeroAliasesPending;
  numeroAliasesPending = (async () => {
    try {
      const { catalogueCollection } = await import("./catalogue-db");
      const docs = await (await catalogueCollection())
        .find({ numero: { $gt: 0 } }, { projection: { _id: 0, id: 1, numero: 1 } })
        .toArray();
      const map = new Map<string, string>();
      for (const doc of docs) {
        const numero = Number((doc as { numero?: unknown }).numero);
        const id = typeof (doc as { id?: unknown }).id === "string" ? (doc as { id: string }).id : "";
        if (numero > 0 && id) map.set(String(numero), id);
      }
      numeroAliases = map;
      numeroAliasesAt = Date.now();
      return map;
    } catch {
      return new Map<string, string>();
    } finally {
      numeroAliasesPending = null;
    }
  })();
  return numeroAliasesPending;
}

/** Entrée de disponibilité d'un identifiant public ou interne. */
export async function getAvailabilityEntryForId(id: string): Promise<AvailabilityEntry | null> {
  const direct = await getAvailabilityEntry(id);
  if (direct || !/^\d{1,9}$/.test(id)) return direct;
  const alias = (await numeroAliasMap()).get(id);
  return alias ? getAvailabilityEntry(alias) : null;
}

export async function setAvailability(
  key: string,
  status: AvailabilityStatus,
  count = 0,
  providers?: string[],
  hd?: boolean,
): Promise<void> {
  await loadFromDisk();
  if (store.size >= MAX_ENTRIES) {
    // Purge des plus anciennes entrées avant d'ajouter.
    const sorted = [...store.entries()].sort((a, b) => a[1].at - b[1].at);
    for (const [oldKey] of sorted.slice(0, Math.ceil(MAX_ENTRIES / 10))) store.delete(oldKey);
  }
  const existing = store.get(key);
  const nextHd = status === "available" ? Boolean(hd) || Boolean(existing?.status === "available" && existing.hd) : false;
  store.set(key, {
    status, at: Date.now(), count,
    ...(providers && providers.length > 0 ? { providers } : {}),
    ...(status === "available" ? { hd: nextHd } : {}),
  });
  scheduleDiskWrite();
}

/** Identifiants dont les flux résolus contiennent réellement une qualité HD (720p+). */
export async function hdIds(ids: string[]): Promise<Set<string>> {
  await loadFromDisk();
  const hd = new Set<string>();
  if (ids.length === 0) return hd;
  const aliases = ids.some((id) => /^\d{1,9}$/.test(id)) ? await numeroAliasMap() : null;
  for (const id of ids) {
    const keys = [id];
    const alias = aliases?.get(id);
    if (alias && alias !== id) keys.push(alias);
    if (keys.some((key) => {
      const entry = availabilityEntrySync(key);
      return entry?.status === "available" && entry.hd === true;
    })) hd.add(id);
  }
  return hd;
}

/** Fiches connues comme vérifiées sans flux — jamais proposées au catalogue. */
export async function hiddenIds(ids: string[]): Promise<Set<string>> {
  await loadFromDisk();
  const hidden = new Set<string>();
  const aliases = ids.some((id) => /^\d{1,9}$/.test(id)) ? await numeroAliasMap() : null;
  for (const id of ids) {
    const keys = [id];
    const alias = aliases?.get(id);
    if (alias && alias !== id) keys.push(alias);
    for (const key of keys) {
      // Lecture synchrone : des milliers d'`await` à la suite formaient une
      // chaîne trop profonde pour le suivi de développement de Next.
      const entry = availabilityEntrySync(key);
      // Un épisode sans flux (ex. un épisode spécial) ne doit pas faire
      // disparaître l'anime de la recherche : seule la fiche elle-même compte.
      if (entry?.status === "empty") {
        hidden.add(id);
        break;
      }
    }
  }
  return hidden;
}

/** Vrai si l'épisode a été vérifié sans flux (masqué dans les listes). */
export async function isEpisodeHidden(id: string, season: number, episode: number): Promise<boolean> {
  return (await getAvailability(availabilityKey(id, season, episode))) === "empty";
}

export async function clearAvailability(): Promise<void> {
  store.clear();
  const file = storePath();
  if (file) await fs.rm(file, { force: true }).catch(() => undefined);
}
