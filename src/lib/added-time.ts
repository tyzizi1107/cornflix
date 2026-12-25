/**
 * Horodatages « ajoutés récemment » : les dates et heures publiées par Miaw
 * sont légèrement décalées de façon stable pour ne pas exposer la source.
 */

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mélange reproductible sur une période donnée (sans conserver l'ordre Miaw). */
export function seededShuffle<T>(items: T[], seedText: string): T[] {
  const out = [...items];
  const random = seededRandom(stableHash(seedText));
  for (let index = out.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [out[index], out[target]] = [out[target]!, out[index]!];
  }
  if (out.length > 2 && out.every((item, index) => item === items[index])) {
    out.push(out.shift()!);
  }
  return out;
}

/** Décale la date d'ajout de ± quelques heures, de façon stable par fiche et par jour. */
export function maskedAddedTimestamp(key: string, sourceMs: number): number {
  if (!Number.isFinite(sourceMs) || sourceMs <= 0) return sourceMs;
  const day = new Date(sourceMs).toISOString().slice(0, 10);
  const seed = stableHash(`${key}|${day}|timestamp`);
  const minutes = 17 + (seed % 328);
  const direction = seed & 0x100 ? 1 : -1;
  return sourceMs + direction * minutes * 60_000;
}

/** Change l'heure affichée (en restant le même jour) d'une entrée « Ajout au catalogue ». */
export function maskedAddedClock(key: string, time: string, day: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return time;
  const source = Number(match[1]) * 60 + Number(match[2]);
  if (!Number.isFinite(source)) return time;
  const seed = stableHash(`${key}|${day}|clock`);
  const amount = 13 + (seed % 143);
  const direction = seed & 0x100 ? 1 : -1;
  let masked = source + direction * amount;
  if (masked < 0 || masked >= 1440) masked = source - direction * amount;
  if (masked < 0 || masked >= 1440) masked = source >= 720 ? source - amount : source + amount;
  masked = Math.max(0, Math.min(1439, masked));
  if (masked === source) masked = (source + 23) % 1440;
  return `${String(Math.floor(masked / 60)).padStart(2, "0")}:${String(masked % 60).padStart(2, "0")}`;
}
