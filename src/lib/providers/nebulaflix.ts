/**
 * Provider Nebulaflix (`nebulaflix.org`).
 *
 * Catalogue public `catalog.php` (titres, `tmdb_id`, fichier HTML), pages de
 * lecture publiques contenant `<script id="nf-content-data">` avec `SHOW`,
 * `FILM_IDS` et `SEASONS` (`videos[].id`), puis résolution du flux MP4 via
 * `POST /auth/stream.php`.
 *
 * Ce dernier exige une session vérifiée par Cloudflare Turnstile côté serveur :
 * voir `src/lib/nebulaflix-session.ts` (Chrome headless + CDP, session mise en
 * cache ~2 h). Les URLs R2 signées sont ensuite relayées par `/api/proxy`.
 */

import { BASE_HEADERS, fetchText, normalizeTitle, titleWords, type ProviderContext, type ProviderLanguage, type ProviderStream } from "./types";
import { getNebulaSession, invalidateNebulaSession, NEBULAFLIX_UA } from "../nebulaflix-session";

const SITE = "https://nebulaflix.org";

type NfCatalogItem = {
  title?: string;
  type?: string;
  category?: string;
  file?: string;
  tmdb_id?: number | null;
  release_year?: string | null;
  lang?: string;
  videos?: number;
  is_saga?: boolean;
  is_coll?: boolean;
};

type NfVideo = { name?: string; id?: number; quality?: string };

type NfSeason = {
  season?: number | null;
  label?: string;
  videos?: NfVideo[];
};

type NfShow = {
  query: string;
  type: string;
  id: number | null;
  coll: boolean;
  lang: string;
};

type NfWatchPage = {
  show: NfShow;
  filmIds: number[];
  seasons: NfSeason[];
  key: string;
};

type NfStreamResponse = {
  url?: string;
  resolved?: boolean;
  ttl?: number;
  error?: string;
};

let catalogCache: { at: number; items: NfCatalogItem[] } | null = null;
const streamCache = new Map<string, { url: string; expiresAt: number }>();

async function getCatalog(signal: AbortSignal): Promise<NfCatalogItem[]> {
  if (catalogCache && Date.now() - catalogCache.at < 10 * 60_000) return catalogCache.items;
  const response = await fetchText(`${SITE}/catalog.php`, {
    headers: { ...BASE_HEADERS, Accept: "application/json", Referer: `${SITE}/` },
    signal,
    timeoutMs: 15_000,
  });
  if (!response?.ok) return [];
  try {
    const parsed = JSON.parse(response.text) as unknown;
    const items = Array.isArray(parsed)
      ? parsed as NfCatalogItem[]
      : Array.isArray((parsed as { items?: unknown })?.items)
        ? (parsed as { items: NfCatalogItem[] }).items
        : [];
    catalogCache = { at: Date.now(), items };
    return items;
  } catch {
    return [];
  }
}

function scoreCatalogItem(item: NfCatalogItem, context: ProviderContext): number {
  const wantedType = context.mediaType === "tv" ? "tv" : "movie";
  if (item.type !== wantedType || !item.file) return -Infinity;
  // Un tmdb_id présent mais différent désigne une AUTRE adaptation : on
  // l'écarte au lieu de le laisser gagner sur la ressemblance des titres.
  if (Number(context.tmdbId) > 0 && item.tmdb_id != null && Number(item.tmdb_id) !== Number(context.tmdbId)) {
    return -Infinity;
  }
  let score = 0;
  if (item.tmdb_id && Number(item.tmdb_id) === Number(context.tmdbId)) score += 200;

  const wantedTitles = [context.exactTitle, ...context.titles].filter((value): value is string => Boolean(value));
  const itemTitle = normalizeTitle(item.title ?? "");
  if (itemTitle) {
    for (const wanted of wantedTitles) {
      const normalized = normalizeTitle(wanted);
      if (!normalized) continue;
      if (normalized === itemTitle) score += 120;
      else if (normalized.includes(itemTitle) || itemTitle.includes(normalized)) score += 65;
      else {
        const words = titleWords(wanted);
        const itemWords = titleWords(item.title ?? "");
        if (words.length > 0 && itemWords.every((word) => normalized.includes(word))) {
          score += Math.round((itemWords.length / words.length) * 40);
        }
      }
    }
  }

  const expectedYear = Number.parseInt(String(context.firstAirDate || context.year || "").slice(0, 4), 10);
  const itemYear = Number.parseInt(String(item.release_year ?? "").slice(0, 4), 10);
  if (Number.isFinite(expectedYear) && Number.isFinite(itemYear)) {
    score += Math.abs(expectedYear - itemYear) <= 1 ? 35 : -70;
  }
  return score;
}

function extractJsonArrayAfter(source: string, marker: RegExp): unknown[] | null {
  const match = marker.exec(source);
  if (!match) return null;
  let index = match.index + match[0].length;
  while (index < source.length && /\s/.test(source[index]!)) index++;
  if (source.startsWith("null", index)) return null;
  if (source[index] !== "[") return null;
  const start = index;
  let depth = 0;
  let quoted = false;
  for (; index < source.length; index++) {
    const char = source[index]!;
    if (quoted) {
      if (char === "\\") { index++; continue; }
      if (char === "\"") quoted = false;
      continue;
    }
    if (char === "\"") { quoted = true; continue; }
    if (char === "[") depth++;
    else if (char === "]") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(start, index + 1)) as unknown;
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function parseWatchPage(html: string, file: string): NfWatchPage | null {
  const script = /<script[^>]*id=["']nf-content-data["'][^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1] ?? html;
  const showStatus = /const\s+SHOW\s*=\s*\{([\s\S]*?)\};/.exec(script)?.[1];
  if (!showStatus) return null;
  const field = (name: string) => new RegExp(`\\b${name}\\s*:\\s*(?:"([^"]*)"|(\\d+))`).exec(showStatus);
  const typeMatch = field("type");
  const idMatch = field("id");
  const langMatch = field("lang");
  const queryMatch = field("query");
  if (!typeMatch) return null;
  const show: NfShow = {
    query: queryMatch?.[1] ?? "",
    type: typeMatch[1] ?? "",
    id: idMatch?.[2] ? Number(idMatch[2]) : null,
    coll: /\bcoll\s*:\s*true\b/.test(showStatus),
    lang: langMatch?.[1] ?? "",
  };
  const filmIdsRaw = extractJsonArrayAfter(script, /const\s+FILM_IDS\s*=/);
  const filmIds = (filmIdsRaw ?? []).map((value) => Number(value)).filter((value) => Number.isFinite(value));
  const seasonsRaw = extractJsonArrayAfter(script, /const\s+SEASONS\s*=/);
  if (!seasonsRaw) return null;
  const seasons = seasonsRaw as NfSeason[];
  const key = file.replace(/^\/+/, "").replace(/\.html$/i, "");
  return { show, filmIds, seasons, key };
}

async function fetchWatchPage(file: string, filmIndex: number | null, signal: AbortSignal): Promise<{ page: NfWatchPage; url: string } | null> {
  const url = new URL(file.replace(/\.html$/i, ""), `${SITE}/`);
  if (filmIndex !== null) url.searchParams.set("f", String(filmIndex));
  const response = await fetchText(url.href, {
    headers: { ...BASE_HEADERS, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", Referer: `${SITE}/` },
    signal,
    timeoutMs: 12_000,
  });
  if (!response?.ok || !response.text.includes("nf-content-data")) return null;
  const page = parseWatchPage(response.text, file);
  if (!page) return null;
  return { page, url: url.href };
}

function detectLanguage(video: NfVideo | undefined, seasonLabel: string | undefined, showLang: string | undefined): ProviderLanguage {
  const videoName = video?.name ?? "";
  if (/vostfr/i.test(videoName)) return "vostfr";
  if (/\bvfq?\b|\bvff\b/i.test(videoName)) return "vf";
  const label = `${seasonLabel ?? ""} ${showLang ?? ""}`;
  if (/vostfr/i.test(label) && !/\bvfq?\b/i.test(label)) return "vostfr";
  if (/\bvfq?\b/i.test(label)) return "vf";
  return "vf";
}

type Target = {
  key: string;
  id: number;
  language: ProviderLanguage;
  quality: string | null;
  title: string;
  watchUrl: string;
};

function buildTargets(page: NfWatchPage, watchUrl: string, context: ProviderContext): Target[] {
  const seasonWanted = Math.max(1, Number(context.season ?? 1));
  const episodeWanted = Math.max(1, Number(context.episode ?? 1));
  // La page de lecture doit être celle de la fiche demandée (hors collections
  // de films, dont l'identifiant de page est celui de la collection).
  if (Number(context.tmdbId) > 0 && page.show.id != null && !page.show.coll
      && Number(page.show.id) !== Number(context.tmdbId)) return [];
  const targets: Target[] = [];
  const seen = new Set<string>();
  const push = (key: string, video: NfVideo | undefined, id: number, language: ProviderLanguage) => {
    const dedupe = `${key}|${id}|${language}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    const qualityRaw = video?.quality ?? null;
    const quality = qualityRaw && /^4k$/i.test(qualityRaw) ? "2160p" : qualityRaw;
    targets.push({
      key,
      id,
      language,
      quality,
      title: video?.name?.replace(/^[^\p{L}\p{N}]+/u, "").replace(/\.nebula\.mp4$/i, "") ?? page.show.query,
      watchUrl,
    });
  };

  if (page.show.type === "tv" || context.mediaType === "tv") {
    const matching = page.seasons.filter((season) => Number(season.season) === seasonWanted);
    const seasons = matching.length > 0
      ? matching
      : page.seasons.filter((season) => {
        const number = /saison\s*(\d+)/i.exec(season.label ?? "")?.[1];
        return number ? Number(number) === seasonWanted : false;
      });
    for (const season of seasons) {
      const videos = Array.isArray(season.videos) ? season.videos : [];
      const video = videos[episodeWanted - 1];
      if (!video) continue;
      const labelled = /\bS(\d+)\s*E(\d+)\b/i.exec(video.name ?? "");
      if (labelled && (Number(labelled[1]) !== seasonWanted || Number(labelled[2]) !== episodeWanted)) continue;
      const id = Number.isFinite(Number(video.id)) ? Number(video.id) : episodeWanted - 1;
      const language = detectLanguage(video, season.label, page.show.lang);
      push(page.key, video, id, language);
    }
    return targets;
  }

  // Film : collection/saga (`FILM_IDS`) ou film simple.
  const filmIndex = page.filmIds.findIndex((id) => id === context.tmdbId);
  const allVideos = page.seasons.flatMap((season) => Array.isArray(season.videos) ? season.videos : []);
  if (filmIndex >= 0) {
    const video = allVideos[filmIndex];
    const id = Number.isFinite(Number(video?.id)) ? Number(video!.id) : filmIndex;
    const language = detectLanguage(video, page.seasons[0]?.label, page.show.lang);
    const filmUrl = new URL(watchUrl);
    filmUrl.searchParams.set("f", String(filmIndex));
    const qualityRaw = video?.quality ?? null;
    const quality = qualityRaw && /^4k$/i.test(qualityRaw) ? "2160p" : qualityRaw;
    targets.push({
      key: `${page.key}@${filmIndex}`,
      id,
      language,
      quality,
      title: video?.name?.replace(/^[^\p{L}\p{N}]+/u, "").replace(/\.nebula\.mp4$/i, "") ?? page.show.query,
      watchUrl: filmUrl.href,
    });
    return targets;
  }
  // Collection dont l'identifiant TMDB est celui de la collection : le film
  // ciblé doit figurer dans FILM_IDS (sinon on évite de servir le mauvais film).
  if (page.filmIds.length > 0 && page.show.coll && page.show.id !== context.tmdbId) return targets;
  const video = allVideos[0];
  if (!video) return targets;
  const id = Number.isFinite(Number(video.id)) ? Number(video.id) : 0;
  const language = detectLanguage(video, page.seasons[0]?.label, page.show.lang);
  push(page.key, video, id, language);
  return targets;
}

async function resolveStreamUrl(target: Target, session: { cookie: string; csrf: string; vid: string }, signal: AbortSignal): Promise<{ url: string; ttl: number } | null> {
  const cacheKey = `${target.key}|${target.id}`;
  const cached = streamCache.get(cacheKey);
  if (cached && cached.expiresAt - 30_000 > Date.now()) return { url: cached.url, ttl: Math.max(0, Math.round((cached.expiresAt - Date.now()) / 1000)) };
  try {
    const response = await fetch(`${SITE}/auth/stream.php`, {
      method: "POST",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers: {
        ...BASE_HEADERS,
        // Le site renvoie une boucle de redirection 307 si l'UA ne correspond
        // pas à celui de la session Chrome qui a obtenu le jeton Turnstile.
        "User-Agent": NEBULAFLIX_UA,
        Accept: "application/json",
        "Content-Type": "application/json",
        Cookie: session.cookie,
        "X-CSRF-Token": session.csrf,
        Origin: SITE,
        Referer: target.watchUrl,
      },
      body: JSON.stringify({ key: target.key, id: target.id, mobile: 0, vid: session.vid }),
      cache: "no-store",
    });
    const text = await response.text();
    if (response.status === 403 && /turnstile_required/i.test(text)) return { url: "__turnstile_required__", ttl: 0 };
    if (!response.ok) return null;
    let payload: NfStreamResponse;
    try { payload = JSON.parse(text) as NfStreamResponse; } catch { return null; }
    const url = payload.url;
    if (!url || !/^https?:\/\//i.test(url)) return null;
    if (url.includes("api.north-drive.com") || url.includes("/download?file_id=")) return null;
    const ttl = Math.max(60, Number(payload.ttl) > 0 ? Number(payload.ttl) : 1_500);
    const expiresAt = Date.now() + Math.max(30, ttl - 120) * 1_000;
    streamCache.set(cacheKey, { url, expiresAt });
    if (streamCache.size > 256) streamCache.delete(streamCache.keys().next().value!);
    return { url, ttl };
  } catch {
    return null;
  }
}

async function streamForTarget(target: Target, signal: AbortSignal): Promise<ProviderStream | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) return null;
    const session = await getNebulaSession(attempt > 0);
    // Une acquisition de session peut échouer (Turnstile expiré, Chrome trop
    // lent) : on retente une fois plutôt que de perdre le flux.
    if (!session) continue;
    const found = await resolveStreamUrl(target, session, signal);
    if (!found) return null;
    if (found.url === "__turnstile_required__") {
      invalidateNebulaSession();
      continue;
    }
    const host = (() => { try { return new URL(found.url).hostname.replace(/^www\./, ""); } catch { return "nebulaflix"; } })();
    return {
      url: found.url,
      provider: "nebulaflix",
      source: `Nebulaflix · ${target.quality ?? "MP4"}`,
      language: target.language,
      format: "mp4",
      host,
      qualities: target.quality ? [target.quality] : [],
      title: target.title,
    };
  }
  return null;
}

export async function extractNebulaflixStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { signal } = context;
  const catalog = await getCatalog(signal).catch(() => []);
  if (catalog.length === 0) return [];
  const candidates = catalog
    .map((item) => ({ item, score: scoreCatalogItem(item, context) }))
    .filter((entry) => entry.score >= 95 && entry.item.file)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  if (candidates.length === 0) return [];

  const streams: ProviderStream[] = [];
  const seen = new Set<string>();
  for (const { item } of candidates) {
    if (signal.aborted) break;
    // Pour une collection, la page est lue avec ?f=n une fois le film trouvé.
    const initial = await fetchWatchPage(item.file!, null, signal).catch(() => null);
    if (!initial) continue;
    const targets = buildTargets(initial.page, initial.url, context);
    for (const target of targets) {
      if (signal.aborted) break;
      const stream = await streamForTarget(target, signal).catch(() => null);
      if (!stream || seen.has(stream.url)) continue;
      seen.add(stream.url);
      // Numérotation TMDB pour le garde-fou de `index.ts`.
      if (context.mediaType === "tv") {
        const season = context.season ?? 1;
        const episode = context.episode ?? 1;
        stream.tmdbSeason = season;
        stream.tmdbEpisode = episode;
        stream.providerSeason = season;
        stream.providerEpisode = episode;
      }
      streams.push(stream);
      context.onStream?.(stream);
    }
    if (streams.length > 0) break;
  }
  return streams;
}
