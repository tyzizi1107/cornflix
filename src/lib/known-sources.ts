/**
 * Sources de lecture connues du navigateur, avec leur numéro.
 *
 * Le serveur ne peut pas énumérer les flux d'une fiche sans l'interroger : le
 * panneau des préférences ne sait donc pas, à l'avance, quelles sources
 * existent. Le lecteur publie donc la liste numérotée qu'il vient d'afficher
 * (après chaque lecture) dans le stockage local, et les préférences la relisent.
 *
 * Rien n'est jamais envoyé au serveur : seuls les NUMÉROS et les clés de source
 * transitent, jamais un nom de site.
 */

const STORAGE_KEY = "animevision.known-sources.v1";

export type KnownSource = {
  /** Clé d'ordre (`vidzy`, `miaw:uqload`…). */
  key: string;
  /** Numéro affiché dans le lecteur, toutes langues confondues. */
  number: number;
  /** Langues où cette source a été vue. */
  languages: Array<"vf" | "vostfr">;
  /** Meilleure qualité vue (`1080p`…), `null` si inconnue. */
  quality: string | null;
};

/** Lit la liste enregistrée (jamais d'exception : stockage absent ou vidé). */
export function readKnownSources(): KnownSource[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const item = entry as Partial<KnownSource>;
      if (typeof item.key !== "string" || !item.key) return [];
      return [{
        key: item.key,
        number: typeof item.number === "number" && item.number > 0 ? item.number : 0,
        languages: Array.isArray(item.languages)
          ? item.languages.filter((value): value is "vf" | "vostfr" => value === "vf" || value === "vostfr")
          : [],
        quality: typeof item.quality === "string" ? item.quality : null,
      }];
    }).sort((a, b) => a.number - b.number);
  } catch {
    return [];
  }
}

/**
 * Enregistre les sources vues à l'instant. Les entrées existantes sont
 * fusionnées : une source vue sur un autre épisode ne disparaît pas.
 */
export function rememberKnownSources(sources: KnownSource[]): void {
  if (typeof window === "undefined" || sources.length === 0) return;
  try {
    const merged = new Map<string, KnownSource>();
    for (const entry of readKnownSources()) merged.set(entry.key, entry);
    for (const entry of sources) {
      const previous = merged.get(entry.key);
      merged.set(entry.key, {
        key: entry.key,
        // Le numéro le plus PETIT vu : c'est celui que le lecteur affiche le
        // plus souvent (le premier flux de la liste).
        number: previous && previous.number > 0 ? Math.min(previous.number, entry.number) : entry.number,
        languages: [...new Set([...(previous?.languages ?? []), ...entry.languages])],
        quality: entry.quality ?? previous?.quality ?? null,
      });
    }
    const ordered = [...merged.values()].sort((a, b) => a.number - b.number).slice(0, 40);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ordered));
  } catch {
    // Stockage plein ou interdit (navigation privée) : sans effet sur la lecture.
  }
}
