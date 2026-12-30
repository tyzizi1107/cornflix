import { audioIndex, singleVersion } from "../audio-language";
import { impersonateRequest } from "../impersonate";
import { readPageData } from "../miaw-page";
import { resolveProviderStream, unpackScripts, masterAudioTracks } from "./resolvers";
import { playlistVideoCodec, resolveHeiwaStreams } from "./miaw-extra";
import { BASE_HEADERS, BROWSER_UA, fetchText, hostRequiresImpersonation, normalizeTitle, hasCompatibleReleaseYear, type ProviderContext, type ProviderLanguage, type ProviderStream } from "./types";

const SITE = "https://miaw.tv";
const MOVIEZ = "https://api.moviez.ac";

function audioFromPlaylist(playlist?: string): ProviderStream["tracks"] {
  const tracks: NonNullable<ProviderStream["tracks"]> = {};
  const audio = masterAudioTracks(playlist ?? "");
  if (audio.length) {
    const audioLanguages = audio.map(track => track.lang);
    tracks.audio = audio.map(track => track.name);
    tracks.audioLanguages = audioLanguages;
    tracks.playback = singleVersion(audioLanguages);
  }
  const codec = playlistVideoCodec(playlist);
  if (codec) tracks.videoCodec = codec;
  return Object.keys(tracks).length ? tracks : undefined;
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
    // Un embed retiré peut encore renvoyer une URL de master valide en forme
    // mais répondre 404 (« Not Found ») : ce n'est pas un flux jouable.
    if (!playlist?.ok || !playlist.text.includes("#EXTM3U")) continue;
    const heights = [...(playlist?.text ?? "").matchAll(/RESOLUTION=\d+x(\d+)/g)]
      .map((match) => Number.parseInt(match[1] ?? "0", 10))
      .filter((value) => Number.isFinite(value) && value > 0);
    const qualities = [...new Set(heights)].sort((a, b) => b - a).map((value) => `${value}p`);
    return { url: master, qualities, tracks: audioFromPlaylist(playlist?.text) };
  }
  return null;
}

function parseBlinkMp4(bytes: Buffer, contentRange: string, url: string) {
  if (!/^bytes 0-8191\/\d+$/i.test(contentRange)) return null;
  if (bytes.length !== 8192 || bytes.toString("ascii", 4, 8) !== "ftyp") return null;
  // Dans la première description vidéo, la largeur et la hauteur suivent
  // le type de codec. Ne pas confondre avec les marques du bloc ftyp.
  const video = bytes.indexOf("vide");
  const stsd = video < 0 ? -1 : bytes.indexOf("stsd", video);
  const entry = stsd + 16;
  const valid = stsd >= 0 && entry + 32 <= bytes.length;
  const codec = valid ? bytes.toString("ascii", entry, entry + 4) : "";
  const height = valid ? bytes.readUInt16BE(entry + 30) : 0;
  return {
    url,
    qualities: height >= 144 && height <= 4320 ? [`${height}p`] : [],
    tracks: codec === "hvc1" || codec === "hev1" ? { videoCodec: codec } : undefined,
  };
}

/**
 * Blink ne donne pas d’extension. Valider le conteneur sans télécharger le film.
 *
 * En production, `miaw.tv/api/blink/v/…` est derrière Cloudflare : le `fetch`
 * Node reçoit 403 depuis Render. On retente alors avec l'empreinte navigateur,
 * sinon tous les lecteurs Blink (souvent la seule VF d'un film) disparaissent.
 */
async function resolveBlinkMp4(pageUrl: string, signal: AbortSignal) {
  const headers = { Accept: "video/mp4", Range: "bytes=0-8191" };
  if (!hostRequiresImpersonation(pageUrl)) {
    const request = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
    try {
      const response = await fetch(pageUrl, { signal: request, cache: "no-store", headers });
      if (![401, 403, 429, 451, 503].includes(response.status)) {
        try {
          if (response.status !== 206) return null;
          const bytes = Buffer.from(await response.arrayBuffer());
          return parseBlinkMp4(bytes, response.headers.get("content-range") ?? "", response.url);
        } finally {
          if (!response.bodyUsed) await response.body?.cancel();
        }
      }
      try { await response.body?.cancel(); } catch { /* réponse bloquée */ }
    } catch {
      // Réseau ou timeout : on tente quand même l'empreinte navigateur.
    }
  }
  const relayed = await impersonateRequest(pageUrl, {
    headers,
    timeoutMs: 8000,
    signal,
    followRedirects: true,
  });
  if (!relayed || relayed.status !== 206) return null;
  return parseBlinkMp4(relayed.body, relayed.headers["content-range"] ?? "", relayed.finalUrl || pageUrl);
}

// Une playlist peut répondre 200 alors que ses segments sont inaccessibles.
// N’écarter le flux que sur un refus explicite, sans ralentir les autres lecteurs.
async function blockedSegment(master: string, base: string, signal: AbortSignal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(3500)]);
  const firstUrl = (body: string, parent: string) => {
    const line = body.split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith("#"));
    if (!line) return null;
    const url = new URL(line, parent);
    return url.origin === new URL(base).origin ? url.href : null;
  };
  try {
    let url = firstUrl(master, base);
    if (!url) return false;
    if (master.includes("#EXT-X-STREAM-INF")) {
      const variant = await fetchText(url, { signal: timeout });
      if (!variant?.ok) return [401, 403, 404, 410].includes(variant?.status ?? 0);
      url = firstUrl(variant.text, url);
      if (!url) return false;
    }
    const segment = await fetch(url, { signal: timeout, redirect: "manual", cache: "no-store" });
    await segment.body?.cancel();
    return [401, 403, 404, 410].includes(segment.status);
  } catch {
    return false;
  }
}

/** Le lecteur SHA publie une liste de sources HLS dans sa page vidéo. */
async function resolveSharecloudy(pageUrl: string, signal: AbortSignal) {
  const page = await fetchText(pageUrl, { signal, redirect: "follow", timeoutMs: 5500 });
  if (!page?.ok) return null;
  const sources = /\bsources\s*:\s*\[([^\]]{1,16000})\]/i.exec(page.text)?.[1];
  if (!sources) return null;
  for (const match of sources.matchAll(/\bfile\s*:\s*["']([^"']+)["']/gi)) {
    const media = URL.parse(match[1].replace(/\\\//g, "/"), page.url);
    if (!media || media.protocol !== "https:" || !/\.m3u8$/i.test(media.pathname)) continue;
    if (!/(^|\.)(?:vrodaz\.com|sharecloudy\.com|miwav\.net)$/i.test(media.hostname)) continue;
    const found = await resolveMiawHls(media.href, signal);
    if (found) return found;
  }
  return null;
}

async function resolveMiawHls(pageUrl: string, signal: AbortSignal): Promise<{ url: string; qualities: string[]; tracks?: ProviderStream["tracks"] } | null> {
  const response = await fetchText(pageUrl, {
    headers: { ...BASE_HEADERS, Accept: "*/*", "User-Agent": BROWSER_UA, Referer: `${new URL(pageUrl).origin}/` },
    redirect: "follow",
    signal,
    timeoutMs: 8_000,
  });
  // `fetchText` suit la redirection : on lit les qualités dans le master obtenu.
  if (!response?.ok) return null;
  const text = response.text;
  if (!text.includes("#EXTM3U")) return null;
  if (new URL(pageUrl).pathname.startsWith("/api/ansembed/") &&
      await blockedSegment(text, response.url, signal)) return null;
  const heights = [...text.matchAll(/RESOLUTION=\d+x(\d+)/g)]
    .map((match) => Number.parseInt(match[1] ?? "0", 10))
    .filter((value) => Number.isFinite(value) && value > 0);
  const qualities = [...new Set(heights)].sort((a, b) => b - a).map((value) => `${value}p`);
  const tracks = audioFromPlaylist(text) ?? {};
  // Ces lecteurs publient des fichiers VTT à la place des listes de segments HLS.
  if (new URL(pageUrl).hostname === "free.finepulfe.xyz") {
    tracks.directWebVtt = true;
    tracks.subtitles = text.split(/\r?\n/).flatMap(line => {
      if (!line.startsWith("#EXT-X-MEDIA:") || !line.includes("TYPE=SUBTITLES")) return [];
      const uri = /URI="([^"]+)"/.exec(line)?.[1];
      if (!uri || !/LANGUAGE="(?:fr|fre|fra)"/i.test(line)) return [];
      const target = new URL(uri, response.url);
      if (target.origin !== new URL(response.url).origin) return [];
      return [{ language: "fr", label: "Français", url: target.href }];
    });
  }
  return { url: response.url, qualities, tracks };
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
  const raw = (value ?? "").trim().toLowerCase();
  if (raw === "vf") return "vf";
  if (raw === "vostfr") return "vostfr";
  // « vo » ne garantit pas de sous-titres français.
  return null;
}

async function getJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  const response = await fetchText(url, {
    headers: {
      ...BASE_HEADERS,
      Accept: "application/json",
      Referer: `${SITE}/`,
      Origin: SITE,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
    },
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
    headers: {
      ...BASE_HEADERS,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      Referer: `${SITE}/`,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
      "Upgrade-Insecure-Requests": "1",
    },
    signal,
    timeoutMs: 10_000,
  });
  if (!response?.ok) return null;
  return response.text;
}

/**
 * Identité d'un média pour dédoublonner les lecteurs Miaw : plusieurs
 * entrées (plusieurs uqload, moviez, heiwastream) retombent sur le même
 * master signé, seul le jeton de query change. On compare le chemin pour les
 * playlists HLS ; les URL relais (`/api/v1/flux?u=…`) gardent toute leur query.
 */
function mediaKey(url: string): string {
  try {
    const parsed = new URL(url);
    if (/\/hls2\//i.test(parsed.pathname) || /\.m3u8$/i.test(parsed.pathname)) {
      return `${parsed.origin}${parsed.pathname}`;
    }
  } catch { /* URL invalide : clé brute */ }
  return url;
}

/** Le tableau peut être réparti sur plusieurs fragments Next et contenir des objets imbriqués. */
function parsePlayers(html: string): MiawPlayer[] {
  const text = readPageData(html) || html.replace(/\\"/g, '"');
  const start = /"players"\s*:\s*\[/.exec(text);
  if (!start) return [];
  const open = start.index + start[0].length - 1;
  let depth = 0;
  let quoted = false;
  for (let i = open; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === "\\") { i++; continue; }
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === "[") depth++;
    if (char === "]" && --depth === 0) {
      try {
        const players: MiawPlayer[] = JSON.parse(text.slice(open, i + 1));
        return players.filter(p => typeof p?.src === "string" && typeof p.language === "string");
      } catch { return []; }
    }
  }
  return [];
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
    if (!playlist?.ok || !playlist.text.includes("#EXTM3U")) return null;
    const heights = [...(playlist?.text ?? "").matchAll(/RESOLUTION=\d+x(\d+)/g)]
      .map((match) => Number.parseInt(match[1] ?? "0", 10))
      .filter((value) => Number.isFinite(value) && value > 0);
    const qualities = [...new Set(heights)].sort((a, b) => b - a).map((value) => `${value}p`);
    return { url: payload.hls, qualities, tracks: audioFromPlaylist(playlist?.text) };
  } catch {
    return null;
  }
}

// Le slug est commun à toutes les saisons. Les liens vidéo, eux, restent temporaires.
const titleCache = new Map<string, { at: number; item: MiawSearchItem }>();

export async function extractMiawStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { titles, season, episode, mediaType, tmdbId, signal } = context;
  const site = new URL(context.providerSite || SITE).origin;
  const query = titles[0];
  if (!query) return [];
  const wantedSeason = season ?? 1;
  const wantedEpisode = episode ?? 1;
  const tmdbMeta = mediaType === "tv"
    ? { tmdbSeason: wantedSeason, tmdbEpisode: wantedEpisode }
    : {};

  // 1. Recherche. `id` est le tmdbId : on garde la fiche EXACTE, rien d'autre.
  const wantedKind = mediaType === "tv" ? "series" : "movie";
  const key = `${site}|${wantedKind}|${tmdbId}`;
  const cached = titleCache.get(key);
  let exact = cached && Date.now() - cached.at < 15 * 60_000 ? cached.item : null;
  if (!exact) {
    const search = await getJson<MiawSearchResponse>(`${site}/api/search?q=${encodeURIComponent(query)}`, signal);
    exact = search?.data?.titles?.find(item => item.id === tmdbId
      && item.available !== false
      && (item.kind ?? wantedKind) === wantedKind
      && hasCompatibleReleaseYear(context, item.year));
    if (!exact?.slug) return [];
    titleCache.set(key, { at: Date.now(), item: exact });
    if (titleCache.size > 256) titleCache.delete(titleCache.keys().next().value!);
  }

  // 2. Page de lecture. La numérotation de Miaw suit TMDB, mais `episode`
  //    peut arriver en absolu : on tente la valeur telle quelle puis l'absolu.
  const pageEpisodes = mediaType === "tv"
    ? [...new Set([wantedEpisode, ...(context.absoluteEpisode ? [Number(context.absoluteEpisode)] : [])])]
    : [];
  // Les films ont leur page de lecture à part (`/film/<slug>/regarder`), la
  // fiche `/film/<slug>` ne contient aucun lecteur.
  const pageUrls = mediaType === "tv"
    ? pageEpisodes.map((number) => `${site}/series/${exact.slug}/episode/${number}/saison/${wantedSeason}`)
    : [`${site}/film/${exact.slug}/regarder`];

  for (const [candidateIndex, pageUrl] of pageUrls.entries()) {
    const html = await getHtml(pageUrl, signal);
    if (!html) continue;
    const target = parseTarget(html);
    // Garde-fou : la page doit parler du même tmdbId et du même épisode.
    if (target.tmdbId && target.tmdbId !== tmdbId) continue;
    // La page doit déclarer la saison et l'épisode demandés : sans preuve, un
    // lecteur de repli pouvait servir un autre épisode du même anime.
    if (mediaType === "tv" && (target.season !== wantedSeason || target.episode !== pageEpisodes[candidateIndex])) continue;

    const uniquePlayers = new Map<string, MiawPlayer>();
    for (const player of parsePlayers(html)) {
      uniquePlayers.set(JSON.stringify([player.type, player.language, player.src]), player);
    }
    const players = [...uniquePlayers.values()];
    if (players.length === 0) continue;

    // `taunt/promo` : uqload sert une bande-annonce publicitaire de 30 s à la
    // place de l'épisode quand on lui présente le Referer du site émetteur
    // (le proxy le retire, voir `REFERER_SENSITIVE_HOSTS`). Ce qui arrive ici
    // est une URL déjà résolue : on écarte la promo par prudence.
    const isPromo = (value: string) => /\/taunt\/promo\//i.test(value);
    // Plusieurs lecteurs Miaw retombent sur le même master signé (5 uqload,
    // moviez, heiwastream) avec un jeton différent : on dédoublonne AVANT la
    // publication progressive, sinon `context.onStream` court-circuite le
    // filtre final et le lecteur reçoit plusieurs fois le même flux.
    const publishedKeys = new Set<string>();
    const publish = (stream: ProviderStream): boolean => {
      const streamKey = mediaKey(stream.url) + "|" + stream.language;
      if (publishedKeys.has(streamKey)) return false;
      publishedKeys.add(streamKey);
      context.onStream?.(stream);
      return true;
    };
    const resolved = await Promise.allSettled(players.map(async (player): Promise<ProviderStream[]> => {
      const src = player.src;
      if (!src) return [];
      const language = toLanguage(player.language);
      const source = player.name ? `Miaw · ${player.name}` : "Miaw";
      const streamTitle = (lang: ProviderLanguage) => (
        `${exact.title ?? query}${mediaType === "tv" ? ` S${target.season ?? season}E${target.episode ?? episode}` : ""} ${lang === "vf" ? "VF" : "VOSTFR"}`
      );

      // HeiwaStream : son API renvoie plusieurs fournisseurs directs (HLS ou
      // MP4) pour la langue demandée. On les publie dès qu'ils sont prêts.
      if (/heiwastream\./i.test(src) || /heiwastream/i.test(player.host ?? "")) {
        if (!language) return [];
        const found = await resolveHeiwaStreams(src, signal);
        const streams: ProviderStream[] = [];
        for (const extra of found) {
          if (isPromo(extra.url)) continue;
          const stream: ProviderStream = {
            url: extra.url,
            tracks: extra.tracks,
            provider: "miaw",
            source,
            language,
            format: extra.format,
            title: streamTitle(language),
            seasonNumber: target.season ?? season,
            episodeNumber: target.episode ?? episode,
            host: extra.host ?? player.host,
            qualities: extra.qualities,
            headers: extra.headers ?? {},
            ...tmdbMeta,
          };
          if (publish(stream)) streams.push(stream);
        }
        return streams;
      }

      let address: URL;
      try {
        address = new URL(src, site);
      } catch {
        return [];
      }

      // Miaw distingue les lecteurs VO des lecteurs VOSTFR.
      if (!language) return [];
      const local = address.origin === site || address.origin === SITE;
      let format: "hls" | "mp4" = "hls";
      let url: string | null = null;
      let qualities: string[] = [];
      let tracks: ProviderStream["tracks"];
      let masterUrl: string | null = null;
      // Objet minimal pour les résolveurs génériques (`resolveProviderStream`).
      const playerStream: ProviderStream = {
        url: src,
        provider: "miaw",
        source,
        language,
        format: "hls",
        title: query,
        seasonNumber: target.season ?? season,
        episodeNumber: target.episode ?? episode,
        host: player.host,
        qualities: [],
        headers: { Referer: `${site}/`, Origin: site },
      };
      if (local && player.type === "blink" && /^\/api\/blink\/v\/.+/.test(address.pathname)) {
        const found = await resolveBlinkMp4(address.href, signal);
        if (!found) return [];
        ({ url, tracks, qualities } = found);
        format = "mp4";
      } else if (address.protocol === "https:" && /^(?:www\.)?sharecloudy\.com$/i.test(address.hostname)) {
        const found = await resolveSharecloudy(address.href, signal);
        if (!found) return [];
        ({ url, tracks, qualities } = found);
      } else if ((local && /^\/api\/(?:miwav|ansembed)\/.+\.m3u8$/i.test(address.pathname))
        || (address.origin === "https://free.finepulfe.xyz" && address.pathname.endsWith(".m3u8"))) {
        const found = await resolveMiawHls(address.href, signal);
        if (!found) return [];
        ({ url, tracks, qualities } = found);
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
        // Un master sans piste déclarée (uqload) reste acceptable : seul un
        // master qui annonce explicitement une autre langue est écarté.
        const audio = found?.tracks?.audioLanguages ?? [];
        if (language === "vf" && audio.length > 0 && audioIndex(audio, "vf") < 0) return [];
        tracks = found?.tracks;
        url = found?.url ?? null;
        if (found) qualities = found.qualities;
      } else if (/^https?:\/\/(?:miaw\.tv\/api\/uqload\/v\/|(?:www\.)?uqload\.vc\/embed-)/i.test(src)) {
        // Vrai lecteur uqload (embed `uqload.vc/embed-<code>.html` déguisé) :
        // c'est lui qui sert l'épisode ENTIER, en 360p / 720p / 1080p.
        const found = await resolveUqloadEmbed(src, signal);
        // Uqload peut servir la VO brute sous le bouton VF, sans piste de doublage.
        // On écarte alors ce lien sans le déplacer vers les versions sous-titrées.
        // Beaucoup de masters n'annoncent aucune piste audio : ils restent valides.
        const audio = found?.tracks?.audioLanguages ?? [];
        if (language === "vf" && audio.length > 0 && audioIndex(audio, "vf") < 0) return [];
        tracks = found?.tracks;
        url = found?.url ?? null;
        if (found) qualities = found.qualities;
      }
      // Les autres types sont des embeds tiers (fluxora, wave, miammiamcine) :
      // non résolus ici.
      if (!url || isPromo(url)) return [];
      const stream: ProviderStream = {
        burnedInFrench: language === "vostfr" && local && address.pathname.startsWith("/api/ansembed/"),
        url: masterUrl || url,
        tracks,
        provider: "miaw",
        source,
        language,
        format,
        title: streamTitle(language),
        seasonNumber: target.season ?? season,
        episodeNumber: target.episode ?? episode,
        host: player.host,
        qualities,
        ...tmdbMeta,
        // Le CDN uqload vérifie le Referer ; Miaw envoie le sien.
        headers: { Referer: `${site}/`, Origin: site },
      };
      return publish(stream) ? [stream] : [];
    }));
    const streams: ProviderStream[] = [];
    const seen = new Set<string>();
    for (const entry of resolved) {
      if (entry.status !== "fulfilled") continue;
      for (const value of entry.value) {
        const key = mediaKey(value.url) + "|" + value.language;
        if (seen.has(key)) continue;
        seen.add(key);
        streams.push(value);
      }
    }

    if (streams.length > 0) return streams;
  }

  if (!signal.aborted) titleCache.delete(key);
  return [];
}

export const __miawInternals = { parsePlayers, parseTarget, toLanguage, normalizeTitle };
