// A numeric slug prefix is the TMDB identifier of the catalogue entry.
export function compatibleDessinSlug(slug, tmdbId) {
  const match = /^(\d+)-/.exec(slug);
  return !match || !(tmdbId > 0) || Number(match[1]) === tmdbId;
}

// Refuse a redirect to another title, season or episode, even when titles match.
export function sameDessinPage(requested, actual) {
  try {
    const expected = new URL(requested);
    const arrived = new URL(actual);
    if (expected.hostname.replace(/^www\./, '') !== arrived.hostname.replace(/^www\./, '')) return false;
    if (arrived.protocol !== 'https:') return false;
    const parts = url => url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const a = parts(expected);
    const b = parts(arrived);
    if (a.length !== b.length || a[0] !== b[0]) return false;
    const id = slug => /^(\d+)-/.exec(slug)?.[1];
    const sameTitle = a[1] === b[1] || (id(a[1]) && id(a[1]) === id(b[1]));
    return Boolean(sameTitle && a.slice(2).every((part, i) => part === b[i + 2]));
  } catch {
    return false;
  }
}
