/**
 * Résolveurs des lecteurs Miaw qui ne sont pas de simples pages embed :
 *  - HeiwaStream (`heiwastream.fr/embed/...`) : API JSON protégée par un
 *    jeton de preuve de travail (PoW SHA-256). Le relais public du site
 *    (`relais.heiwastream.fr`) accepte la lecture sans jeton Turnstile, ce
 *    qui permet d'obtenir les vrais masters HLS / MP4 côté serveur.
 *  - Vidcore / Cinesrc (`vo`) : le lecteur « Vexa » de FrameXTV expose ses
 *    flux et sous-titres via son API. On ne retient que les sources qui
 *    portent des sous-titres français, ce qui en fait une vraie source VOSTFR.
 */
import { createHash } from "node:crypto";

import { singleVersion } from "../audio-language";
import { impersonateRequest } from "../impersonate";
import { masterAudioTracks, masterQualities } from "./resolvers";
import { BASE_HEADERS, fetchText, type ProviderTracks } from "./types";

export type MiawExtraStream = {
  url: string;
  format: "hls" | "mp4";
  qualities: string[];
  tracks?: ProviderTracks;
  host?: string;
  headers?: Record<string, string>;
  burnedInFrench?: boolean;
  /** Position (s) de l'épisode demandé dans un fichier groupé (2 épisodes). */
  startAt?: number;
  /** Durée (s) de l'épisode demandé, quand le fichier en contient plusieurs. */
  clipDuration?: number;
};

/** Codec vidéo à signaler au lecteur quand le flux n'est pas lisible partout (HEVC, AV1). */
export function playlistVideoCodec(master?: string): string | undefined {
  const lines = (master ?? "").split(/\r?\n/).filter((line) => /^#EXT-X-STREAM-INF/i.test(line));
  const codecs = lines.flatMap((line) => {
    const value = /CODECS="([^"]+)"/i.exec(line)?.[1] ?? "";
    return value.split(",").map((codec) => codec.trim()).filter(Boolean);
  });
  const video = codecs.filter((codec) => /^(?:hvc1|hev1|avc1|av01|vp09|mp4v)/i.test(codec));
  if (!video.length) return undefined;
  // Un master qui propose aussi de l'H.264 reste lisible : ne rien filtrer.
  if (video.some((codec) => /^avc1/i.test(codec))) return undefined;
  return video.find((codec) => /^(?:hvc1|hev1|av01)/i.test(codec));
}

const HEIWA_SITE = "https://heiwastream.fr";
const HEIWA_RELAY = "https://relais.heiwastream.fr";
// Fournisseurs qui répondent un `hls` direct (m3u8 ou /api/v1/flux) via
// `/api/v1/play` : les embeds tiers ne font que dupliquer les lecteurs Miaw.
const HEIWA_DIRECT_PROVIDERS = new Set(["finepulfe", "uqload", "sharecloudy", "streamtape", "vidara", "lulustream"]);
// Embeds simples dont la page expose directement le master HLS. VoEmbed est
// la seule source VOSTFR de certains films (One Piece Film Red, par ex.).
const HEIWA_EMBED_PROVIDERS = new Set(["voembed"]);

type HeiwaLink = {
  id?: string;
  provider?: string;
  language?: string;
  languages?: string[];
  definition?: string | null;
};
type HeiwaLinksPayload = { links?: HeiwaLink[] };
type HeiwaJeton = { challenge?: string; bits?: number };

/*
 * Les URLs de lecture Heiwa contiennent un jeton à usage unique et une
 * signature courte. On garde donc les liens (60 s) et les flux résolus (20 s)
 * en mémoire : un rafraîchissement de page ou deux appels simultanés
 * (VF + VOSTFR) ne relancent pas le PoW pour rien.
 */
const heiwaLinksCache = new Map<string, { at: number; links: HeiwaLink[] }>();
const heiwaLinksInflight = new Map<string, Promise<HeiwaLink[]>>();
const heiwaStreamsCache = new Map<string, { at: number; streams: MiawExtraStream[] }>();
const heiwaInflight = new Map<string, Promise<MiawExtraStream[]>>();
// Le quota Heiwa est journalier et partagé par toute l'instance : une fois
// qu'il est épuisé (429), inutile de rappeler l'API à chaque épisode pendant
// plusieurs minutes (chaque appel échouait après plusieurs secondes).
let heiwaQuotaBlockedUntil = 0;
const HEIWA_QUOTA_COOLDOWN_MS = 5 * 60_000;

function leadingZeroBits(bytes: Buffer): number {
  let bits = 0;
  for (const byte of bytes) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    let value = byte;
    let zero = 0;
    while ((value & 0x80) === 0) {
      zero += 1;
      value = (value << 1) & 0xff;
    }
    return bits + zero;
  }
  return bits;
}

/** Preuve de travail Heiwa : SHA-256(`challenge:nonce`) avec `bits` zéros de tête. */
function solveHeiwaPow(challenge: string, bits: number, signal: AbortSignal): string | null {
  if (!challenge || !Number.isInteger(bits) || bits < 1 || bits > 24) return null;
  const prefix = `${challenge}:`;
  const deadline = Date.now() + 8_000;
  for (let nonce = 0; ; nonce += 1) {
    const digest = createHash("sha256").update(prefix + nonce).digest();
    if (leadingZeroBits(digest) >= bits) return String(nonce);
    if ((nonce & 8191) === 0 && (signal.aborted || Date.now() > deadline)) return null;
  }
}

/**
 * En-têtes du client heiwa-web. Surtout PAS de `Referer` : les routes
 * `lecture/jeton` et `play` répondent 410 « Recharge la page » dès qu'il est
 * présent (le site ne l'envoie pas lui-même sur ces appels `fetch`).
 */
function heiwaApiHeaders(): Record<string, string> {
  return {
    ...BASE_HEADERS,
    Accept: "application/json",
    "X-Requested-With": "heiwa-web",
    // En-têtes du lecteur embarqué (ceux du fetch same-origin de la page
    // `/embed/...`), pour se présenter exactement comme le lecteur Webflix.
    "X-Heiwa-Embed": "2",
    "X-Heiwa-Sans-Relais": "1",
    Origin: HEIWA_SITE,
  };
}

async function heiwaLinks(
  kind: "tv" | "movie",
  tmdbId: string,
  season: number,
  episode: number,
  signal: AbortSignal,
): Promise<HeiwaLink[]> {
  const pad = (value: number) => String(value).padStart(2, "0");
  const query = kind === "tv"
    ? `?season=${season}&episodeId=${tmdbId}_S${pad(season)}E${pad(episode)}`
    : "";
  const url = `${HEIWA_SITE}/api/v1/media/${kind}/${encodeURIComponent(tmdbId)}/links${query}`;
  const cached = heiwaLinksCache.get(url);
  if (cached && Date.now() - cached.at < 60_000) return cached.links;
  const pending = heiwaLinksInflight.get(url);
  if (pending) return pending;
  const task = (async () => {
    const response = await fetchText(url, { headers: heiwaApiHeaders(), signal, timeoutMs: 4_500 });
    if (!response?.ok) return [];
    try {
      const payload = JSON.parse(response.text) as HeiwaLinksPayload;
      const links = Array.isArray(payload.links) ? payload.links : [];
      heiwaLinksCache.set(url, { at: Date.now(), links });
      if (heiwaLinksCache.size > 128) heiwaLinksCache.delete(heiwaLinksCache.keys().next().value!);
      return links;
    } catch {
      return [];
    }
  })().finally(() => heiwaLinksInflight.delete(url));
  heiwaLinksInflight.set(url, task);
  return task;
}

async function heiwaPlay(
  linkId: string,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  if (Date.now() < heiwaQuotaBlockedUntil) return null;
  const token = await fetchText(`${HEIWA_RELAY}/api/v1/lecture/jeton`, {
    headers: heiwaApiHeaders(), signal, timeoutMs: 4_000,
  });
  if (!token?.ok) {
    if (token?.status === 429) heiwaQuotaBlockedUntil = Date.now() + HEIWA_QUOTA_COOLDOWN_MS;
    return null;
  }
  let jeton: HeiwaJeton;
  try {
    jeton = JSON.parse(token.text) as HeiwaJeton;
  } catch {
    return null;
  }
  if (!jeton.challenge || typeof jeton.bits !== "number") return null;
  const nonce = solveHeiwaPow(jeton.challenge, jeton.bits, signal);
  if (nonce === null) return null;
  const play = await fetchText(
    `${HEIWA_RELAY}/api/v1/play/${encodeURIComponent(linkId)}`
      + `?c=${encodeURIComponent(jeton.challenge)}&n=${encodeURIComponent(nonce)}&sr=1&hv=0`,
    { headers: heiwaApiHeaders(), signal, timeoutMs: 4_500 },
  );
  if (!play?.ok) {
    if (play?.status === 429) heiwaQuotaBlockedUntil = Date.now() + HEIWA_QUOTA_COOLDOWN_MS;
    return null;
  }
  try {
    return JSON.parse(play.text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Master HLS exposé en clair dans certaines pages d'embed (VoEmbed/VidMoly). */
function embeddedHls(body: string): string | null {
  const text = body.replace(/\\\//g, "/").replace(/&amp;/g, "&");
  const match = /(?:(?:https?:)?\/\/[^"'\s<>]+?\.m3u8[^"'\s<>]*)/i.exec(text);
  if (!match) return null;
  const value = match[0];
  if (value.startsWith("//")) return `https:${value}`;
  return /^https?:\/\//i.test(value) ? value : null;
}

type HeiwaEpisodeSlot = { episode: number; end: number; runtime: number | null };
const heiwaSlotsCache = new Map<string, { at: number; slots: HeiwaEpisodeSlot[] }>();
const heiwaSlotsInflight = new Map<string, Promise<HeiwaEpisodeSlot[]>>();

/**
 * Épisodes tels que Heiwa les découpe : certains dessins animés publient un
 * fichier de 24 min pour deux épisodes TMDB de 12 min (`episodeNumber: 1`,
 * `episodeNumberEnd: 2`). Sans cette table, l'épisode 2 était demandé sous
 * l'identifiant `S01E02`, que Heiwa ne publie pas (lien « douteux » mort),
 * alors que son propre lecteur pointe sur `S01E01`.
 */
async function heiwaEpisodeSlots(tmdbId: string, season: number, signal: AbortSignal): Promise<HeiwaEpisodeSlot[]> {
  const key = `${tmdbId}:${season}`;
  const cached = heiwaSlotsCache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.slots;
  const pending = heiwaSlotsInflight.get(key);
  if (pending) return pending;
  const task = (async () => {
    const response = await fetchText(
      `${HEIWA_SITE}/api/v1/media/tv/${encodeURIComponent(tmdbId)}/episodes?season=${season}`,
      { headers: heiwaApiHeaders(), signal, timeoutMs: 4_000 },
    );
    if (!response?.ok) return cached?.slots ?? [];
    try {
      const payload = JSON.parse(response.text) as {
        episodes?: Array<{ episodeNumber?: number; episodeNumberEnd?: number | null; runtime?: number | null }>;
      };
      const slots: HeiwaEpisodeSlot[] = [];
      for (const entry of payload.episodes ?? []) {
        const start = Number(entry.episodeNumber);
        if (!Number.isFinite(start) || start <= 0) continue;
        const end = Number(entry.episodeNumberEnd);
        const runtime = Number(entry.runtime);
        slots.push({
          episode: start,
          end: Number.isFinite(end) && end >= start ? end : start,
          runtime: Number.isFinite(runtime) && runtime > 0 ? runtime : null,
        });
      }
      slots.sort((a, b) => a.episode - b.episode);
      heiwaSlotsCache.set(key, { at: Date.now(), slots });
      if (heiwaSlotsCache.size > 128) heiwaSlotsCache.delete(heiwaSlotsCache.keys().next().value!);
      return slots;
    } catch {
      return cached?.slots ?? [];
    }
  })().finally(() => heiwaSlotsInflight.delete(key));
  heiwaSlotsInflight.set(key, task);
  return task;
}

/** Épisode Heiwa qui contient l'épisode TMDB demandé (épisodes groupés). */
export async function resolveHeiwaEpisodeSlot(
  tmdbId: number,
  season: number,
  episode: number,
  signal: AbortSignal,
): Promise<HeiwaEpisodeSlot | null> {
  const slots = await heiwaEpisodeSlots(String(tmdbId), season, signal);
  return slots.find((slot) => slot.episode <= episode && episode <= slot.end) ?? null;
}

/**
 * `https://heiwastream.fr/embed/tv/<tmdb>/<s>/<e>?lang=vostfr` (ou movie).
 * Renvoie les flux directs du langage demandé (HLS finepulfe/uqload/sharecloudy,
 * MP4 streamtape), sans passer par les embeds tiers déjà couverts par Miaw.
 */
export async function resolveHeiwaStreams(src: string, signal: AbortSignal): Promise<MiawExtraStream[]> {
  const key = src.trim();
  const cached = heiwaStreamsCache.get(key);
  if (cached && Date.now() - cached.at < 20_000) return cached.streams;
  const pending = heiwaInflight.get(key);
  if (pending) return pending;
  const task = loadHeiwaStreams(key, signal).then((streams) => {
    heiwaStreamsCache.set(key, { at: Date.now(), streams });
    if (heiwaStreamsCache.size > 128) heiwaStreamsCache.delete(heiwaStreamsCache.keys().next().value!);
    return streams;
  }).finally(() => heiwaInflight.delete(key));
  heiwaInflight.set(key, task);
  return task;
}

async function loadHeiwaStreams(src: string, signal: AbortSignal): Promise<MiawExtraStream[]> {
  let parsed: URL;
  try {
    parsed = new URL(src);
  } catch {
    return [];
  }
  if (!/^(?:www\.)?heiwastream\./i.test(parsed.hostname)) return [];
  const requested = (parsed.searchParams.get("lang") ?? "").toLowerCase();
  if (requested !== "vf" && requested !== "vostfr" && requested !== "vo") return [];
  const target = requested.toUpperCase();
  // Deux formes d'URL : `/embed/tv/<tmdb>/<saison>/<episode>` et celle de
  // Webflix, `/embed/tv/<tmdb>/s01e01` (saison et épisode collés).
  const route = /^\/embed\/(tv|movie)\/(\d+)(?:\/s(\d+)e(\d+)|(?:\/(\d+)\/(\d+))?)?/i.exec(parsed.pathname);
  if (!route) return [];
  const kind = route[1]!.toLowerCase() as "tv" | "movie";
  const tmdbId = route[2]!;
  const season = Number(route[3] ?? route[5] ?? 1);
  const episode = Number(route[4] ?? route[6] ?? 1);
  // Heiwa publie parfois deux épisodes dans un seul fichier (Mr Bean : la
  // série animée : S01E01 = épisodes 1-2, S01E03 = 3-4…). Demander
  // `S01E02` renvoyait un lien « douteux » mort ; on interroge le bundle
  // qui contient l'épisode et on indique au lecteur où commencer.
  const slot = kind === "tv"
    ? await resolveHeiwaEpisodeSlot(Number(tmdbId), season, episode, signal).catch(() => null)
    : null;
  const providerEpisode = slot?.episode ?? episode;
  const links = await heiwaLinks(kind, tmdbId, season, providerEpisode, signal);
  const candidates = links.filter((link) => {
    if (!link.id || !link.provider) return false;
    const provider = link.provider.toLowerCase();
    if (!HEIWA_DIRECT_PROVIDERS.has(provider) && !HEIWA_EMBED_PROVIDERS.has(provider)) return false;
    const language = String(link.language ?? "").toUpperCase();
    if (language === target) return true;
    // Finepulfe porte les deux versions dans le même master (audio fr + ja,
    // sous-titres FR) : son lien VF sert aussi la VOSTFR.
    return target === "VOSTFR" && provider === "finepulfe"
      && language === "VF"
      && (link.languages ?? []).some((value) => String(value).toUpperCase() === "VOSTFR");
  });
  if (!candidates.length) return [];

  const resolved = await Promise.allSettled(candidates.map(async (link): Promise<MiawExtraStream | null> => {
    const payload = await heiwaPlay(link.id!, signal);
    if (!payload) return null;
    const provider = link.provider!.toLowerCase();
    let media = typeof payload.hls === "string" ? payload.hls.trim() : "";
    if (!media && HEIWA_EMBED_PROVIDERS.has(provider)) {
      const embedPath = typeof payload.url === "string" ? payload.url.trim() : "";
      if (!embedPath) return null;
      const embedUrl = embedPath.startsWith("/") ? `${HEIWA_SITE}${embedPath}` : embedPath;
      const page = await fetchText(embedUrl, {
        headers: { ...BASE_HEADERS, Accept: "text/html", Referer: `${HEIWA_SITE}/` },
        redirect: "follow",
        signal,
        timeoutMs: 5_000,
      });
      if (!page?.ok) return null;
      media = embeddedHls(page.text) ?? "";
    }
    if (!media) return null;
    let absolute = media;
    if (media.startsWith("/")) absolute = `${HEIWA_SITE}${media}`;
    if (absolute.startsWith("//")) absolute = `https:${absolute}`;
    if (!/^https?:\/\//i.test(absolute)) return null;
    const onHeiwa = absolute.startsWith(HEIWA_SITE);
    // `finepulfe` refuse le Referer (403) ; les flux servis par Heiwa
    // (`/api/v1/flux`) et les CDN uqload n'en ont pas besoin non plus.
    const streamHeaders: Record<string, string> = onHeiwa
      ? { Referer: `${HEIWA_SITE}/`, Origin: HEIWA_SITE }
      : {};
    // streamtape est servi en MP4 progressif par `/api/v1/flux` ; les autres
    // sont des playlists HLS (m3u8 ou master proxifié par Heiwa).
    const format: "hls" | "mp4" = provider === "streamtape" ? "mp4" : "hls";
    const fallbackQualities = link.definition ? [String(link.definition)] : [];
    if (format === "mp4") {
      return { url: absolute, format, qualities: fallbackQualities, host: provider, headers: streamHeaders };
    }
    const playlist = await fetchText(absolute, {
      // Une playlist de segments partagée (sharecloudy via Heiwa) peut peser
      // plusieurs centaines de Ko : on n'en lit que l'en-tête pour vérifier
      // le #EXTM3U et les pistes annoncées.
      headers: { ...BASE_HEADERS, Accept: "*/*", Range: "bytes=0-65535", ...streamHeaders },
      redirect: "follow",
      signal,
      timeoutMs: 3_500,
    });
    if (!playlist?.ok || !playlist.text.includes("#EXTM3U")) return null;
    const tracks: ProviderTracks = {};
    const audio = masterAudioTracks(playlist.text);
    if (audio.length) {
      tracks.audio = audio.map((track) => track.name);
      tracks.audioLanguages = audio.map((track) => track.lang);
      tracks.playback = singleVersion(tracks.audioLanguages);
    }
    const codec = playlistVideoCodec(playlist.text);
    if (codec) tracks.videoCodec = codec;
    // Finepulfe publie les sous-titres français comme fichiers VTT (pas des
    // listes HLS) : sans cette lecture, la source VOSTFR arrivait sans piste.
    if (provider === "finepulfe") {
      const subtitles = playlist.text.split(/\r?\n/).flatMap((line) => {
        if (!line.startsWith("#EXT-X-MEDIA:") || !line.includes("TYPE=SUBTITLES")) return [];
        const uri = /URI="([^"]+)"/.exec(line)?.[1];
        if (!uri || !/LANGUAGE="(?:fr|fre|fra)"/i.test(line)) return [];
        try {
          const target = new URL(uri, absolute);
          if (target.origin !== new URL(absolute).origin) return [];
          return [{ language: "fr", label: "Français", url: target.href }];
        } catch {
          return [];
        }
      });
      if (subtitles.length) {
        tracks.directWebVtt = true;
        tracks.subtitles = subtitles;
      }
    }
    const qualities = masterQualities(playlist.text);
    return {
      url: absolute,
      format,
      qualities: qualities.length ? qualities : fallbackQualities,
      tracks: Object.keys(tracks).length ? tracks : undefined,
      host: provider,
      headers: streamHeaders,
    };
  }));
  const grouped = slot && slot.end > slot.episode && slot.runtime && slot.runtime > 0
    ? {
        startAt: Math.round(Math.max(0, episode - slot.episode) * (slot.runtime / (slot.end - slot.episode + 1))),
        clipDuration: Math.round(slot.runtime / (slot.end - slot.episode + 1)),
      }
    : null;
  return resolved.flatMap((entry) => entry.status === "fulfilled" && entry.value
    ? [grouped ? { ...entry.value, ...grouped } : entry.value]
    : []);
}

const FRAMEX_BACKENDS = [
  "https://api.framextv.app",
  "https://api.framextv.xyz",
  "https://api.framextv.cc",
];
// Vexa = VOSTFR multi-sources avec sous-titres français natifs ; Drift et
// Cygnus servent de secours quand Vexa est lent ou qu'il n'a rien trouvé.
const FRAMEX_PROVIDERS = ["vexa", "drift", "cygnus"];

type FrameSource = {
  url?: string;
  quality?: string;
  type?: string;
  server?: string;
  skipProxy?: boolean;
  headers?: Record<string, string>;
};
type FrameSubtitle = {
  url?: string;
  label?: string;
  language?: string;
  lang?: string;
  format?: string;
};
type FramePayload = {
  success?: boolean;
  provider?: string;
  sources?: FrameSource[];
  subtitles?: FrameSubtitle[];
  error?: string;
};

const framexCache = new Map<string, { at: number; ttl: number; streams: MiawExtraStream[] }>();
const framexInflight = new Map<string, Promise<MiawExtraStream[]>>();

function frameHeaders(): Record<string, string> {
  return {
    ...BASE_HEADERS,
    Accept: "application/json",
    // Sans ces en-têtes, l'API renvoie une unique bande-annonce (`bumper.m3u8`).
    Referer: "https://framextv.fun/",
    Origin: "https://framextv.fun",
  };
}

function frameFrenchSubtitles(subtitles: FrameSubtitle[] | undefined): NonNullable<ProviderTracks["subtitles"]> {
  const out: NonNullable<ProviderTracks["subtitles"]> = [];
  const seen = new Set<string>();
  let plain = 0;
  for (const raw of subtitles ?? []) {
    const urlValue = (raw.url ?? "").trim();
    if (!urlValue) continue;
    let url: string;
    try {
      url = new URL(urlValue, FRAMEX_BACKENDS[0]).toString();
    } catch {
      continue;
    }
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    const code = String(raw.lang ?? raw.language ?? "").trim().toLowerCase();
    const labelText = String(raw.label ?? "").trim();
    const french = /^(?:fre|fra|fr|french)(?:\b|_)/i.test(code)
      || /\bfrench\b|fran[cç]ais/i.test(labelText)
      || /(?:^|[\s•])fr(?:\b|_)/i.test(code);
    if (!french) continue;
    seen.add(url);
    const lower = `${code} ${labelText}`.toLowerCase();
    const label = /sdh/.test(lower)
      ? "Français (SDH)"
      : /\(2\)/.test(lower)
        ? "Français (2)"
        : plain++ === 0 ? "Français" : `Français (${plain})`;
    out.push({ language: "fr", label, url });
  }
  // Le fichier standard avant les variantes SDH / doublons.
  return out.sort((a, b) => {
    const rank = (label: string) => label === "Français" ? 0 : /SDH/.test(label) ? 2 : 1;
    return rank(a.label) - rank(b.label);
  });
}

async function frameFetch(
  provider: string,
  mediaType: "tv" | "movie",
  tmdbId: number,
  season: number,
  episode: number,
  signal: AbortSignal,
): Promise<FramePayload | null> {
  const params = new URLSearchParams({
    type: mediaType === "tv" ? "tv" : "movie",
    id: String(tmdbId),
    provider,
  });
  if (mediaType === "tv") {
    params.set("season", String(season));
    params.set("episode", String(episode));
  }
  // Les miroirs répondent la même chose : on les interroge en parallèle pour
  // ne pas payer un timeout entier dès que le premier est indisponible.
  const lookups = FRAMEX_BACKENDS.map(async (backend) => {
    const response = await fetchText(`${backend}/api/stream?${params.toString()}`, {
      headers: frameHeaders(),
      signal,
      timeoutMs: 3_500,
    });
    if (!response?.ok) throw new Error("backend indisponible");
    const payload = JSON.parse(response.text) as FramePayload;
    if (!payload || typeof payload !== "object") throw new Error("réponse invalide");
    return payload;
  });
  return Promise.any(lookups).catch(() => null);
}

/**
 * Les sources Vexa passent par le proxy du lecteur (`api.framextv.app/api/proxy?url=…`,
 * worker `hybrows`…). On déballe l'URL réelle pour éviter un double proxy et
 * gagner un aller-retour à chaque playlist.
 */
function unwrapFrameSource(source: FrameSource): FrameSource {
  const raw = (source.url ?? "").trim();
  if (!raw) return source;
  try {
    const parsed = new URL(raw);
    if (!/(?:^|\.)framextv\.(?:app|xyz|cc|tech|pro|fun)$|(?:^|\.)hybrows\.workers\.dev$/i.test(parsed.hostname)) {
      return source;
    }
    const inner = parsed.searchParams.get("url");
    if (!inner || !/^https?:\/\//i.test(inner)) return source;
    const headers: Record<string, string> = { ...(source.headers ?? {}) };
    const referer = parsed.searchParams.get("referer") ?? parsed.searchParams.get("ref");
    const origin = parsed.searchParams.get("origin");
    if (referer && !headers.Referer && !headers.referer) headers.Referer = referer;
    if (origin && !headers.Origin && !headers.origin) headers.Origin = origin;
    return { ...source, url: inner, headers };
  } catch {
    return source;
  }
}

async function probeFrameMp4(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<boolean> {
  const requestHeaders = { ...BASE_HEADERS, Range: "bytes=0-1023", ...headers };
  try {
    const request = AbortSignal.any([signal, AbortSignal.timeout(2_500)]);
    const response = await fetch(url, {
      headers: requestHeaders,
      signal: request,
      redirect: "follow",
      cache: "no-store",
    });
    const contentType = response.headers.get("content-type") ?? "";
    const ok = response.ok && (response.status === 206 || /video|octet-stream/i.test(contentType));
    try { await response.body?.cancel(); } catch { /* ignore */ }
    if (ok) return true;
    if (![401, 403, 429, 451, 503].includes(response.status)) return false;
  } catch {
    return false;
  }
  const relayed = await impersonateRequest(url, {
    headers: requestHeaders,
    timeoutMs: 2500,
    signal,
    followRedirects: true,
  });
  if (!relayed || relayed.status < 200 || relayed.status >= 300) return false;
  return relayed.status === 206 || /video|octet-stream/i.test(relayed.headers["content-type"] ?? "");
}

async function probeFrameSource(
  source: FrameSource,
  subtitles: NonNullable<ProviderTracks["subtitles"]>,
  provider: string,
  signal: AbortSignal,
): Promise<MiawExtraStream | null> {
  const url = (source.url ?? "").trim();
  if (!/^https?:\/\//i.test(url)) return null;
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(source.headers ?? {})) {
    if (typeof value === "string" && /^(?:referer|origin)$/i.test(key)) headers[key] = value;
  }
  const rawType = (source.type ?? "").toLowerCase();
  const format: "hls" | "mp4" = rawType === "mp4" || /\.mp4(?:[?#]|$)/i.test(url) ? "mp4" : "hls";
  const declaredQuality = source.quality && /^\d{3,4}p$/i.test(source.quality) ? [source.quality] : [];
  if (format === "mp4") {
    if (!await probeFrameMp4(url, headers, signal)) return null;
    return {
      url,
      format,
      qualities: declaredQuality,
      tracks: { subtitles },
      host: provider,
      headers,
    };
  }
  const playlist = await fetchText(url, {
    headers: { ...BASE_HEADERS, Accept: "*/*", ...headers },
    signal,
    timeoutMs: 3_500,
  });
  if (!playlist?.ok || !playlist.text.includes("#EXTM3U")) return null;
  const tracks: ProviderTracks = { subtitles };
  const audio = masterAudioTracks(playlist.text);
  if (audio.length) {
    tracks.audio = audio.map((track) => track.name);
    tracks.audioLanguages = audio.map((track) => track.lang);
    tracks.playback = singleVersion(tracks.audioLanguages);
  }
  const codec = playlistVideoCodec(playlist.text);
  if (codec) tracks.videoCodec = codec;
  const qualities = masterQualities(playlist.text);
  return {
    url,
    format,
    qualities: qualities.length ? qualities : declaredQuality,
    tracks,
    host: provider,
    headers,
  };
}

async function frameAttempt(
  provider: string,
  mediaType: "tv" | "movie",
  tmdbId: number,
  season: number,
  episode: number,
  signal: AbortSignal,
): Promise<MiawExtraStream | null> {
  const payload = await frameFetch(provider, mediaType, tmdbId, season, episode, signal);
  if (!payload?.success) return null;
  const subtitles = frameFrenchSubtitles(payload.subtitles);
  if (!subtitles.length) return null;
  const sources = (payload.sources ?? [])
    .filter((source) => typeof source?.url === "string" && /^https?:\/\//i.test(source.url))
    .map(unwrapFrameSource)
    .slice(0, 3);
  if (!sources.length) return null;
  const found = await Promise.any(sources.map((source) => (
    probeFrameSource(source, subtitles, provider, signal).then((stream) => {
      if (!stream) throw new Error("source indisponible");
      return stream;
    })
  ))).catch(() => null);
  return found;
}

/**
 * FrameXTV / Promox : flux VOSTFR avec sous-titres français vérifiables.
 * Sans piste française, on ne renvoie rien pour ne pas étiqueter une VO
 * anglaise comme VOSTFR.
 */
export async function resolvePromoxStreams(
  mediaType: "tv" | "movie",
  tmdbId: number,
  season: number,
  episode: number,
  signal: AbortSignal,
): Promise<MiawExtraStream[]> {
  const cacheKey = `${mediaType}:${tmdbId}:${season}:${episode}`;
  const cached = framexCache.get(cacheKey);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.streams;
  const pending = framexInflight.get(cacheKey);
  if (pending) return pending;

  const task = (async (): Promise<MiawExtraStream[]> => {
    const attempts = FRAMEX_PROVIDERS.map((provider) => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      const promise = frameAttempt(provider, mediaType, tmdbId, season, episode, controller.signal)
        .catch(() => null);
      return {
        controller,
        promise,
        cleanup: () => signal.removeEventListener("abort", abort),
      };
    });
    let winner: MiawExtraStream | null = null;
    try {
      winner = await Promise.any(attempts.map((attempt) => (
        attempt.promise.then((stream) => {
          if (!stream) throw new Error("aucune source");
          return stream;
        })
      )));
    } catch {
      winner = null;
    } finally {
      for (const attempt of attempts) {
        attempt.controller.abort();
        attempt.cleanup();
      }
    }
    const streams = winner ? [winner] : [];
    framexCache.set(cacheKey, { at: Date.now(), ttl: streams.length ? 45_000 : 8_000, streams });
    if (framexCache.size > 128) framexCache.delete(framexCache.keys().next().value!);
    return streams;
  })().finally(() => framexInflight.delete(cacheKey));

  framexInflight.set(cacheKey, task);
  return task;
}
