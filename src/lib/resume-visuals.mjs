/** Résout le numéro affiché dans une saison. Certains anciens lecteurs ont
 * sauvegardé le numéro absolu depuis le premier épisode de la série. */
export function resumeEpisodeNumber(episodes, requested, season, counts = []) {
  if (!Number.isSafeInteger(requested) || requested < 1) return null;
  if (episodes.some(ep => Number(ep.episode_number) === requested)) return requested;
  // Certaines saisons commencent à 77, 161, … et non à 1. Les anciennes
  // progressions pouvaient enregistrer le rang relatif de l'épisode.
  const first = Math.min(...episodes.map(ep => Number(ep.episode_number)));
  if (Number.isSafeInteger(first) && first > 1) {
    const absolute = first + requested - 1;
    return episodes.some(ep => Number(ep.episode_number) === absolute) ? absolute : null;
  }
  if (!Number.isInteger(season) || season < 2 || !episodes.some(ep => Number(ep.episode_number) === 1)) return null;
  let offset = 0;
  for (let i = 1; i < season; i++) {
    const count = counts.find(row => Number(row.season_number) === i)?.episode_count;
    if (!Number.isSafeInteger(count) || count < 1) return null;
    offset += count;
  }
  const relative = requested - offset;
  return relative > 0 && episodes.some(ep => Number(ep.episode_number) === relative) ? relative : null;
}

/** Numéro absolu (URL de reprise anime), calculé avec les mêmes décomptes que le lecteur. */
export function resumeAbsoluteEpisodeNumber(episodes, number, season, counts = []) {
  if (!Number.isSafeInteger(number) || !episodes.some(ep => Number(ep.episode_number) === number)) return null;
  if (season === 1 || Math.min(...episodes.map(ep => Number(ep.episode_number))) > 1) return number;
  if (!Number.isInteger(season) || season < 1) return null;
  let offset = 0;
  for (let i = 1; i < season; i++) {
    const count = counts.find(row => Number(row.season_number) === i)?.episode_count;
    if (!Number.isSafeInteger(count) || count < 1) return null;
    offset += count;
  }
  return offset + number;
}

/** Même résolution pour la liste réellement utilisée par le lecteur. */
export function resumeCatalogueEpisodeNumber(episodes, requested) {
  if (!Number.isSafeInteger(requested) || requested < 1) return null;
  const exact = episodes.find(ep => ep.number === requested);
  if (exact) return exact.number;
  const absolute = episodes.find(ep => ep.absoluteNumber === requested);
  if (absolute) return absolute.number;
  return resumeEpisodeNumber(episodes.map(ep => ({ episode_number: ep.number })), requested, 1);
}

/** Le film n'a pas d'épisode distinct : son image horizontale est le repli.
 * Ne jamais afficher une affiche portrait qui a été copiée dans banniere. */
export function resumeFilmBackdrop(backdrop, poster) {
  if (!backdrop || backdrop === poster) return null;
  const tmdbFile = url => /^https?:\/\/image\.tmdb\.org\/t\/p\/[^/]+\/(.+?)(?:\?.*)?$/.exec(url ?? '')?.[1];
  const image = tmdbFile(backdrop);
  return image && image === tmdbFile(poster) ? null : backdrop;
}
