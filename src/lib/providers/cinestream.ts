/**
 * Cinestream (`cinestream.studio`) — films, séries et animés en VF.
 *
 * Chaîne (vérifiée en live) :
 *  1. `POST <supabase>/auth/v1/token?grant_type=password`
 *     → jeton d'accès (les flux sont réservés aux comptes : sans lui,
 *       `/api/extract-stream` répond 401 « Authentication required »).
 *  2. `GET /api/sources` → la liste des serveurs (`orion`, `nebula`, `ember`…)
 *     et leur extracteur (`orion-hls`, `ember-mp4`).
 *  3. `GET /api/server-health?tmdbId=…&type=tv&season=…&episode=…`
 *     → quels serveurs ont réellement cet épisode (`availableServers`).
 *  4. `GET /api/extract-stream?tmdbId=…&type=…&season=…&episode=…&source=…`
 *     → `{ hlsUrl, streamType, subtitles }`, où `hlsUrl` est une playlist
 *       `…/api/s/<jeton>` servie par le site lui-même (segments `/api/s/…`).
 *
 * Le site n'ouvre PAS ses flux aux visiteurs anonymes : les identifiants
 * viennent de l'environnement (`CINESTREAM_EMAIL`, `CINESTREAM_PASSWORD`),
 * jamais du code. Sans eux, le provider rend 0 flux sans casser les autres.
 */

import { BASE_HEADERS, fetchText, normalizeTitle, type ProviderContext, type ProviderStream } from "./types";

const SITE = "https://cinestream.studio";
/** Projet Supabase du site (clé publique lue dans sa page de connexion). */
const SUPABASE_URL = "https://hxzubynozjenksizoinm.supabase.co";
const SUPABASE_KEY = "sb_publishable_wDSte5Dla_ngulWa9aFllg_1OJ2nvZO";

/** Jeton partagé : une connexion par heure, pas une par épisode. */
let cached: { token: string; expiresAt: number } | null = null;

type CinestreamSource = { id?: string; name?: string; extractor?: string; priority?: number };
type CinestreamExtract = {
  success?: boolean;
  hlsUrl?: string;
  streamType?: string;
  source?: string;
  subtitles?: Array<{ lang?: string; label?: string; url?: string; language?: string }>;
  error?: string;
};

async function login(signal?: AbortSignal): Promise<string | null> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const email = process.env.CINESTREAM_EMAIL;
  const password = process.env.CINESTREAM_PASSWORD;
  if (!email || !password) return null;
  const response = await fetchText(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    timeoutMs: 12_000,
    signal,
    headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    redirect: "follow",
  });
  if (!response?.ok) {
    if (process.env.PROVIDER_DEBUG === "1") console.log("[cinestream] connexion refusée:", response?.status);
    return null;
  }
  try {
    const payload = JSON.parse(response.text) as { access_token?: string; expires_in?: number };
    if (!payload.access_token) return null;
    const lifetime = Number(payload.expires_in) > 0 ? Number(payload.expires_in) : 3600;
    cached = { token: payload.access_token, expiresAt: Date.now() + lifetime * 1000 };
    return cached.token;
  } catch {
    return null;
  }
}

/** Score de ressemblance entre le titre du site et ceux de la fiche TMDB. */
function scoreTitle(candidate: string, titles: string[]): number {
  const hay = normalizeTitle(candidate);
  if (!hay) return 0;
  let best = 0;
  for (const title of titles) {
    const needle = normalizeTitle(title);
    if (!needle) continue;
    if (hay === needle) best = Math.max(best, 100);
    else if (hay.startsWith(needle) || needle.startsWith(hay)) best = Math.max(best, 80);
    else if (hay.includes(needle) || needle.includes(hay)) best = Math.max(best, 60);
  }
  return best;
}

export async function extractCinestreamStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { tmdbId, mediaType, season, episode, titles, signal } = context;
  if (!tmdbId) return [];
  const token = await login(signal);
  if (!token) {
    if (process.env.PROVIDER_DEBUG === "1") console.log("[cinestream] pas d'identifiants (CINESTREAM_EMAIL / CINESTREAM_PASSWORD)");
    return [];
  }
  const auth = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  const type = mediaType === "movie" ? "movie" : "tv";

  // 1. Serveurs connus du site, dans l'ordre de priorité qu'il publie.
  const listed = await fetchText(`${SITE}/api/sources`, { timeoutMs: 10_000, signal, headers: auth, redirect: "follow" });
  let sources: CinestreamSource[] = [];
  try {
    const parsed = JSON.parse(listed?.text ?? "[]") as CinestreamSource[];
    if (Array.isArray(parsed)) sources = parsed;
  } catch {
    sources = [];
  }
  if (sources.length === 0) return [];

  // 2. Ceux qui ont vraiment cet épisode (le site le dit lui-même).
  const healthUrl = `${SITE}/api/server-health?tmdbId=${tmdbId}&type=${type}`
    + (type === "tv" ? `&season=${season ?? 1}&episode=${episode ?? 1}` : "");
  const health = await fetchText(healthUrl, { timeoutMs: 12_000, signal, headers: auth, redirect: "follow" });
  let available: Record<string, boolean> | null = null;
  try {
    const parsed = JSON.parse(health?.text ?? "{}") as { availableServers?: Record<string, boolean> };
    available = parsed.availableServers ?? null;
  } catch {
    available = null;
  }

  const ordered = [...sources]
    .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
    .filter((source) => source.id)
    .filter((source) => !available || available[source.id!] !== false);

  const streams: ProviderStream[] = [];
  // Le site limite le nombre d'extractions : trois serveurs suffisent pour
  // avoir une source qui répond, et on s'arrête dès qu'on a une VF.
  for (const source of ordered.slice(0, 3)) {
    if (signal.aborted || streams.length >= 3) break;
    const params = new URLSearchParams({ tmdbId: String(tmdbId), type, source: source.id! });
    if (type === "tv") {
      params.set("season", String(season ?? 1));
      params.set("episode", String(episode ?? 1));
    }
    const extract = await fetchText(`${SITE}/api/extract-stream?${params.toString()}`, {
      timeoutMs: 20_000,
      signal,
      headers: auth,
      redirect: "follow",
    });
    if (!extract?.ok) {
      if (process.env.PROVIDER_DEBUG === "1") console.log("[cinestream]", source.id, "→", extract?.status ?? "échec");
      continue;
    }
    let payload: CinestreamExtract;
    try {
      payload = JSON.parse(extract.text) as CinestreamExtract;
    } catch {
      continue;
    }
    // Le site répond 200 avec `success:false` quand son serveur n'a pas
    // l'épisode (« VidRock (Nebula): no stream found ») : rien à annoncer.
    if (!payload.success || !payload.hlsUrl) {
      if (process.env.PROVIDER_DEBUG === "1") console.log("[cinestream]", source.id, "→", payload.error ?? "sans flux");
      continue;
    }

    const subtitles = (payload.subtitles ?? [])
      .map((entry) => {
        const url = entry.url ?? "";
        if (!url) return null;
        const language = (entry.lang ?? entry.language ?? "fre").slice(0, 3).toLowerCase();
        return {
          language,
          label: entry.label ?? (language === "fre" || language === "fr" ? "Français" : language),
          url: url.startsWith("http") ? url : `${SITE}${url}`,
        };
      })
      .filter((entry): entry is { language: string; label: string; url: string } => entry !== null);

    // Le site n'expose pas la langue du flux : ses serveurs servent du
    // français (`MULTI`/`VF`), donc on annonce VF — c'est ce qu'on y regarde.
    // La playlist du site n'a pas d'extension `.m3u8` (`/api/s/<jeton>`) :
    // on l'annonce en HLS explicitement, sinon le résolveur ne la reconnaît
    // pas comme un média jouable et écarte la source.
    const absolute = payload.hlsUrl.startsWith("http") ? payload.hlsUrl : `${SITE}${payload.hlsUrl}`;
    streams.push({
      url: absolute,
      // Le résolveur doit savoir que c'est du HLS : l'URL n'a pas d'extension.
      format: "hls",
      provider: "cinestream",
      source: `Cinestream · ${source.name ?? source.id}`,
      language: "vf",
      title: `${titles[0] ?? ""} ${type === "movie" ? "film" : `S${season ?? 1}E${episode ?? 1}`} VF`.trim(),
      seasonNumber: type === "movie" ? undefined : season ?? undefined,
      episodeNumber: type === "movie" ? undefined : episode ?? undefined,
      providerSeason: type === "movie" ? undefined : season ?? undefined,
      providerEpisode: type === "movie" ? undefined : episode ?? undefined,
      tmdbSeason: type === "movie" ? undefined : season ?? undefined,
      tmdbEpisode: type === "movie" ? undefined : episode ?? undefined,
      ...(subtitles.length > 0 ? { tracks: { subtitles } } : {}),
    });
  }

  if (process.env.PROVIDER_DEBUG === "1") {
    console.log("[cinestream] serveurs retenus:", ordered.slice(0, 3).map((s) => s.id).join(",") || "aucun", "| flux:", streams.length);
  }
  return streams;
}

export const __cinestreamInternals = { scoreTitle, BASE_HEADERS };
