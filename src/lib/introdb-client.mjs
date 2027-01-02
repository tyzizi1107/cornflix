// TheIntroDB's public API is intended for player-side lookups, not bulk
// server scraping. Keep the primary request in the browser.
export const THEINTRODB_URL = "https://api.theintrodb.org/v4/media";
/** Privilégie un identifiant valide, y compris les métadonnées locales. */
export function firstImdbId(...values) {
  return values.find(value => typeof value === "string" && /^tt\d+$/.test(value.trim()))?.trim() ?? null;
}

export const emptySegments = () => ({ intro: null, outro: null, recap: null, noIntro: false, noOutro: false });
export const hasSegments = (value) => Boolean(value && (value.intro || value.outro || value.recap || value.noIntro || value.noOutro));

function millisecondsRange(segment, credits = false) {
  if (!segment || typeof segment !== "object") return null;
  const start = segment.start_ms === null && !credits ? 0 : segment.start_ms;
  const end = segment.end_ms;
  if (!Number.isFinite(start) || start < 0) return null;
  if (credits && end === null && start > 0) return { start: start / 1000, end: null };
  if (!Number.isFinite(end) || end <= start) return null;
  return { start: start / 1000, end: end / 1000 };
}

export function normalizeTheIntroDB(raw) {
  const segments = (name, credits = false) => Array.isArray(raw?.[name])
    ? raw[name].map((segment) => millisecondsRange(segment, credits)).filter(Boolean).sort((a, b) => a.start - b.start)
    : [];
  const intro = segments("intro")[0] ?? null;
  const outro = segments("credits", true)[0] ?? null;
  return {
    intro, outro, recap: segments("recap")[0] ?? null,
    noIntro: !intro && Array.isArray(raw?.intro) && raw.intro.some((s) => s?.end_ms === 0),
    noOutro: !outro && Array.isArray(raw?.credits) && raw.credits.some((s) => s?.end_ms === 0),
  };
}

export function mergeIntroSegments(primary, fallback) {
  const first = primary ?? emptySegments();
  const second = fallback ?? emptySegments();
  return {
    intro: first.intro ?? (first.noIntro ? null : second.intro),
    outro: first.outro ?? (first.noOutro ? null : second.outro),
    recap: first.recap ?? second.recap,
    noIntro: !first.intro && (first.noIntro || (!second.intro && second.noIntro)),
    noOutro: !first.outro && (first.noOutro || (!second.outro && second.noOutro)),
  };
}

export async function fetchPreferredIntroSegments({ tmdbId = null, imdbId = null, isMovie = false,
  season = 1, episode = 1, fallbackEpisode = undefined, durationSeconds = null, signal = undefined, onPrimary = undefined, fetcher = fetch }) {
  const imdb = firstImdbId(imdbId);
  const tmdb = Number.isInteger(tmdbId) && tmdbId > 0 ? tmdbId : null;
  if (!isMovie && (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1)) return emptySegments();
  // Les identifiants TMDB des films et des séries peuvent se recouper.
  const coords = new URLSearchParams({ type: isMovie ? "movie" : "tv" });
  if (!isMovie) { coords.set("season", String(season)); coords.set("episode", String(episode)); }
  if (Number.isFinite(durationSeconds) && durationSeconds > 0) coords.set("duration_ms", String(Math.round(durationSeconds * 1000)));
  const request = async (url, timeoutMs = 4500) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    return fetcher(url, { headers: { Accept: "application/json" }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  };
  let primary = null;
  if (tmdb || imdb) {
    try {
      const params = new URLSearchParams(coords);
      if (tmdb) params.set("tmdb_id", String(tmdb));
      else params.set("imdb_id", imdb);
      let response = await request(`${THEINTRODB_URL}?${params}`);
      // An unresolved TMDB identity may still have a valid IMDb mapping.
      if (tmdb && imdb && (response.status === 404 || response.status === 400 || response.status >= 500)) {
        const error = await response.json().catch(() => null);
        const mappingError = /(?:resolve|mapping|mapped)/i.test(error?.error ?? "");
        if (mappingError || (response.status === 404 && (!error?.code || error.code === "media_not_found" || error.code === "episode_not_found"))) {
          params.delete("tmdb_id"); params.set("imdb_id", imdb);
          response = await request(`${THEINTRODB_URL}?${params}`);
        }
      }
      if (response.ok) {
        const body = await response.json();
        if (!body?.type || body.type === (isMovie ? "movie" : "tv")) primary = normalizeTheIntroDB(body);
      }
    } catch { /* Fall back to the secondary provider. */ }
  }
  if (primary && !signal?.aborted) onPrimary?.(primary);
  if (signal?.aborted || (!imdb && !tmdb) || (primary && (primary.intro || primary.noIntro) && (primary.outro || primary.noOutro) && primary.recap)) return primary ?? emptySegments();
  try {
    // Si la fiche n'a que TMDB (notamment après un nouvel import), notre API
    // tente de retrouver l'identifiant IMDb avant d'interroger IntroDB.app.
    const params = new URLSearchParams(imdb ? { imdb } : { tmdb: String(tmdb) });
    if (isMovie) params.set("movie", "1");
    else {
      params.set("season", String(season));
      // IntroDB.app numérote les épisodes dans la saison (1, 2, …), pas en
      // absolu comme TMDB pour certaines séries (One Piece S23E1 = 1156).
      const fallback = Number.isInteger(fallbackEpisode) && fallbackEpisode >= 1 ? fallbackEpisode : episode;
      params.set("episode", String(fallback));
    }
    const response = await request(`/api/introdb?${params}`, imdb ? 4500 : 7500);
    if (response.ok) return mergeIntroSegments(primary, await response.json());
  } catch { /* Keep available primary data. */ }
  return primary ?? emptySegments();
}
