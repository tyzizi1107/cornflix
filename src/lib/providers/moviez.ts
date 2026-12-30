/**
 * Provider MovieZ (`api.moviez.ac`), autonome et sans catalogue propre.
 *
 * Le site accepte directement un identifiant TMDB :
 *  1. GET  /api/check/<tmdbId>              → disponibilité, langues, type
 *  2. GET  /serie/<tmdb>/<s>/<e>?lang=…     → page lecteur (ou /<tmdb>?lang=…)
 *  3. POST /api/v2/stream { t }             → { hls: master uqload signé }
 *
 * Le jeton `t` est un base64 qui encode `tv|1399|1|1|vf|<exp>` ; il est
 * échangé avec les en-têtes Referer/Origin de la page pour obtenir le master
 * HLS. Le reste (qualités, pistes audio) est lu dans le master, comme pour
 * les autres sources directes.
 */

import { BASE_HEADERS, BROWSER_UA, fetchText, type ProviderContext, type ProviderLanguage, type ProviderStream } from "./types";

const SITE = "https://api.moviez.ac";

type MoviezCheck = {
  available?: boolean;
  detectedType?: string;
  title?: string;
  tmdb_id?: number;
  languages?: string[];
  seasons?: number;
};

type MoviezSource = { available?: boolean; hls?: string; duration?: number };

function declaredLanguages(check: MoviezCheck): ProviderLanguage[] {
  const available = new Set((check.languages ?? []).map((value) => value.toLowerCase()));
  const wanted: ProviderLanguage[] = [];
  if (available.has("vf")) wanted.push("vf");
  if (available.has("vostfr")) wanted.push("vostfr");
  // Certaines fiches n'annoncent que `vo`/`multi` : on tente quand même la VF.
  if (wanted.length === 0) wanted.push("vf");
  return wanted;
}

function qualitiesFromMaster(master: string): string[] {
  const heights = [...master.matchAll(/RESOLUTION=\d+x(\d+)/g)]
    .map((match) => Number.parseInt(match[1] ?? "0", 10))
    .filter((value) => Number.isFinite(value) && value > 0);
  return [...new Set(heights)].sort((a, b) => b - a).map((value) => `${value}p`);
}

async function resolveMoviezLanguage(
  context: ProviderContext,
  check: MoviezCheck,
  language: ProviderLanguage,
  signal: AbortSignal,
): Promise<ProviderStream | null> {
  const { tmdbId, mediaType } = context;
  const season = Math.max(1, Number(context.season ?? 1));
  const episode = Math.max(1, Number(context.episode ?? 1));
  const pageUrl = mediaType === "tv"
    ? `${SITE}/serie/${tmdbId}/${season}/${episode}?lang=${language}`
    : `${SITE}/${tmdbId}?lang=${language}`;

  const page = await fetchText(pageUrl, {
    headers: {
      ...BASE_HEADERS,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      Referer: `${SITE}/`,
    },
    signal,
    timeoutMs: 10_000,
  });
  if (!page?.ok) return null;
  const token = /"t"\s*:\s*"([^"]+)"/.exec(page.text)?.[1];
  if (!token) return null;

  const streamResponse = await fetchText(`${SITE}/api/v2/stream`, {
    method: "POST",
    headers: {
      ...BASE_HEADERS,
      Accept: "application/json",
      "Content-Type": "application/json",
      Referer: pageUrl,
      Origin: SITE,
    },
    body: JSON.stringify({ t: token }),
    signal,
    timeoutMs: 12_000,
  });
  if (!streamResponse?.ok) return null;
  let payload: MoviezSource;
  try {
    payload = JSON.parse(streamResponse.text) as MoviezSource;
  } catch {
    return null;
  }
  const hls = payload.hls;
  if (!hls || !/^https?:\/\//i.test(hls)) return null;

  // Le master signé est lu sans Referer (uqload refuse celui du site émetteur)
  // pour vérifier qu'il est bien jouable et récupérer ses résolutions.
  const master = await fetchText(hls, {
    headers: { "User-Agent": BROWSER_UA, Accept: "*/*" },
    signal,
    timeoutMs: 8_000,
  });
  if (!master?.ok || !master.text.includes("#EXTM3U")) return null;
  const qualities = qualitiesFromMaster(master.text);
  const host = (() => { try { return new URL(hls).hostname.replace(/^www\./, ""); } catch { return "moviez"; } })();
  const title = `${check.title ?? context.titles[0] ?? ""}${mediaType === "tv" ? ` S${season}E${episode}` : ""} ${language === "vf" ? "VF" : "VOSTFR"}`.trim();
  const stream: ProviderStream = {
    url: hls,
    provider: "moviez",
    source: `Moviez · ${host}`,
    language,
    format: "hls",
    host,
    qualities,
    title,
    providerSeason: mediaType === "tv" ? season : undefined,
    providerEpisode: mediaType === "tv" ? episode : undefined,
    tmdbSeason: mediaType === "tv" ? season : undefined,
    tmdbEpisode: mediaType === "tv" ? episode : undefined,
  };
  return stream;
}

export async function extractMoviezStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { tmdbId, mediaType, signal } = context;
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) return [];

  const checkResponse = await fetchText(`${SITE}/api/check/${tmdbId}`, {
    headers: { ...BASE_HEADERS, Accept: "application/json", Referer: `${SITE}/` },
    signal,
    timeoutMs: 10_000,
  });
  if (!checkResponse?.ok) return [];
  let check: MoviezCheck;
  try {
    check = JSON.parse(checkResponse.text) as MoviezCheck;
  } catch {
    return [];
  }
  if (check.available === false) return [];
  if (check.tmdb_id && Number(check.tmdb_id) !== Number(tmdbId)) return [];
  const expectedType = mediaType === "tv" ? "series" : "movie";
  if (check.detectedType && check.detectedType !== expectedType) return [];

  const languages = declaredLanguages(check);
  const streams: ProviderStream[] = [];
  const seen = new Set<string>();
  for (const language of languages) {
    if (signal.aborted) break;
    const stream = await resolveMoviezLanguage(context, check, language, signal).catch(() => null);
    if (!stream || seen.has(stream.url)) continue;
    if (language === "vf" && !(check.languages ?? []).some((value) => value.toLowerCase() === "vf")) {
      stream.needsTrackProof = true;
    }
    seen.add(stream.url);
    streams.push(stream);
    context.onStream?.(stream);
  }
  return streams;
}
