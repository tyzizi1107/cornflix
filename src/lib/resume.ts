/**
 * Reprise de lecture, indépendante de la méthode d'intégration.
 *
 * Pourquoi ce module existe
 * -------------------------
 * La position était enregistrée dans `progress[animeId]` — **une seule entrée
 * par fiche**. Or changer de langue (`switchLanguage`) ou de source relance
 * l'effet de chargement, qui appelait `saveEpisode(...)` avec la NOUVELLE
 * langue : cette écriture réinitialisait l'entrée (sans `position`), et la
 * reprise repartait de zéro. La position était aussi effacée par toute
 * écriture d'épisode, puisque `ProgressEntry` n'en portait qu'une copie.
 *
 * Ici, la position vit dans une table à part, par **épisode** et non par
 * fiche : changer de langue ou de source ne touche plus à ce qui a été lu.
 *
 * Clés : identifiant de fiche + saison + épisode. La langue est mémorisée
 * avec la position, mais elle ne fait PAS partie de la clé : reprendre un
 * épisode en VOSTFR après l'avoir commencé en VF reprend au même endroit.
 */

/** Position retenue pour un épisode. */
export type EpisodePosition = {
  completed?: boolean;
  /** Secondes écoulées. */
  position: number;
  /** Durée totale en secondes, quand le lecteur la connaît. */
  duration?: number;
  /** Langue jouée au moment de l'enregistrement (information, pas une clé). */
  language?: "vf" | "vostfr" | "vo";
  /** Horodatage de la dernière écriture (ms). */
  updatedAt: number;
};

/** Clé stable d'un épisode : `tv-1396|saison-1|1`. */
export function episodeKey(animeId: string, season: string, episode: number): string {
  return `${animeId}|${season.replace(/\|/g, "-")}|${episode}`;
}

/**
 * Faut-il reprendre plus tard (et non au tout début) ?
 *
 * En dessous de `MIN_RESUME` secondes, l'épisode vient d'être ouvert : reprendre
 * n'aurait pas de sens. Au-delà de `NEAR_END`, la lecture est finie : on laisse
 * le lecteur démarrer l'épisode depuis le début (ou enchaîner) plutôt que de
 * le déposer sur le générique de fin.
 */
export const MIN_RESUME = 5;
export const NEAR_END = 10;

/**
 * Position de reprise à appliquer, `0` quand il ne faut pas reprendre.
 *
 * @param known      position enregistrée pour CET épisode
 * @param duration   durée connue (celle de l'enregistrement ou celle du flux)
 */
export function resumeTarget(known: EpisodePosition | undefined, duration?: number | null): number {
  if (!known || !Number.isFinite(known.position)) return 0;
  const position = Math.max(0, Math.floor(known.position));
  if (position < MIN_RESUME) return 0;
  const total = Number.isFinite(duration ?? NaN) && (duration ?? 0) > 0 ? (duration as number) : known.duration;
  // Fin de l'épisode : on ne reprend pas dessus. Sans durée connue, on reprend.
  if (total && total > 0 && position > total - NEAR_END) return 0;
  return position;
}

/** Un revisionnage ne doit pas retirer la coche. */
export function episodeCompleted(saved?: { completed?: boolean; position?: number; duration?: number }) {
  if (saved?.completed) return true;
  if (!saved?.duration || !saved.position) return false;
  return saved.position >= saved.duration * 0.9 || saved.duration - saved.position <= Math.min(60, saved.duration * 0.2);
}
