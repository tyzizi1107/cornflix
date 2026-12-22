import { audioIndex, singleVersion } from "../audio-language";
/**
 * Miaw (`miaw.tv`) — films, séries et animés, VF et VOSTFR.
 *
 * Le site est en Next.js (App Router) : les fiches sont rendues côté serveur et
 * les lecteurs sont **dans le HTML**, sérialisés dans le payload RSC. Aucune
 * API à appeler, aucun BotBlocker : deux `fetch` suffisent.
 *
 *   1. `GET /api/search?q=<titre>` → JSON
 *      `{ data: { titles: [{ kind: "series"|"movie", id: <tmdbId>, slug, title, year, available }] } }`
 *      `id` **est** le `tmdbId` : le contrôle de cohérence est exact, donc
 *      aucun homonyme possible.
 *   2. `GET /series/<slug>/episode/<n>/saison/<s>` (ou `/movies/<slug>`) → HTML
 *      contenant `"players":[{ entryId, type, language, name, src, … }]`.
 *
 * Chaque `player` est un flux possible, mais tous ne sont pas jouables :
 *
 * - `type: "blink"` avec `src: "/api/uqload/hd/<code>.m3u8"` → **master HLS
 *   direct**, la seule entrée qui ne demande aucune résolution d'embed.
 * - `type: "moviez"` → page `/player2` de `api.moviez.ac` ; son JavaScript
 *   échange un jeton (`window.P2.t`, valable 15 min) contre le vrai `hls` en
 *   `POST /api/v2/stream { t }`. Résolu ici : c'est du HLS uqload, sans pub.
 * - `type: "embed"` / `"vidzy"` → iframes (fxpy, fluxora, wave, cinesrc,
 *   vidcore, vidzy). Laissées de côté : ce sont des embeds tiers à déjouer,
 *   et `vidzy` est justement la source qu'on a désactivée pour sa coupure.
 *
 * Numérotation : Miaw numérote comme TMDB dans l'URL (`?saison=2` liste les
 * épisodes 62 à 77 de One Piece), mais `context.episode` arrive parfois en
 * absolu. On tente donc les deux, et on vérifie la saison renvoyée par le
 * payload avant de garder le flux.
 */

import { resolveProviderStream, unpackScripts, masterAudioTracks } from "./resolvers";
import { BASE_HEADERS, BROWSER_UA, fetchText, normalizeTitle, hasCompatibleReleaseYear, type ProviderContext, type ProviderLanguage, type ProviderStream } from "./types";

const SITE = "https://miaw.tv";
const MOVIEZ = "https://api.moviez.ac";

function audioFromPlaylist(playlist?: string): ProviderStream["tracks"] {
  const audio = masterAudioTracks(playlist ?? "");
  if (!audio.length) return undefined;
  const audioLanguages = audio.map(track => track.lang);
  return { audio: audio.map(track => track.name), audioLanguages, playback: singleVersion(audioLanguages) };
}


/**
 * Le flux d'un épisode tel que le sert **uqload directement** (embed
 * `uqload.vc/embed-<code>.html`).
 *
 * Mesuré : la page de Miaw `/api/uqload/hd/<code>.m3u8` renvoie une
 * bande-annonce de 30 s qui porte la pub de uqload ; l'embed uqload, lui,
 * délivre la page complète (29 Ko, script « packer ») puis un master de
 * **1 500 s** en 360p / 720p / 1080p — la vraie durée de l'épisode. C'est donc
 * ce chemin-là qu'on prend pour uqload, jamais le master de Miaw.
 */
async function resolveUqloadEmbed(pageUrl: string, signal?: AbortSignal): Promise<{ url: string; qualities: string[]; tracks?: ProviderStream["tracks"] } | null> {
  // La page uqload doit être lue SANS Referer (elle refuse celui d'un autre site).
  const response = await fetchText(pageUrl, {
    headers: { ...BASE_HEADERS, Accept: "text/html", "User-Agent": BROWSER_UA },
    signal,
    timeoutMs: 10_000,
  });
  if (!response?.ok) return null;
  const unpacked = unpackScripts(response.text);
  for (const body of [...unpacked, response.text]) {
    const master = /https?:[^"'\s]+\.m3u8[^"'\s]*/.exec(body)?.[0]?.replace(/\\\//g, "/");
    if (!master) continue;
    // Le master ne déclare pas ses résolutions dans la page : il faut le LIRE.
    // Sans Referer (uqload le refuse), c'est lui qui annonce 360p/720p/1080p.
    const playlist = await fetchText(master, {
      headers: { "User-Agent": BROWSER_UA, Accept: "*/*" },
      signal,
      timeoutMs: 8_000,
    });
    const heights = [...(playlist?.text ?? "").matchAll(/RESOLUTION=\d+x(\d+)/g)]
      .map((match) => Number.parseInt(match[1] ?? "0", 10))
      .filter((value) => Number.isFinite(value) && value > 0);
    const qualities = [...new Set(heights)].sort((a, b) => b - a).map((value) => `${value}p`);
    return { url: master, qualities, tracks: audioFromPlaylist(playlist?.text) };
  }
  return null;
}

/**
 * Second flux de Miaw pour le même épisode : `/api/ansembed/hd/<code>.m3u8`.
 *
 * Mesuré sur One Piece S23E1156 : la route répond **302** vers un master HLS
 * (`prx-…vmpx.online/hls2/…/master.m3u8`) qui déclare 1080p / 720p / 480p. Il
 * ne faut PAS suivre la redirection soi-même : on garde l'URL Miaw, le proxy du
 * lecteur s'occupe de la suite avec le bon Referer. C'est ce flux qui prend le
 * relais quand uqload est en panne.
 */
async function resolveAnsembed(pageUrl: string, signal?: AbortSignal): Promise<{ url: string; qualities: string[]; tracks?: ProviderStream["tracks"] } | null> {
  const response = await fetchText(pageUrl, {
    headers: { ...BASE_HEADERS, Accept: "*/*", "User-Agent": BROWSER_UA, Referer: `${SITE}/` },
    redirect: "follow",
    signal,
    timeoutMs: 8_000,
  });
  // `fetchText` suit la redirection : on lit les qualités dans le master obtenu.
  if (!response?.ok) return null;
  const text = response.text;
  if (!text.includes("#EXTM3U")) return null;
  const heights = [...text.matchAll(/RESOLUTION=\d+x(\d+)/g)]
    .map((match) => Number.parseInt(match[1] ?? "0", 10))
    .filter((value) => Number.isFinite(value) && value > 0);
  const qualities = [...new Set(heights)].sort((a, b) => b - a).map((value) => `${value}p`);
  return { url: response.url, qualities, tracks: audioFromPlaylist(text) };
}

/**
 * Lecteur `fxpy` de Miaw (`watch.fxpy.cc/serie/<tmdb>/<s>/<e>/<langue>`).
 *
 * Deux étapes, mesurées sur The Blue Road S1E1 :
 *   1. la page fxpy ne contient qu'une iframe `/raw?u=<embed>&t=<jeton>` ;
 *   2. `/raw` renvoie le HTML du lecteur vidzy avec `src: "…master.m3u8"`.
 * Le master obtenu ne sert qu'une seule qualité (480p) : c'est ce que le site
 * sert, on ne peut pas demander mieux.
 */
async function resolveFxpy(src: string, signal?: AbortSignal): Promise<{ url: string; qualities: string[]; tracks?: ProviderStream["tracks"] } | null> {
  const page = await fetchText(src, {
    headers: { ...BASE_HEADERS, "User-Agent": BROWSER_UA, Referer: `${SITE}/` },
    signal,
    timeoutMs: 8_000,
  });
  if (!page?.ok) return null;
  const raw = /\/raw\?u=([^"'&]+)&(?:amp;)?t=([^"'&]+)/.exec(page.text);
  if (!raw) return null;
  const rawUrl = `https://watch.fxpy.cc/raw?u=${raw[1]}&t=${raw[2]}`;
  const player = await fetchText(rawUrl, {
    headers: { ...BASE_HEADERS, "User-Agent": BROWSER_UA, Referer: "https://watch.fxpy.cc/" },
    signal,
    timeoutMs: 10_000,
  });
  if (!player?.ok) return null;
  const master = /(?:src|file)\s*[:=]\s*["']([^"']+\.m3u8[^"']*)["']/.exec(player.text)?.[1];
  if (!master || !/^https?:\/\//.test(master)) return null;
  // Le lecteur sert aussi un « troll » (bande-annonce) : jamais celui-là.
  if (/\/troll\//i.test(master)) return null;
  const qualities: string[] = [];
  const head = await fetchText(master, { headers: { ...BASE_HEADERS, "User-Agent": BROWSER_UA }, signal, timeoutMs: 8_000 });
  if (head?.ok) {
    for (const match of head.text.matchAll(/RESOLUTION=\d+x(\d+)/g)) qualities.push(`${match[1]}p`);
  }
  return { url: master, qualities: [...new Set(qualities)], tracks: audioFromPlaylist(head?.text) };
}

type MiawSearchItem = {
  kind?: string;
  id?: number;
  slug?: string;
  title?: string;
  year?: number;
  available?: boolean;
};

type MiawSearchResponse = { data?: { titles?: MiawSearchItem[] } };

type MiawPlayer = {
  entryId?: string;
  type?: string;
  language?: string;
  name?: string;
  src?: string;
  host?: string;
};

/** `language: "vf" | "vostfr" | "vo"` → la langue qu'on sait étiqueter. */
function toLanguage(value: string | undefined): ProviderLanguage | null {
  const raw = (value ?? "").toLowerCase();
  if (raw === "vf") return "vf";
  if (raw === "vostfr") return "vostfr";
  // « vo » ne garantit pas de sous-titres français.
  return null;
}

async function getJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  const response = await fetchText(url, {
    headers: { ...BASE_HEADERS, Accept: "application/json" },
    signal,
    timeoutMs: 6_000,
  });
  if (!response?.ok) return null;
  try {
    return JSON.parse(response.text) as T;
  } catch {
    return null;
  }
}

async function getHtml(url: string, signal: AbortSignal): Promise<string | null> {
  const response = await fetchText(url, {
    headers: { ...BASE_HEADERS, Accept: "text/html" },
    signal,
    timeoutMs: 10_000,
  });
  if (!response?.ok) return null;
  return response.text;
}

/**
 * Extrait `"players":[…]` du payload RSC.
 *
 * Les objets y sont échappés (`\"`) et l'ordre des clés n'est pas garanti :
 * on isole le tableau par comptage de crochets, puis on découpe sur `{`.
 */
function parsePlayers(html: string): MiawPlayer[] {
  const text = html.replace(/\\"/g, '"');
  const start = text.indexOf('"players":[');
  if (start < 0) return [];
  const open = text.indexOf("[", start);
  let depth = 0;
  let end = open;
  for (let i = open; i < text.length; i += 1) {
    const char = text[i];
    if (char === "[") depth += 1;
    else if (char === "]") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  const body = text.slice(open + 1, end);
  const players: MiawPlayer[] = [];
  // Chaque lecteur commence par `{"entryId"` ; on découpe là.
  for (const chunk of body.split(/(?=\{"entryId")/)) {
    if (!chunk.includes('"entryId"')) continue;
    const pick = (key: string) => new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`).exec(chunk)?.[1];
    players.push({
      entryId: pick("entryId"),
      type: pick("type"),
      language: pick("language"),
      name: pick("name"),
      src: pick("src")?.replace(/\\u0026/g, "&"),
      host: pick("host"),
    });
  }
  return players;
}

/** Saison/épisode que la page déclare réellement (`tmdbId`, `season`, `episode`). */
function parseTarget(html: string): { tmdbId: number | null; season: number | null; episode: number | null } {
  const text = html.replace(/\\"/g, '"');
  const target = /"target":\{([^}]{0,200})\}/.exec(text)?.[1];
  const num = (key: string) => {
    const value = new RegExp(`"${key}":(\\d+)`).exec(target ?? "")?.[1];
    return value ? Number(value) : null;
  };
  // Le front Miaw récent expose SxxEyy dans le <title> plutôt que dans
  // l'ancien objet `target`. On s'en sert comme second garde-fou de route.
  const pageTitle = /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] ?? "";
  const titleEpisode = /\bS(\d+)E(\d+)\b/i.exec(pageTitle);
  return {
    tmdbId: num("tmdbId"),
    season: num("season") ?? (titleEpisode ? Number(titleEpisode[1]) : null),
    episode: num("episode") ?? (titleEpisode ? Number(titleEpisode[2]) : null),
  };
}

/**
 * `api.moviez.ac` : le lecteur ne joue rien tant que le jeton de la page n'a
 * pas été échangé. `POST /api/v2/stream { t }` rend le vrai master HLS.
 */
async function resolveMoviez(pageUrl: string, signal: AbortSignal): Promise<{ url: string; qualities: string[]; tracks?: ProviderStream["tracks"] } | null> {
  const html = await getHtml(pageUrl, signal);
  if (!html) return null;
  const token = /"t":\s*"([^"]+)"/.exec(html)?.[1];
  if (!token) return null;
  const response = await fetchText(`${MOVIEZ}/api/v2/stream`, {
    method: "POST",
    headers: {
      ...BASE_HEADERS,
      Accept: "application/json",
      "Content-Type": "application/json",
      Referer: pageUrl,
      Origin: MOVIEZ,
    },
    body: JSON.stringify({ t: token }),
    signal,
    timeoutMs: 10_000,
  });
  if (!response?.ok) return null;
  try {
    const payload = JSON.parse(response.text) as { hls?: string; duration?: number };
    if (!payload.hls || !/^https?:\/\//.test(payload.hls)) return null;
    // Qualités : le master de Moviez ne les annonce pas dans la page, il faut
    // le lire. `duration` (1 416 s pour One Piece S23E1) confirme au passage
    // qu'on a bien l'épisode et pas la bande-annonce.
    const playlist = await fetchText(payload.hls, {
      headers: { "User-Agent": BROWSER_UA, Accept: "*/*" },
      signal,
      timeoutMs: 8_000,
    });
    const heights = [...(playlist?.text ?? "").matchAll(/RESOLUTION=\d+x(\d+)/g)]
      .map((match) => Number.parseInt(match[1] ?? "0", 10))
      .filter((value) => Number.isFinite(value) && value > 0);
    const qualities = [...new Set(heights)].sort((a, b) => b - a).map((value) => `${value}p`);
    return { url: payload.hls, qualities, tracks: audioFromPlaylist(playlist?.text) };
  } catch {
    return null;
  }
}

export async function extractMiawStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { titles, season, episode, mediaType, tmdbId, signal } = context;
  const query = titles[0];
  if (!query) return [];

  // 1. Recherche. `id` est le tmdbId : on garde la fiche EXACTE, rien d'autre.
  const search = await getJson<MiawSearchResponse>(`${SITE}/api/search?q=${encodeURIComponent(query)}`, signal);
  const found = search?.data?.titles ?? [];
  const wantedKind = mediaType === "tv" ? "series" : "movie";
  const exact = found.find((item) => item.id === tmdbId
    && item.available !== false
    && (item.kind ?? wantedKind) === wantedKind
    && hasCompatibleReleaseYear(context, item.year));
  if (!exact?.slug) return [];

  // 2. Page de lecture. La numérotation de Miaw suit TMDB, mais `episode`
  //    peut arriver en absolu : on tente la valeur telle quelle puis l'absolu.
  const pageUrls: string[] = [];
  if (mediaType === "tv") {
    const candidates = new Set<number>([Number(episode ?? 1)]);
    if (context.absoluteEpisode) candidates.add(context.absoluteEpisode);
    for (const number of candidates) {
      pageUrls.push(`${SITE}/series/${exact.slug}/episode/${number}/saison/${season ?? 1}`);
    }
  } else {
    // Les films ont leur page de lecture à part (`/film/<slug>/regarder`),
    // la fiche `/film/<slug>` ne contient aucun lecteur.
    pageUrls.push(`${SITE}/film/${exact.slug}/regarder`);
  }

  for (const [candidateIndex, pageUrl] of pageUrls.entries()) {
    const html = await getHtml(pageUrl, signal);
    if (!html) continue;
    const target = parseTarget(html);
    // Garde-fou : la page doit parler du même tmdbId et du même épisode.
    if (target.tmdbId && target.tmdbId !== tmdbId) continue;
    if (mediaType === "tv" && target.season != null && target.season !== (season ?? 1)) continue;
    // Certains résultats Miaw affichent un lecteur de repli. Si la page déclare
    // un épisode, il doit correspondre au numéro de l'URL qui vient d'être testée.
    const expectedPageEpisode = [...new Set([Number(episode ?? 1), ...(context.absoluteEpisode ? [context.absoluteEpisode] : [])])][candidateIndex];
    if (mediaType === "tv" && target.episode != null && expectedPageEpisode != null && target.episode !== expectedPageEpisode) continue;

    const players = parsePlayers(html);
    if (players.length === 0) continue;

    // `taunt/promo` : uqload sert une bande-annonce publicitaire de 30 s à la
    // place de l'épisode quand on lui présente le Referer du site émetteur
    // (le proxy le retire, voir `REFERER_SENSITIVE_HOSTS`). Ce qui arrive ici
    // est une URL déjà résolue : on écarte la promo par prudence.
    const isPromo = (value: string) => /\/taunt\/promo\//i.test(value);
    const resolved = await Promise.allSettled(players.map(async (player): Promise<ProviderStream | null> => {
      const language = toLanguage(player.language);
      const src = player.src;
      if (!language || !src) return null;

      let url: string | null = null;
      let qualities: string[] = [];
      let tracks: ProviderStream["tracks"];
      let masterUrl: string | null = null;
      // Objet minimal pour les résolveurs génériques (`resolveProviderStream`).
      const playerStream: ProviderStream = {
        url: src,
        provider: "miaw",
        source: player.name ? `Miaw · ${player.name}` : "Miaw",
        language,
        format: "hls",
        title: query,
        seasonNumber: target.season ?? season,
        episodeNumber: target.episode ?? episode,
        host: player.host,
        qualities: [],
        headers: { Referer: `${SITE}/`, Origin: SITE },
      };
      // `blink` = **deux choses très différentes** :
      //   - `/api/uqload/hd/<code>.m3u8` renvoie la bande-annonce de 30 s qui
      //     met la pub de uqload → jamais joué ;
      //   - `/api/miwav/hd/<code>.m3u8` est un vrai master (épisode entier,
      //     pistes audio fr + ja).
      if (player.type === "blink" && /^\/api\/miwav\/.+\.m3u8/.test(src)) {
        url = `${SITE}${src}`;
      } else if (/^https?:\/\/watch\.fxpy\.cc\//.test(src)) {
        const found = await resolveFxpy(src, signal);
        tracks = found?.tracks;
        url = found?.url ?? null;
        if (found) qualities = found.qualities;
      } else if (player.type === "vidzy" || /^https?:\/\/vidzy\.(?:org|cc)\//.test(src)) {
        // Vidzy : la page `vidzy.org/serie/<tmdb>/<s>/<e>/<langue>` porte une
        // iframe `vidzy.cc/embed-<code>.html`, dont le lecteur déclare le vrai
        // master HLS signé (`u14.vidzy.org/hls2/…/master.m3u8?t=…`).
        // Mesuré : épisode ENTIER (23 min, 138 segments, 480p), pistes audio
        // fr + ja, aucun découpage. Le `…/troll/master.m3u8` de la page est la
        // bande-annonce publicitaire : `resolveProviderStream` l'écarte déjà.
        // `- avec pub` dans le nom du lecteur : c'est Miaw qui l'annonce, le
        // flux lui-même est le même que celui de CineRegal.
        // `format` doit être absent : avec `format: "hls"`, `resolveProviderStream`
        // renvoie l'URL telle quelle au lieu de la résoudre (branche « déjà
        // direct ») — on ne récoltait alors que l'iframe `vidzy.org/…`.
        const found = await resolveProviderStream({ ...playerStream, format: undefined, url: src }, signal);
        url = found?.url ?? null;
        if (found) { qualities = found.qualities ?? []; tracks = found.tracks; masterUrl = found.masterUrl ?? null; }
      } else if (player.type === "moviez" && /^https?:\/\/api\.moviez\.ac\//.test(src)) {
        const found = await resolveMoviez(src, signal);
        // Moviez peut servir la VO brute derrière le bouton VF de la fiche.
        if (language === "vf" && audioIndex(found?.tracks?.audioLanguages ?? [], "vf") < 0) return null;
        tracks = found?.tracks;
        url = found?.url ?? null;
        if (found) qualities = found.qualities;
      } else if (/^\/api\/ansembed\/.+\.m3u8$/.test(src)) {
        // Second flux du même épisode (souvent le VOSTFR quand uqload est en
        // VF) : on le résout pour avoir une roue de secours.
        const found = await resolveAnsembed(`${SITE}${src}`, signal);
        tracks = found?.tracks;
        url = found?.url ?? null;
        if (found) qualities = found.qualities;
      } else if (/^https?:\/\/(?:miaw\.tv\/api\/uqload\/v\/|(?:www\.)?uqload\.vc\/embed-)/i.test(src)) {
        // Vrai lecteur uqload (embed `uqload.vc/embed-<code>.html` déguisé) :
        // c'est lui qui sert l'épisode ENTIER, en 360p / 720p / 1080p.
        const found = await resolveUqloadEmbed(src, signal);
        // Uqload peut servir la VO brute sous le bouton VF, sans piste de doublage.
        // On écarte alors ce lien sans le déplacer vers les versions sous-titrées.
        if (language === "vf" && audioIndex(found?.tracks?.audioLanguages ?? [], "vf") < 0) return null;
        tracks = found?.tracks;
        url = found?.url ?? null;
        if (found) qualities = found.qualities;
      }
      // Les autres types sont des embeds tiers (fxpy, fluxora, wave, cinesrc,
      // vidcore, vidzy) : non résolus ici.
      if (!url || isPromo(url)) return null;
      const stream: ProviderStream = {
        burnedInFrench: language === "vostfr" && src.startsWith("/api/ansembed/"),
        url: masterUrl || url,
        tracks,
        provider: "miaw",
        source: player.name ? `Miaw · ${player.name}` : "Miaw",
        language,
        format: "hls",
        title: `${exact.title ?? query}${mediaType === "tv" ? ` S${target.season ?? season}E${target.episode ?? episode}` : ""} ${language === "vf" ? "VF" : "VOSTFR"}`,
        seasonNumber: target.season ?? season,
        episodeNumber: target.episode ?? episode,
        host: player.host,
        qualities,
        // Le CDN uqload vérifie le Referer ; Miaw envoie le sien.
        headers: { Referer: `${SITE}/`, Origin: SITE },
      };
      context.onStream?.(stream);
      return stream;
    }));
    const streams: ProviderStream[] = [];
    const seen = new Set<string>();
    for (const entry of resolved) {
      if (entry.status !== "fulfilled" || !entry.value) continue;
      const key = entry.value.url + "|" + entry.value.language;
      if (seen.has(key)) continue;
      seen.add(key);
      streams.push(entry.value);
    }

    if (streams.length > 0) return streams;
  }

  return [];
}

export const __miawInternals = { parsePlayers, parseTarget, toLanguage, normalizeTitle };
