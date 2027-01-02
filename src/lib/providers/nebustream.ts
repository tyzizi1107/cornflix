/**
 * Provider Nebustream (`nebustream.xyz`).
 *
 * Le site accepte directement les identifiants TMDB et expose trois backends
 * publics par média :
 *   - MovieZ    : /api/moviez/<tv|movie>/<tmdb>/stream[?season=&episode=]
 *   - Nebu HLS  : /api/nebu-hls/<tv|movie>/<tmdb>[/<s>/<e>]
 *   - Purstream : /api/purstream/<tv|movie>/<tmdb>/stream[?season=&episode=]
 *
 * Chaque réponse contient `sources[]` avec une URL déjà relayée par le site
 * (`/uqload-proxy`, `/nebu-proxy`, `/cinep-proxy`) et, pour MovieZ, l'URL CDN
 * brute (`rawUrl`). On privilégie l'URL brute quand elle existe : le proxy HLS
 * de CornFlix réécrit alors directement les segments du CDN, sans double relais.
 */

import { declaredVersion, singleVersion } from "../audio-language";
import { masterAudioTracks } from "./resolvers";
import { BASE_HEADERS, BROWSER_UA, fetchText, type ProviderContext, type ProviderLanguage, type ProviderStream } from "./types";

const SITE = "https://nebustream.xyz";

type NebuSource = {
  url?: string;
  rawUrl?: string;
  label?: string;
  name?: string;
  quality?: string;
  qualityNum?: number;
  language?: string;
  lang?: string;
  isVostfr?: boolean;
  format?: string;
};

type NebuResponse = {
  success?: boolean;
  sources?: NebuSource[];
};

function languageOf(source: NebuSource): ProviderLanguage {
  const label = `${source.lang ?? ""} ${source.language ?? ""} ${source.label ?? ""} ${source.name ?? ""}`;
  if (source.isVostfr === true || /vostfr/i.test(label)) return "vostfr";
  return declaredVersion(label) ?? "vf";
}

function qualityOf(source: NebuSource, master?: string): string | null {
  const raw = `${source.quality ?? ""} ${source.label ?? ""} ${source.name ?? ""}`;
  const match = /\b(2160p|4k|1080p|720p|480p|360p)\b/i.exec(raw);
  if (match) {
    const value = match[1]!.toLowerCase();
    return value === "4k" ? "2160p" : value;
  }
  if (Number.isFinite(source.qualityNum) && Number(source.qualityNum) > 0) return `${Math.round(Number(source.qualityNum))}p`;
  if (master) {
    const heights = [...master.matchAll(/RESOLUTION=\d+x(\d+)/g)]
      .map((item) => Number.parseInt(item[1] ?? "0", 10))
      .filter((value) => Number.isFinite(value) && value > 0);
    if (heights.length > 0) return `${Math.max(...heights)}p`;
  }
  return null;
}

/** Retrouve un master HLS lisible pour une source (CDN brut puis relais site). */
async function validateMaster(
  source: NebuSource,
  signal: AbortSignal,
): Promise<{ url: string; headers: Record<string, string>; text: string } | null> {
  const candidates: Array<{ url: string; headers: Record<string, string> }> = [];
  if (source.rawUrl && /^https?:\/\//i.test(source.rawUrl)) {
    // CDN uqload : surtout AUCUN Referer (il renverrait une bande-annonce pub).
    candidates.push({ url: source.rawUrl, headers: { "User-Agent": BROWSER_UA, Accept: "*/*" } });
  }
  if (source.url && /^https?:\/\//i.test(source.url)) {
    let host = "";
    try { host = new URL(source.url).hostname; } catch { /* URL invalide */ }
    const headers = host.endsWith("nebustream.xyz")
      ? { ...BASE_HEADERS, Referer: `${SITE}/`, Origin: SITE }
      : {};
    if (!candidates.some((entry) => entry.url === source.url)) candidates.push({ url: source.url, headers });
  }
  let fallback: { url: string; headers: Record<string, string>; text: string } | null = null;
  for (const candidate of candidates) {
    const response = await fetchText(candidate.url, {
      headers: candidate.headers,
      signal,
      timeoutMs: 7_000,
      redirect: "follow",
    });
    if (response?.ok && response.text.includes("#EXTM3U")) {
      const valid = { ...candidate, url: response.url || candidate.url, text: response.text };
      // Une variante CDN isolée peut perdre le master multipiste servi par Nebustream.
      const tracks = masterAudioTracks(response.text);
      const oldTracks = fallback ? masterAudioTracks(fallback.text) : [];
      if (tracks.length > 1 && tracks.some(track => track.lang === "fr")) return valid;
      const vfPriority = languageOf(source) === "vf" && tracks.some(track => track.lang === "fr") && !oldTracks.some(track => track.lang === "fr");
      const keepsVf = languageOf(source) !== "vf" || tracks.some(track => track.lang === "fr") || !oldTracks.some(track => track.lang === "fr");
      if (!fallback || vfPriority || (keepsVf && (tracks.length > oldTracks.length ||
          (tracks.length === oldTracks.length && !fallback.text.includes("#EXT-X-STREAM-INF") && response.text.includes("#EXT-X-STREAM-INF"))))) fallback = valid;
    }
  }
  return fallback;
}

async function fetchBackend(url: string, signal: AbortSignal): Promise<NebuSource[]> {
  const response = await fetchText(url, {
    headers: {
      ...BASE_HEADERS,
      Accept: "application/json, text/plain, */*",
      Referer: `${SITE}/`,
      Origin: SITE,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
    },
    signal,
    timeoutMs: 9_000,
  });
  if (!response?.ok) return [];
  try {
    const payload = JSON.parse(response.text) as NebuResponse;
    return Array.isArray(payload.sources) ? payload.sources : [];
  } catch {
    return [];
  }
}

export async function extractNebustreamStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { tmdbId, mediaType, signal } = context;
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) return [];
  const season = Math.max(1, Number(context.season ?? 1));
  const episode = Math.max(1, Number(context.episode ?? 1));

  const endpoints = mediaType === "tv"
    ? [
      { backend: "MovieZ", url: `${SITE}/api/moviez/tv/${tmdbId}/stream?season=${season}&episode=${episode}` },
      { backend: "Nebu", url: `${SITE}/api/nebu-hls/tv/${tmdbId}/${season}/${episode}` },
      { backend: "Purstream", url: `${SITE}/api/purstream/tv/${tmdbId}/stream?season=${season}&episode=${episode}` },
    ]
    : [
      { backend: "MovieZ", url: `${SITE}/api/moviez/movie/${tmdbId}/stream` },
      { backend: "Nebu", url: `${SITE}/api/nebu-hls/movie/${tmdbId}` },
      { backend: "Purstream", url: `${SITE}/api/purstream/movie/${tmdbId}/stream` },
    ];

  const collected: Array<{ backend: string; source: NebuSource }> = [];
  const responses = await Promise.all(endpoints.map(async (endpoint) => ({
    backend: endpoint.backend,
    sources: await fetchBackend(endpoint.url, signal).catch(() => []),
  })));
  for (const response of responses) {
    for (const source of response.sources) collected.push({ backend: response.backend, source });
  }
  if (collected.length === 0) return [];

  const streams: ProviderStream[] = [];
  const seen = new Set<string>();
  const resolved = await Promise.all(collected.map(async ({ backend, source }): Promise<ProviderStream | null> => {
    const valid = await validateMaster(source, signal).catch(() => null);
    if (!valid) return null;
    const language = languageOf(source);
    const audio = masterAudioTracks(valid.text);
    const audioLanguages = audio.map(track => track.lang);
    const quality = qualityOf(source, valid.text);
    const label = (source.label || source.name || backend).replace(/\s+/g, " ").trim();
    const host = (() => { try { return new URL(valid.url).hostname.replace(/^www\./, ""); } catch { return "nebustream"; } })();
    const title = `${context.titles[0] ?? ""}${mediaType === "tv" ? ` S${season}E${episode}` : ""} ${language.toUpperCase()}`.trim();
    const headers: Record<string, string> = { ...valid.headers };
    // Le master a déjà été validé : on garde le User-Agent navigateur pour le
    // proxy, sans Referer pour un CDN brut.
    delete headers.Accept;
    return {
      url: valid.url,
      provider: "nebustream",
      source: `Nebustream · ${label}`,
      language,
      format: "hls",
      tracks: audio.length ? { audio: audio.map(track => track.name), audioLanguages, playback: singleVersion(audioLanguages) } : undefined,
      host,
      qualities: quality ? [quality] : [],
      headers,
      title,
      providerSeason: mediaType === "tv" ? season : undefined,
      providerEpisode: mediaType === "tv" ? episode : undefined,
      tmdbSeason: mediaType === "tv" ? season : undefined,
      tmdbEpisode: mediaType === "tv" ? episode : undefined,
    } satisfies ProviderStream;
  }));
  for (const stream of resolved) {
    if (!stream || seen.has(stream.url + "|" + stream.language)) continue;
    seen.add(stream.url + "|" + stream.language);
    streams.push(stream);
    context.onStream?.(stream);
  }
  return streams;
}
