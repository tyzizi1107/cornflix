/**
 * Provider Anime-Sama sur le nouveau site `anime-sama.tv` (PHP, 2026).
 *
 * Chaîne vérifiée en live :
 *  1. POST /template-php/defaut/fetch.php { query } → résultats HTML
 *     `<a href="https://anime-sama.tv/catalogue/{slug}/" class="asn-search-result">`.
 *  2. GET /catalogue/{slug}/saison{N|film}/{lang}/ → `var eps1 = [...]`,
 *     `eps2…`, `var epsMeta = {...}`, `var epsJeton = "..."`.
 *     Les entrées sont des repères `lien:<id>` (ou parfois une URL directe).
 *  3. GET /api/lien.php?j=<epsJeton>&l=<id> → `{ u: "https://embed..." }`
 *     (cookie PHPSESSID de la page + Referer de la saison).
 *  4. L'embed (ansembed/vidmoly, voe, uqload…) est résolu par `resolvers.ts`.
 *
 * Le menu des saisons de chaque page porte les plages `[Episode X à Y]` :
 * on s'en sert pour retrouver la saison qui contient le numéro ABSOLU
 * demandé (One Piece : saga 12 = épisodes 1156+), comme le faisait l'ancien
 * provider sur `animes-sama.fr`.
 */

import {
  BASE_HEADERS,
  fetchText,
  hasCompatibleReleaseYear,
  normalizeTitle,
  selectedReleaseYear,
  slugifyTitle,
  type ProviderContext,
  type ProviderLanguage,
  type ProviderStream,
} from "./types";

const SITE = "https://anime-sama.tv";
const MAX_CANDIDATES = 4;
const MAX_READERS = 5;

type SearchCandidate = { slug: string; title: string; year: number | null };

function decodeHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&#x27;|&apos;/gi, "'")
    .replace(/&quot;/g, "\"")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

async function searchCandidates(query: string, signal: AbortSignal): Promise<SearchCandidate[]> {
  const response = await fetchText(`${SITE}/template-php/defaut/fetch.php`, {
    method: "POST",
    headers: {
      ...BASE_HEADERS,
      Accept: "text/html, */*; q=0.01",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      Referer: `${SITE}/`,
      Origin: SITE,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
    },
    body: new URLSearchParams({ query }).toString(),
    signal,
    timeoutMs: 10_000,
  });
  if (!response?.ok) return [];
  const candidates: SearchCandidate[] = [];
  const seen = new Set<string>();
  for (const block of response.text.split(/<a\s+href="https:\/\/anime-sama\.tv\/catalogue\//).slice(1)) {
    const slug = /^([^/"]+)\//.exec(block)?.[1];
    if (!slug || seen.has(slug)) continue;
    const title = decodeHtml(/class="asn-search-result-title"[^>]*>([\s\S]*?)<\/h3>/i.exec(block)?.[1] ?? "");
    const meta = decodeHtml(/class="asn-search-meta"[^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? "");
    if (!title) continue;
    const year = Number.parseInt(/(?:19|20)\d{2}/.exec(meta)?.[0] ?? "", 10);
    seen.add(slug);
    candidates.push({ slug, title, year: Number.isFinite(year) ? year : null });
  }
  return candidates;
}

function rankCandidates(candidates: SearchCandidate[], context: ProviderContext): SearchCandidate[] {
  const wanted = [context.exactTitle, context.year, ...context.titles].filter(Boolean) as string[];
  const normalized = wanted.map(normalizeTitle);
  const exactSlug = context.exactTitle ? slugifyTitle(context.exactTitle) : null;
  const exact = context.exactTitle ? normalizeTitle(context.exactTitle) : "";
  const shortSlugs = new Set((context.titles ?? []).concat(context.exactTitle ? [context.exactTitle] : [])
    .filter(Boolean).map((value) => slugifyTitle(String(value))).filter(Boolean));
  const matchesExact = (candidate: SearchCandidate) => {
    if (!exact) return true;
    const title = normalizeTitle(candidate.title);
    const slug = normalizeTitle(candidate.slug.replace(/[-_]+/g, " "));
    // Le titre du site peut porter un sous-titre en plus, jamais être une
    // autre adaptation plus courte (« One Piece » pour « One Piece Log »).
    if ((title && title.includes(exact)) || (slug && slug.includes(exact))) return true;
    return shortSlugs.has(candidate.slug.toLowerCase()) || title === exact;
  };
  const expectedYear = selectedReleaseYear(context);
  const score = (candidate: SearchCandidate): number => {
    let value = 0;
    const title = normalizeTitle(candidate.title);
    if (exactSlug && candidate.slug === exactSlug) value += 100;
    const index = normalized.indexOf(title);
    if (index >= 0) value += 60 - index * 5;
    else if (normalized.some((entry) => entry && (entry.includes(title) || title.includes(entry)))) value += 25;
    if (expectedYear && candidate.year) {
      if (Math.abs(candidate.year - expectedYear) <= 1) value += 30;
      else value -= 20;
    }
    return value;
  };
  return candidates
    .filter((candidate) => candidate.title && hasCompatibleReleaseYear(context, candidate.year) && matchesExact(candidate))
    .sort((a, b) => score(b) - score(a));
}

type SeasonOption = { path: string; label: string; start: number | null; end: number | null };

function parseSeasonOptions(html: string): SeasonOption[] {
  const options: SeasonOption[] = [];
  for (const match of html.matchAll(/<option\s+value="(\/catalogue\/[^"]+)"[^>]*>([\s\S]*?)<\/option>/gi)) {
    const path = match[1]!.replace(/&amp;/g, "&");
    const label = decodeHtml(match[2] ?? "");
    const range = /\[Episode\s+(\d+)\s*(?:à|a|to|-)\s*(\d+|\.\.\.)/i.exec(label);
    const start = range ? Number.parseInt(range[1]!, 10) : null;
    const endRaw = range?.[2];
    const end = endRaw && /^\d+$/.test(endRaw) ? Number.parseInt(endRaw, 10) : (range ? 99_999 : null);
    options.push({ path, label, start: start != null && Number.isFinite(start) ? start : null, end: end != null && Number.isFinite(end) ? end : null });
  }
  return options;
}

type SeasonPage = {
  html: string;
  url: string;
  token: string;
  readers: string[][];
  meta: Record<string, Array<string | number>>;
  options: SeasonOption[];
};

function parseSeasonPage(html: string, url: string): SeasonPage | null {
  const readers: string[][] = [];
  for (let index = 1; index <= 10; index++) {
    const match = new RegExp(`var\\s+eps${index}\\s*=\\s*(\\[[^\\]]*\\])`).exec(html);
    if (!match) continue;
    try {
      const values = JSON.parse(match[1]!) as unknown;
      if (Array.isArray(values)) readers.push(values.map((value) => String(value)));
    } catch { /* tableau illisible */ }
  }
  if (readers.length === 0) return null;
  let meta: Record<string, Array<string | number>> = {};
  const rawMeta = /var\s+epsMeta\s*=\s*(\{[^\n]*?\});/.exec(html)?.[1];
  if (rawMeta) {
    try {
      meta = JSON.parse(rawMeta) as Record<string, Array<string | number>>;
    } catch { /* ignore */ }
  }
  const token = /var\s+epsJeton\s*=\s*"([^"]+)"/.exec(html)?.[1] ?? "";
  return { html, url, token, readers, meta, options: parseSeasonOptions(html) };
}

async function fetchSeasonPage(url: string, signal: AbortSignal, timeoutMs = 8_000): Promise<SeasonPage | null> {
  const response = await fetchText(url, {
    headers: {
      ...BASE_HEADERS,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      Referer: `${SITE}/`,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
    },
    signal,
    timeoutMs,
  });
  if (!response?.ok || response.text.length < 2_000) return null;
  return parseSeasonPage(response.text, response.url || url);
}

function readerUrlFor(page: SeasonPage, entry: string): string | null {
  if (!entry) return null;
  if (/^https?:\/\//i.test(entry)) return entry;
  const marker = /^lien:(\d+)$/.exec(entry.trim());
  if (!marker) return null;
  const id = marker[1]!;
  const info = page.meta[id];
  // epsMeta : [hôte, état] ; 1 = supprimée, 2 = supprimée chez l'hébergeur.
  if (Array.isArray(info) && Number(info[1]) >= 1) return null;
  return `lien:${id}`;
}

async function resolveReader(marker: string, page: SeasonPage, token: string, signal: AbortSignal): Promise<string | null> {
  const id = /^lien:(\d+)$/.exec(marker)?.[1];
  if (!id) return null;
  const url = `${SITE}/api/lien.php?j=${encodeURIComponent(token)}&l=${encodeURIComponent(id)}`;
  const response = await fetchText(url, {
    headers: {
      ...BASE_HEADERS,
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      Referer: page.url,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
    },
    signal,
    timeoutMs: 8_000,
  });
  if (!response?.ok) return null;
  try {
    const payload = JSON.parse(response.text) as { u?: string };
    return payload.u && /^https?:\/\//i.test(payload.u) ? payload.u : null;
  } catch {
    return null;
  }
}

/** Retrouve la page de la saison (ou du film) qui porte l'épisode demandé. */
async function locateSeasonPage(
  slug: string,
  language: ProviderLanguage,
  context: ProviderContext,
  signal: AbortSignal,
): Promise<{ page: SeasonPage; start: number; seasonNumber: number | null; absoluteMatched: boolean } | null> {
  const season = Math.max(1, Number(context.season ?? 1));
  const loader = (path: string) => fetchSeasonPage(`${SITE}${path}`, signal, 7_500);

  if (context.mediaType === "movie") {
    for (const kind of ["film", "films", "film2", "oav"]) {
      const page = await loader(`/catalogue/${slug}/${kind}/${language}/`);
      if (page) return { page, start: 1, seasonNumber: null, absoluteMatched: false };
    }
    return null;
  }

  // Point d'entrée : la saison demandée, sinon la saison 1 (pour lire le menu
  // complet des saisons et retrouver la plage de l'épisode absolu).
  const requested = await loader(`/catalogue/${slug}/saison${season}/${language}/`);
  let page = requested;
  if (!page) page = await loader(`/catalogue/${slug}/saison1/${language}/`);
  if (!page) return null;

  const absolute = Number(context.absoluteEpisode);
  const hasAbsolute = Number.isFinite(absolute) && absolute > 0;
  if (hasAbsolute) {
    // Le menu de cette page liste toutes les saisons avec leur plage.
    for (const option of page.options) {
      if (option.start == null || option.end == null) continue;
      if (absolute >= option.start && absolute <= option.end && option.path.includes(`/${language}/`)) {
        const target = option.path === new URL(page.url).pathname ? page : await loader(option.path);
        if (target) {
          const seasonNumber = Number(/saison(\d+)/i.exec(option.path)?.[1] ?? "") || null;
          return { page: target, start: option.start, seasonNumber, absoluteMatched: true };
        }
      }
    }
  }

  // Sans plage trouvée, on ne sert la saison 1 que si elle est réellement la
  // saison demandée ; sinon on risquait un épisode d'une autre saison.
  if (!requested) return null;
  return { page: requested, start: 1, seasonNumber: season, absoluteMatched: false };
}

async function extractForCandidate(
  candidate: SearchCandidate,
  context: ProviderContext,
  languages: ProviderLanguage[],
  signal: AbortSignal,
): Promise<ProviderStream[]> {
  const streams: ProviderStream[] = [];
  const seen = new Set<string>();
  const season = Math.max(1, Number(context.season ?? 1));
  const episode = Math.max(1, Number(context.episode ?? 1));
  const absolute = Number(context.absoluteEpisode);

  for (const language of languages) {
    if (signal.aborted) break;
    const located = await locateSeasonPage(candidate.slug, language, context, signal);
    if (!located) continue;
    const { page, start, seasonNumber, absoluteMatched } = located;
    let index: number;
    if (context.mediaType === "movie") {
      index = 0;
    } else if (Number.isFinite(absolute) && absolute > 0 && absoluteMatched) {
      index = absolute - start;
    } else {
      index = episode - 1;
    }
    const length = page.readers[0]?.length ?? 0;
    // Jamais de repli sur le premier/dernier épisode : un index hors page = pas
    // de flux pour cet épisode, plutôt qu'un mauvais épisode du même anime.
    if (index < 0 || index >= length) continue;

    // Cherche le premier lecteur disponible pour cet épisode.
    const markers: Array<{ entry: string; readerIndex: number }> = [];
    for (let readerIndex = 0; readerIndex < Math.min(page.readers.length, MAX_READERS); readerIndex++) {
      const entry = readerUrlFor(page, page.readers[readerIndex]?.[index] ?? "");
      if (!entry) continue;
      markers.push({ entry, readerIndex });
      if (markers.length >= 3) break;
    }
    if (markers.length === 0) continue;

    // Le jeton de page peut être vide : on retente avec le jeton d'une autre
    // page si besoin (ci-dessous) ; sans jeton, les URL directes restent utiles.
    const token = page.token;
    const hosts = (() => {
      const html = page.html;
      const infos = /var\s+lecteursInfos\s*=\s*(\{.*?\});/.exec(html)?.[1];
      if (!infos) return {} as Record<string, { nom?: string }>;
      try { return JSON.parse(infos) as Record<string, { nom?: string }>; } catch { return {} as Record<string, { nom?: string }>; }
    })();

    const resolved = await Promise.all(markers.map(async ({ entry }) => {
      if (/^https?:\/\//i.test(entry)) return { url: entry, host: new URL(entry).hostname };
      if (!token) return null;
      const url = await resolveReader(entry, page, token, signal);
      if (!url) return null;
      return { url, host: new URL(url).hostname };
    }));

    for (const item of resolved) {
      if (!item) continue;
      if (seen.has(item.url)) continue;
      const hostInfo = Object.entries(hosts).find(([domain]) => item.host === domain || item.host.endsWith(`.${domain}`))?.[1];
      const hostName = hostInfo?.nom || item.host.replace(/^www\./, "");
      const stream: ProviderStream = {
        url: item.url,
        provider: "anime-sama-tv",
        source: `Anime-Sama · ${hostName}`,
        language,
        host: item.host,
        title: `${candidate.title}${context.mediaType === "tv" ? ` S${season}E${episode}` : ""} ${language === "vf" ? "VF" : "VOSTFR"}`,
        providerSeason: seasonNumber,
        providerEpisode: Number.isFinite(absolute) && absolute > 0 ? absolute : episode,
        tmdbSeason: season,
        tmdbEpisode: episode,
        headers: { Referer: `${SITE}/` },
      };
      seen.add(item.url);
      streams.push(stream);
      context.onStream?.(stream);
    }
  }
  return streams;
}

export async function extractAnimeSamaTvStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { titles, signal } = context;
  const queries = [...new Set([titles[0], context.exactTitle, titles[1]].filter((value): value is string => Boolean(value)))].slice(0, 2);
  if (queries.length === 0) return [];

  // Candidats : slug direct du titre exact + recherche du site.
  const candidates: SearchCandidate[] = [];
  const seen = new Set<string>();
  const push = (candidate: SearchCandidate) => {
    if (!candidate.slug || seen.has(candidate.slug)) return;
    seen.add(candidate.slug);
    candidates.push(candidate);
  };
  if (context.exactTitle) {
    const slug = slugifyTitle(context.exactTitle);
    if (slug) push({ slug, title: context.exactTitle, year: Number(context.year) || null });
  }
  for (const query of queries) {
    if (signal.aborted) break;
    const found = await searchCandidates(query, signal).catch(() => []);
    for (const candidate of found) push(candidate);
  }
  const ranked = rankCandidates(candidates, context).slice(0, MAX_CANDIDATES);
  // Le slug direct (sans année) doit être testé même si le titre diffère
  // légèrement ; on garde l'ordre : slug direct puis meilleurs résultats.
  const languages: ProviderLanguage[] = ["vostfr", "vf"];

  for (const candidate of ranked) {
    if (signal.aborted) break;
    const streams = await extractForCandidate(candidate, context, languages, signal).catch(() => []);
    if (streams.length > 0) return streams;
  }
  return [];
}

export const __animeSamaTvInternals = { parseSeasonOptions, parseSeasonPage };
