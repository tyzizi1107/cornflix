import { declaredVersion } from "../audio-language";
/**
 * Coflix (`coflix.gold`) — films et séries en VF et VOSTFR.
 *
 * Chaîne (vérifiée en live) :
 *  1. Recherche : `GET /filter?keyword=<titre>` → liens de fiches
 *     `/film/<slug>` et `/serie/<slug>` (le `?s=` de WordPress est mort,
 *     et `?search=` renvoie le catalogue entier : seul `keyword` filtre).
 *  2. Fiche : le `<div id="watch-page" data-id="…" data-ep-name="…">` donne
 *     l'identifiant du contenu et celui de l'épisode à lire.
 *  3. Série : `GET /ajax/episode/list-episode?movieId=<id>` → JSON
 *     `{ html }` avec un `<a class="ep-item" data-num="N" data-id="…">` par
 *     épisode. C'est `data-num` qui compte : il suit la numérotation de la
 *     saison (le slug, lui, ne dit rien).
 *  4. `POST /ajax/episode/player?episode_id=<id>` → JSON
 *     `{ message: [{ server_link, version }] }` : les embeds (Vidzy, Uqload,
 *     Doodstream, Kokoflix…), que le résolveur du site transforme en flux.
 *
 * Le site ne demande pas de compte ; il bloque seulement les hébergeurs
 * d'adresses IP de datacenter. On prévient donc proprement quand il refuse.
 */

import { fetchText, normalizeTitle, hasCompatibleReleaseYear, type ProviderContext, type ProviderStream } from "./types";

const SITE = "https://coflix.gold";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

type CoflixServer = { server_name?: string | false; server_link?: string; version?: string };

/** Score de ressemblance entre le slug du site et les titres de la fiche. */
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

/** Langue d'après le slug de la fiche (`…-vf`, `…-vostfr`) ou le serveur. */
function languageOf(slug: string, version?: string) {
  return declaredVersion(version?.trim() || slug);
}

function cleanSlug(url: string): string {
  const path = url.replace(/^https?:\/\/[^/]+/i, "").replace(/^\/film\//, "").replace(/^\/serie\//, "");
  return decodeURIComponent(path.split("/")[0] ?? "").replace(/-/g, " ");
}

type Candidate = { url: string; slug: string; score: number };

async function search(titles: string[], signal?: AbortSignal): Promise<Candidate[]> {
  const query = titles[0];
  if (!query) return [];
  const response = await fetchText(`${SITE}/filter?keyword=${encodeURIComponent(query)}`, {
    timeoutMs: 12_000,
    signal,
    headers: { "User-Agent": UA, "Accept-Language": "fr-FR,en-US;q=0.7,en;q=0.3" },
    redirect: "follow",
  });
  if (!response?.ok) {
    if (process.env.PROVIDER_DEBUG === "1") console.log("[coflix] recherche →", response?.status ?? "échec");
    return [];
  }
  const seen = new Set<string>();
  const found: Candidate[] = [];
  for (const match of response.text.matchAll(/href="(https?:\/\/coflix\.[a-z]+\/(?:film|serie)\/[^"]+)"/gi)) {
    const url = match[1]!.replace(/\/ep-\d+.*$/, "").replace(/\/$/, "");
    if (seen.has(url)) continue;
    seen.add(url);
    const slug = cleanSlug(url);
    const score = scoreTitle(slug, titles);
    if (score > 0) found.push({ url, slug, score });
  }
  return found.sort((a, b) => b.score - a.score);
}

/** Le bloc `watch-page` porte l'identifiant du contenu et de l'épisode. */
function readWatchPage(html: string): { movieId: string | null; episodeId: string | null } {
  const movieId = html.match(/id="watch-page"[^>]*data-id="(\d+)"/i)?.[1] ?? null;
  const episodeId = html.match(/id="watch-page"[^>]*data-ep-name="(\d+)"/i)?.[1] ?? null;
  return { movieId, episodeId };
}

/** Année déclarée par la fiche, utile pour distinguer deux adaptations homonymes. */
function readAiredYear(html: string): number | null {
  const value = /Date aired:\s*<\/span>\s*(\d{4})/i.exec(html)?.[1]
    ?? /<span>Date aired:<\/span>\s*(\d{4})/i.exec(html)?.[1];
  const year = Number(value);
  return Number.isFinite(year) && year >= 1900 ? year : null;
}

/** Épisodes d'une série, dans l'ordre de leur numéro affiché. */
async function listEpisodes(movieId: string, signal?: AbortSignal): Promise<Array<{ id: string; number: number }>> {
  const response = await fetchText(`${SITE}/ajax/episode/list-episode?movieId=${movieId}`, {
    timeoutMs: 12_000,
    signal,
    headers: { "User-Agent": UA, "X-Requested-With": "XMLHttpRequest", Referer: `${SITE}/` },
    redirect: "follow",
  });
  if (!response?.ok) return [];
  let html = "";
  try {
    html = (JSON.parse(response.text) as { html?: string }).html ?? "";
  } catch {
    return [];
  }
  const episodes: Array<{ id: string; number: number }> = [];
  for (const match of html.matchAll(/class="ep-item"[^>]*data-num="(\d+)"\s+data-id="(\d+)"/gi)) {
    episodes.push({ number: Number(match[1]), id: match[2]! });
  }
  // Le motif peut inverser l'ordre des attributs : seconde passe.
  if (episodes.length === 0) {
    for (const match of html.matchAll(/<a[^>]*class="ep-item"[^>]*>/gi)) {
      const id = match[0].match(/data-id="(\d+)"/)?.[1];
      const number = match[0].match(/data-num="(\d+)"/)?.[1];
      if (id && number) episodes.push({ id, number: Number(number) });
    }
  }
  return episodes.sort((a, b) => a.number - b.number);
}

async function serversFor(episodeId: string, referer: string, signal?: AbortSignal): Promise<CoflixServer[]> {
  const response = await fetchText(`${SITE}/ajax/episode/player?episode_id=${episodeId}`, {
    method: "POST",
    timeoutMs: 15_000,
    signal,
    headers: { "User-Agent": UA, "X-Requested-With": "XMLHttpRequest", Referer: referer },
    redirect: "follow",
  });
  if (!response?.ok) {
    if (process.env.PROVIDER_DEBUG === "1") console.log("[coflix] player →", response?.status ?? "échec");
    return [];
  }
  try {
    const payload = JSON.parse(response.text) as { status?: boolean; message?: CoflixServer[] | string };
    if (!payload.status || !Array.isArray(payload.message)) return [];
    return payload.message.filter((entry) => typeof entry.server_link === "string");
  } catch {
    return [];
  }
}

export async function extractCoflixStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { titles, mediaType, season, episode, signal } = context;
  if (titles.length === 0) return [];

  const wantedPath = mediaType === "movie" ? "/film/" : "/serie/";
  const candidates = (await search(titles, signal)).filter((candidate) => candidate.url.toLowerCase().includes(wantedPath));
  if (candidates.length === 0) {
    if (process.env.PROVIDER_DEBUG === "1") console.log("[coflix] aucune fiche pour", titles[0]);
    return [];
  }

  // Les saisons sont des fiches distinctes (`one-piece-saison-2-vf`) : on
  // essaie les meilleures correspondances, la bonne saison est celle dont la
  // liste d'épisodes contient le numéro demandé.
  const wantedSeason = mediaType === "movie" ? null : Math.max(1, season ?? 1);
  const wantedEpisode = Math.max(1, episode ?? 1);

  for (const candidate of candidates.slice(0, 4)) {
    if (signal.aborted) break;
    const page = await fetchText(candidate.url, {
      timeoutMs: 12_000,
      signal,
      headers: { "User-Agent": UA, "Accept-Language": "fr-FR,en-US;q=0.7,en;q=0.3" },
      redirect: "follow",
    });
    if (!page?.ok) continue;
    const { movieId, episodeId } = readWatchPage(page.text);
    const sourceYear = readAiredYear(page.text);
    // Le titre seul confond parfois deux adaptations (One Piece anime 1999 et
    // live action 2023). Quand les deux fiches donnent une année, refuse cette
    // identité différente au lieu d'envoyer un flux du même nom.
    if (!hasCompatibleReleaseYear(context, sourceYear)) {
      if (process.env.PROVIDER_DEBUG === "1") {
        console.log("[coflix] année incompatible", candidate.slug, sourceYear, "≠", context.firstAirDate ?? context.year);
      }
      continue;
    }


    let target = episodeId;
    if (wantedSeason !== null && movieId) {
      // Série : le slug doit désigner la saison demandée quand il la nomme.
      const named = candidate.slug.match(/saison[- ]?(\d+)/i);
      if (named && Number(named[1]) !== wantedSeason) continue;
      const episodes = await listEpisodes(movieId, signal);
      if (episodes.length === 0) continue;
      const match = episodes.find((entry) => entry.number === wantedEpisode);
      if (!match) continue;
      target = match.id;
    }
    if (!target) continue;

    const servers = await serversFor(target, candidate.url, signal);
    if (servers.length === 0) continue;

    const streams: ProviderStream[] = [];
    for (const server of servers) {
      const link = server.server_link;
      if (!link || !/^https?:\/\//i.test(link)) continue;
      const host = (() => {
        try {
          return new URL(link).host.replace(/^www\./, "");
        } catch {
          return "embed";
        }
      })();
      const language = languageOf(candidate.slug, server.version);
      streams.push({
        url: link,
        provider: "coflix",
        source: `Coflix · ${host.split(".")[0]}`,
        language: language ?? "vf",
        needsTrackProof: !language,
        title: `${titles[0] ?? ""} ${wantedSeason === null ? "film" : `S${wantedSeason}E${wantedEpisode}`} ${language === "vf" ? "VF" : "VOSTFR"}`.trim(),
        seasonNumber: wantedSeason ?? undefined,
        episodeNumber: wantedSeason === null ? undefined : wantedEpisode,
        providerSeason: wantedSeason ?? undefined,
        providerEpisode: wantedSeason === null ? undefined : wantedEpisode,
        tmdbSeason: wantedSeason ?? undefined,
        tmdbEpisode: wantedSeason === null ? undefined : wantedEpisode,
        // Les hébergeurs de Coflix (dood, uqload…) exigent le Referer du site.
        resolveHeaders: { Referer: `${SITE}/`, "User-Agent": UA },
      });
    }
    if (process.env.PROVIDER_DEBUG === "1") {
      console.log("[coflix]", candidate.slug, "→", streams.length, "serveur(s)", streams.map((s) => s.source).join(", "));
    }
    // Une fiche qui donne des serveurs suffit : les autres sont des doublons
    // (VF et VOSTFR sont deux fiches distinctes, on les garde toutes les deux).
    if (streams.length > 0) return streams;
  }

  return [];
}

export const __coflixInternals = { scoreTitle, cleanSlug, languageOf, readWatchPage, readAiredYear };
