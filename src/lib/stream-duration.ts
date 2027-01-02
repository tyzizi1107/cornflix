/** Durée d'une playlist complète : un master ou une playlist live n'est pas une preuve. */
export function playlistVodDuration(text?: string | null): number | undefined {
  if (!text || !/^#EXTM3U/m.test(text) || !/^#EXT-X-ENDLIST\s*$/m.test(text) || /^#EXT-X-STREAM-INF:/m.test(text)) return undefined;
  const segments = [...text.matchAll(/^#EXTINF:([\d.]+)(?:,|\s|$)/gm)].map(match => Number(match[1]));
  if (!segments.length || segments.some(value => !Number.isFinite(value) || value <= 0)) return undefined;
  return segments.reduce((sum, duration) => sum + duration, 0);
}

/** Refuse les extraits manifestes sans exiger une durée identique à TMDB.
 * Les découpages différents et véritables épisodes courts restent acceptés. */
export function isIncompleteDuration(
  mediaSeconds: number | null | undefined,
  expectedSeconds?: number | null,
  startAt?: number | null,
  clipDuration?: number | null,
): boolean {
  const hasMediaDuration = typeof mediaSeconds === "number" && Number.isFinite(mediaSeconds) && mediaSeconds > 0;
  const hasClipDuration = typeof clipDuration === "number" && Number.isFinite(clipDuration) && clipDuration > 0;
  if (!hasMediaDuration && !hasClipDuration) return false;
  const offset = Number.isFinite(startAt) ? Math.max(0, startAt!) : 0;
  const remaining = hasMediaDuration ? Math.max(0, mediaSeconds! - offset) : Infinity;
  const duration = Math.min(remaining, hasClipDuration ? clipDuration! : Infinity);
  // Marge importante pour les double-épisodes TMDB, montages et épisodes spéciaux.
  const expected = typeof expectedSeconds === "number" && Number.isFinite(expectedSeconds) && expectedSeconds > 0 ? expectedSeconds : null;
  const minimum = expected ? Math.min(600, expected * 0.3) : 25;
  return duration < minimum;
}
