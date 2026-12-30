/** Les dates d'activité viennent de la source, pas de l'enrichissement TMDB. */
export function activityTimestamp(value, now=Date.now()) {
  const time = value instanceof Date ? value.getTime() : typeof value === 'string' && value.trim() ? Date.parse(value) : NaN;
  return Number.isFinite(time) && time>0 && time<=now ? time : 0;
}
export function latestActivity(values, now=Date.now()) {
  const time=Math.max(0,...values.map(value=>activityTimestamp(value,now)));
  return time ? new Date(time).toISOString() : null;
}
export function sortCatalogueRecency(entries, now=Date.now()) {
  return [...entries].sort((a,b)=>activityTimestamp(b.sourceUpdated,now)-activityTimestamp(a.sourceUpdated,now)||String(a.id).localeCompare(String(b.id)));
}
export function recentCatalogueEntries(entries, limit, now=Date.now()) {
  return sortCatalogueRecency(entries.filter(entry=>activityTimestamp(entry.sourceUpdated,now)>0),now).slice(0,limit);
}
