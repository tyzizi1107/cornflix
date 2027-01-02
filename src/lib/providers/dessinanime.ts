/**
 * Provider DessinAnime (`dessinanime.cc`).
 *
 * Chaque fiche du catalogue importée de DessinAnime porte son slug
 * (`dessinAnimeSlug`). La page de lecture (`/tv/<slug>/<saison>/<épisode>` ou
 * `/movie/<slug>`) liste des lecteurs « Panda » ; `POST /api/players/<id>`
 * rend une URL Abyss (`abysscdn.com/?v=…`). Celle-ci expose un MP4 en clair
 * après déchiffrement AES-CTR de sa tête (65 536 premiers octets, faite par
 * `/api/proxy?abyss=1`).
 *
 * L'API lecteur exige un cookie `player_pass` obtenu par Turnstile : voir
 * `src/lib/dessinanime-session.ts` (Chrome + CDP, session mise en cache).
 */

import { createCipheriv, createDecipheriv, createHash } from "node:crypto";

import { catalogueCollection } from "../catalogue-db";
import {
  DESSINANIME_UA,
  getDessinAnimeSession,
  invalidateDessinAnimeSession,
  peekDessinAnimeCookies,
} from "../dessinanime-session";
import { impersonateRequest } from "../impersonate";
import { compatibleDessinSlug, sameDessinPage } from "./dessin-identity.mjs";
import { fetchText, type ProviderContext, type ProviderLanguage, type ProviderStream } from "./types";

const SITE = "https://dessinanime.cc";
const ABYSS_ORIGIN = "https://abysscdn.com";
const ABYSS_ENC_HEAD = 65_536;
const ABYSS_PART = 2 * 1024 * 1024;

const PAGE_HEADERS = {
  "User-Agent": DESSINANIME_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "fr-FR,fr;q=0.9",
};

type PlayerEntry = { id: string; name: string; language: ProviderLanguage };
type AbyssSource = {
  label?: string;
  res_id?: number;
  size?: number;
  partSize?: number;
  codec?: string;
  status?: boolean;
  path?: string;
  url?: string;
  sub?: string;
};

type AbyssFirstData = {
  res_id?: number;
  size?: number;
  codec?: string;
  url?: string;
  partSize?: number;
};

type AbyssChunkConfig = {
  m: number;
  r: number;
  s: number;
  h: string;
  hs: string[];
  f?: { u: string; s: number; k: string };
};

type AbyssDatas = {
  slug: string;
  md5Id: number;
  userId: number;
  media: {
    mp4?: {
      sources?: AbyssSource[];
      domains?: string[];
      fristDatas?: AbyssFirstData[];
    };
  };
};

function parsePlayers(html: string): PlayerEntry[] {
  const pattern = /\\*"id\\*":(\d+),\\*"name\\*":\\*"([^"\\]*)\\*",\\*"direct\\*":(true|false),\\*"language\\*":\\*"([^"\\]*)\\*"/g;
  const players = new Map<string, PlayerEntry>();
  for (const match of html.matchAll(pattern)) {
    const id = match[1]!;
    const rawLanguage = (match[4] ?? "").toUpperCase();
    const language: ProviderLanguage | null = /VOSTFR/.test(rawLanguage)
      ? "vostfr"
      : /VF|FRAN[ÇC]AIS/.test(rawLanguage)
        ? "vf"
        : /^(?:VO|RAW)$/.test(rawLanguage.trim()) ? "vo" : null;
    if (!language || players.has(id)) continue;
    players.set(id, { id, name: match[2] ?? "", language });
  }
  return [...players.values()];
}

function decodeEscapedBinary(escaped: string): string {
  const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "\\": "\\", '"': '"', "/": "/" };
  let out = "";
  let index = 0;
  while (index < escaped.length) {
    const char = escaped[index]!;
    if (char === "\\" && index + 1 < escaped.length) {
      const next = escaped[index + 1]!;
      if (next === "u" && index + 5 < escaped.length) {
        const code = Number.parseInt(escaped.slice(index + 2, index + 6), 16);
        if (Number.isFinite(code)) {
          out += String.fromCharCode(code);
          index += 6;
          continue;
        }
      }
      if (next in map) {
        out += map[next];
        index += 2;
        continue;
      }
    }
    out += char;
    index += 1;
  }
  return out;
}

/** Ouvre le manifeste Abyss (datas base64 → média AES-256-CTR). */
function parseAbyssDatas(html: string): AbyssDatas | null {
  const encoded = /(?:const|var)\s+datas\s*=\s*["']([^"']+)["']/.exec(html)?.[1];
  if (!encoded) return null;
  let raw: Buffer;
  try {
    raw = Buffer.from(encoded, "base64");
  } catch {
    return null;
  }
  const latin = raw.toString("latin1");
  const slug = /"slug"\s*:\s*"([^"]+)"/.exec(latin)?.[1];
  const md5Id = Number(/"md5_id"\s*:\s*(\d+)/.exec(latin)?.[1]);
  const userId = Number(/"user_id"\s*:\s*(\d+)/.exec(latin)?.[1]);
  if (!slug || !Number.isFinite(md5Id) || !Number.isFinite(userId)) return null;

  const mediaStart = raw.indexOf(Buffer.from('"media":"'));
  if (mediaStart < 0) return null;
  const configStart = raw.indexOf(Buffer.from('","config"'), mediaStart + 9);
  const end = configStart > mediaStart ? configStart : -1;
  if (end < 0) return null;
  const escaped = raw.subarray(mediaStart + 9, end).toString("latin1");
  const binary = decodeEscapedBinary(escaped);
  const ciphertext = Buffer.alloc(binary.length);
  for (let index = 0; index < binary.length; index++) ciphertext[index] = binary.charCodeAt(index) & 0xff;

  try {
    const keySeed = `${userId}:${slug}:${md5Id}`;
    const key = Buffer.from(createHash("md5").update(keySeed, "utf8").digest("hex"), "utf8");
    const decipher = createDecipheriv("aes-256-ctr", key, key.subarray(0, 16));
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plain) as AbyssDatas["media"];
    return { slug, md5Id, userId, media: parsed };
  } catch {
    return null;
  }
}

function labelHeight(label: string | undefined): number {
  const height = Number.parseInt(String(label ?? "").replace(/\D/g, ""), 10);
  return Number.isFinite(height) ? height : 0;
}

function directSourceUrl(source: AbyssSource): string | null {
  if (!source.url || !source.path) return null;
  const base = source.url.trim().replace(/\/+$/, "");
  const pathPart = source.path.trim().replace(/^\/+/, "");
  if (!/^https?:\/\//i.test(base) || !pathPart) return null;
  try {
    return new URL(`${base}/${pathPart}`).toString();
  } catch {
    return null;
  }
}

function abyssHeadKey(url: string): Buffer {
  const pathname = new URL(url).pathname;
  const segment = decodeURIComponent(pathname.split("/").filter(Boolean).pop() ?? "");
  return Buffer.from(createHash("md5").update(segment, "utf8").digest("hex"), "utf8");
}

function looksLikeMp4Head(url: string, bytes: Buffer): boolean {
  if (bytes.length < 8) return false;
  const key = abyssHeadKey(url);
  const decipher = createDecipheriv("aes-256-ctr", key, key.subarray(0, 16));
  const plain = Buffer.concat([decipher.update(bytes), decipher.final()]);
  return plain.subarray(4, 8).toString("latin1") === "ftyp";
}

async function probeAbyssFile(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<boolean> {
  const timeout = AbortSignal.timeout(7_000);
  const combined = AbortSignal.any([signal, timeout]);
  try {
    const response = await fetch(url, {
      headers: { ...headers, Range: "bytes=0-15" },
      signal: combined,
      redirect: "follow",
      cache: "no-store",
    });
    if (response.status === 200 || response.status === 206) {
      const bytes = Buffer.from(await response.arrayBuffer());
      if (looksLikeMp4Head(url, bytes)) return true;
    }
  } catch {
    // retente avec l'empreinte navigateur
  }
  if (signal.aborted) return false;
  const relayed = await impersonateRequest(url, {
    headers: { ...headers, Range: "bytes=0-15" },
    timeoutMs: 7_000,
    signal,
    followRedirects: true,
  }).catch(() => null);
  return Boolean(relayed && (relayed.status === 200 || relayed.status === 206) && looksLikeMp4Head(url, relayed.body.subarray(0, 64)));
}

function isAbyssBareHost(value: string): boolean {
  if (!value || value.length > 253 || /^[\d.]+$/.test(value)) return false;
  return value.split(".").every((label) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
}

/** Jeton `/sora/` : double base64 sans padding du chiffrement AES-CTR du chemin. */
function abyssChunkToken(path: string, size: number): string {
  const digits = Buffer.from(String(size).split("").map(Number));
  const key = Buffer.from(createHash("md5").update(digits).digest("hex"), "utf8");
  const cipher = createCipheriv("aes-256-ctr", key, key.subarray(0, 16));
  const encrypted = Buffer.concat([cipher.update(Buffer.from(path, "utf8")), cipher.final()]);
  const inner = encrypted.toString("base64").replace(/=+$/, "");
  return Buffer.from(inner, "utf8").toString("base64").replace(/=+$/, "");
}

function chunkStreamUrl(config: AbyssChunkConfig): string {
  return `https://abyss.local/chunk/${Buffer.from(JSON.stringify(config), "utf8").toString("base64url")}`;
}

/** Manifeste d'une source sans URL directe (film, 1080p découpé) : tête `.fd` + parts `/sora/`. */
function buildChunkConfig(datas: AbyssDatas, source: AbyssSource): AbyssChunkConfig | null {
  const size = Number(source.size);
  const resId = Number(source.res_id);
  const sub = String(source.sub ?? "").trim();
  if (!Number.isSafeInteger(size) || size <= ABYSS_ENC_HEAD || !Number.isSafeInteger(resId) || resId <= 0 || !sub) return null;
  const mp4 = datas.media.mp4;
  const domains = (mp4?.domains ?? []).filter(isAbyssBareHost);
  const primary = domains.find((domain) => domain.includes(sub))
    ?? (domains.length > 0 ? domains[Math.floor(size % domains.length)] : "");
  if (!primary || !isAbyssBareHost(primary)) return null;
  const part = Math.min(size, ABYSS_PART);
  let first: AbyssChunkConfig["f"];
  for (const entry of mp4?.fristDatas ?? []) {
    const firstSize = Number(entry.partSize);
    const total = Number(entry.size);
    if (Number(entry.res_id) !== resId || total !== size || !Number.isSafeInteger(firstSize) || firstSize <= 0 || firstSize > size || firstSize % part !== 0) continue;
    if (entry.codec && source.codec && entry.codec.toLowerCase() !== source.codec.toLowerCase()) continue;
    if (typeof entry.url !== "string" || !entry.url) continue;
    let parsed: URL;
    try {
      parsed = new URL(entry.url);
    } catch {
      continue;
    }
    if (parsed.protocol !== "https:" || !isAbyssBareHost(parsed.hostname) || parsed.port) continue;
    let seed = "";
    try { seed = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? ""); } catch { seed = ""; }
    if (!seed) continue;
    first = { u: entry.url, s: firstSize, k: seed };
    break;
  }
  const hosts = [primary, ...domains.filter((domain) => domain !== primary)].slice(0, 12);
  return { m: datas.md5Id, r: resId, s: size, h: primary, hs: hosts, ...(first ? { f: first } : {}) };
}

function looksLikePlainMp4Head(bytes: Buffer): boolean {
  return bytes.length >= 8 && bytes.subarray(4, 8).toString("latin1") === "ftyp";
}

function looksLikeEncryptedHead(seed: string, bytes: Buffer): boolean {
  if (bytes.length < 8) return false;
  const key = Buffer.from(createHash("md5").update(seed, "utf8").digest("hex"), "utf8");
  const decipher = createDecipheriv("aes-256-ctr", key, key.subarray(0, 16));
  const plain = Buffer.concat([decipher.update(bytes), decipher.final()]);
  return looksLikePlainMp4Head(plain);
}

async function probeChunkUrl(
  url: string,
  headers: Record<string, string>,
  range: string,
  signal: AbortSignal,
): Promise<Buffer | null> {
  const timeout = AbortSignal.timeout(7_000);
  const combined = AbortSignal.any([signal, timeout]);
  try {
    const response = await fetch(url, {
      headers: { ...headers, Range: range },
      signal: combined,
      redirect: "follow",
      cache: "no-store",
    });
    if (response.status !== 200 && response.status !== 206) return null;
    if (response.status === 200 && Number(response.headers.get("content-length") ?? 0) > 65_536) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return Buffer.from(await response.arrayBuffer());
  } catch {
    return null;
  }
}

async function probeAbyssChunk(
  config: AbyssChunkConfig,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<boolean> {
  const part = Math.min(config.s, ABYSS_PART);
  if (config.f) {
    const head = await probeChunkUrl(config.f.u, headers, "bytes=0-15", signal);
    if (!head || !looksLikeEncryptedHead(config.f.k, head)) return false;
  } else {
    const token = abyssChunkToken(`/mp4/${config.m}/${config.r}/${config.s}/${part}/0`, config.s);
    const head = await probeChunkUrl(`https://${config.h}/sora/${config.s}/${token}`, headers, "bytes=0-15", signal);
    if (!head || !looksLikePlainMp4Head(head)) return false;
  }
  const tokenPart = (index: number) => {
    const token = abyssChunkToken(`/mp4/${config.m}/${config.r}/${config.s}/${part}/${index}`, config.s);
    return `https://${config.h}/sora/${config.s}/${token}`;
  };
  const firstTokenPart = config.f ? config.f.s / part : 1;
  if (firstTokenPart * part < config.s) {
    const lo = firstTokenPart * part;
    const want = Math.min(part, config.s - lo);
    const probe = await probeChunkUrl(tokenPart(firstTokenPart), headers, `bytes=0-${Math.min(15, want - 1)}`, signal);
    if (!probe || probe.length !== Math.min(16, want)) return false;
    const last = Math.floor((config.s - 1) / part);
    if (last > firstTokenPart) {
      const lastWant = config.s - last * part;
      const window = Math.min(16, lastWant);
      const tail = await probeChunkUrl(tokenPart(last), headers, `bytes=${lastWant - window}-${lastWant - 1}`, signal);
      if (!tail || tail.length !== window) return false;
    }
  }
  return true;
}

async function streamFromEmbed(
  embedUrl: string,
  signal: AbortSignal,
): Promise<{ url: string; headers: Record<string, string>; label: string | null; decrypt: "abyss-mp4" | "abyss-chunk" } | null> {
  const page = await fetchText(embedUrl, {
    headers: {
      "User-Agent": DESSINANIME_UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "fr-FR,fr;q=0.9",
      Referer: `${SITE}/`,
      Origin: SITE,
    },
    timeoutMs: 15_000,
    signal,
  });
  if (!page?.ok) return null;
  const datas = parseAbyssDatas(page.text);
  if (!datas) return null;

  const baseSources = (datas.media.mp4?.sources ?? [])
    .filter((source) => source && source.status !== false && Number(source.size) > ABYSS_ENC_HEAD)
    .sort((a, b) => (
      labelHeight(b.label) - labelHeight(a.label)
      || Number(/h\.?264/i.test(b.codec ?? "")) - Number(/h\.?264/i.test(a.codec ?? ""))
      || Number(b.size ?? 0) - Number(a.size ?? 0)
    ));
  const headers: Record<string, string> = {
    Origin: ABYSS_ORIGIN,
    Referer: `${ABYSS_ORIGIN}/`,
    "User-Agent": DESSINANIME_UA,
  };
  // 1) Fichier direct complet (720p/480p des épisodes : `partSize` absent ou nul).
  const directSources = baseSources.filter((source) => (
    typeof source.url === "string"
    && typeof source.path === "string"
    // Une source découpée (`partSize` > 0) ne sert que le premier segment par
    // son URL directe (ex. 1080p tronqué) : elle passe par les parts `/sora/`.
    && !(Number(source.partSize) > 0)
  ));
  for (const source of directSources.slice(0, 4)) {
    if (signal.aborted) break;
    const url = directSourceUrl(source);
    if (!url) continue;
    const ok = await probeAbyssFile(url, headers, signal);
    if (!ok) continue;
    return { url, headers, label: source.label?.trim() || null, decrypt: "abyss-mp4" };
  }
  // 2) Source découpée (films : pas d'URL directe ; 1080p des épisodes).
  // On privilégie le 720p complet : le 1080p découpé s'avère parfois lent ou
  // tronqué côté CDN, alors que le 720p se lit sans accroc.
  const chunkSources = baseSources.filter((source) => Boolean(source.sub?.trim()) && Number(source.res_id) > 0);
  const chunkAtMost720 = chunkSources.filter((source) => {
    const height = labelHeight(source.label);
    return height > 0 && height <= 720;
  });
  const orderedChunkSources = chunkAtMost720.length > 0 ? chunkAtMost720 : chunkSources;
  for (const source of orderedChunkSources.slice(0, 4)) {
    if (signal.aborted) break;
    const config = buildChunkConfig(datas, source);
    if (!config) continue;
    const ok = await probeAbyssChunk(config, headers, signal);
    if (!ok) continue;
    return { url: chunkStreamUrl(config), headers, label: source.label?.trim() || null, decrypt: "abyss-chunk" };
  }
  return null;
}

type DessinPage = { status: number; text: string; challenge: boolean; finalUrl: string };

function dessinPageResult(status: number, text: string, finalUrl: string): DessinPage {
  const challenge = (status === 403 || status === 503)
    && /just a moment|un instant|challenge-platform|v[ée]rification de s[ée]curit[ée]/i.test(text.slice(0, 6000));
  return { status, text, challenge, finalUrl };
}

async function fetchDessinPage(
  url: string,
  cf: string,
  signal: AbortSignal,
): Promise<DessinPage> {
  const headers = { ...PAGE_HEADERS, ...(cf ? { Cookie: cf } : {}) };
  const timeout = AbortSignal.timeout(12_000);
  const combined = AbortSignal.any([signal, timeout]);
  const response = await fetch(url, {
    headers,
    redirect: "follow",
    cache: "no-store",
    signal: combined,
  }).catch(() => null);
  let page = response ? dessinPageResult(response.status, await response.text().catch(() => ""), response.url) : null;
  // Cloudflare peut refuser l'empreinte Node malgré un cookie valide : on
  // retente avec l'empreinte Chrome du binaire d'impersonation.
  if ((!page || page.status === 403 || page.status === 503) && !signal.aborted) {
    const relayed = await impersonateRequest(url, {
      headers,
      timeoutMs: 12_000,
      signal,
      followRedirects: true,
    }).catch(() => null);
    if (relayed) {
      const relayedPage = dessinPageResult(relayed.status, relayed.text, relayed.finalUrl);
      if (!page || relayedPage.status === 200) page = relayedPage;
    }
  }
  return page ?? { status: 0, text: "", challenge: false, finalUrl: "" };
}

/** Insiste un peu après une session fraîche : Cloudflare peut refuser la 1re requête. */
async function fetchDessinPageStable(url: string, cf: string, signal: AbortSignal): Promise<DessinPage> {
  let page = await fetchDessinPage(url, cf, signal);
  for (let attempt = 0; attempt < 2 && !signal.aborted; attempt += 1) {
    if (page.status === 200 && !page.challenge && page.text) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
    page = await fetchDessinPage(url, cf, signal);
  }
  return page;
}

async function callPlayerApi(
  playerId: string,
  pageUrl: string,
  cookie: string,
  signal: AbortSignal,
): Promise<{ status: number; url: string | null }> {
  const timeout = AbortSignal.timeout(10_000);
  const combined = AbortSignal.any([signal, timeout]);
  try {
    const response = await fetch(`${SITE}/api/players/${playerId}`, {
      method: "POST",
      headers: {
        "User-Agent": DESSINANIME_UA,
        Accept: "application/json",
        Origin: SITE,
        Referer: pageUrl,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      signal: combined,
      cache: "no-store",
    });
    const text = await response.text().catch(() => "");
    if (response.ok) {
      try {
        const data = JSON.parse(text) as { url?: unknown };
        if (typeof data.url === "string" && /^https?:\/\//i.test(data.url)) return { status: response.status, url: data.url };
      } catch {
        // réponse illisible
      }
    }
    return { status: response.status, url: null };
  } catch {
    return { status: 0, url: null };
  }
}

async function targetFor(context: ProviderContext): Promise<{ slug: string; mediaType: "tv" | "movie" } | null> {
  const rawSlug = context.dessinAnimeSlug?.trim().replace(/^\/+|\/+$/g, "");
  if (rawSlug) return compatibleDessinSlug(rawSlug, context.tmdbId) ? { slug: rawSlug, mediaType: context.mediaType } : null;
  if (!(context.tmdbId > 0)) return null;
  try {
    const docs = await (await catalogueCollection())
      .find(
        { tmdbId: context.tmdbId, dessinAnimeSlug: { $type: "string", $ne: "" } },
        { projection: { id: 1, mediaType: 1, dessinAnimeSlug: 1 } },
      )
      .toArray();
    const doc = docs.find((entry) => (
      context.mediaType === "movie"
        ? /^movie-/i.test(entry.id) || entry.mediaType === "movie"
        : /^tv-/i.test(entry.id) || entry.mediaType === "tv"
    ));
    const slug = typeof doc?.dessinAnimeSlug === "string" ? doc.dessinAnimeSlug.trim().replace(/^\/+|\/+$/g, "") : "";
    if (!slug || !compatibleDessinSlug(slug, context.tmdbId)) return null;
    const mediaType: "tv" | "movie" = /^movie-/i.test(doc?.id ?? "") || doc?.mediaType === "movie" ? "movie" : "tv";
    return { slug, mediaType };
  } catch {
    return null;
  }
}

export async function extractDessinAnimeStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { signal } = context;
  const target = await targetFor(context);
  if (!target) return [];
  const pageUrl = target.mediaType === "movie"
    ? `${SITE}/movie/${target.slug}`
    : `${SITE}/tv/${target.slug}/${context.season ?? 1}/${context.episode ?? 1}`;

  let cookies = peekDessinAnimeCookies();
  let page: DessinPage | null = null;
  if (cookies.cf) {
    page = await fetchDessinPage(pageUrl, cookies.cf, signal);
    if (page.challenge || page.status === 403 || page.status >= 500 || !page.text) {
      const fresh = await getDessinAnimeSession(pageUrl, { force: true, freshClearance: true });
      if (!fresh) return [];
      cookies = { cf: fresh.cf, pass: fresh.pass };
      page = await fetchDessinPageStable(pageUrl, fresh.cf, signal);
    }
  } else {
    const fresh = await getDessinAnimeSession(pageUrl, { force: true, freshClearance: true });
    if (!fresh) return [];
    cookies = { cf: fresh.cf, pass: fresh.pass };
    page = await fetchDessinPageStable(pageUrl, fresh.cf, signal);
  }
  if (!page || page.status !== 200 || page.challenge || !sameDessinPage(pageUrl, page.finalUrl)) return [];

  const players = parsePlayers(page.text).slice(0, 8);
  if (players.length === 0) return [];

  const streams: ProviderStream[] = [];
  const seen = new Set<string>();
  for (const player of players) {
    if (signal.aborted) break;
    let cookieHeader = [cookies.cf, cookies.pass].filter(Boolean).join("; ");
    let response = await callPlayerApi(player.id, pageUrl, cookieHeader, signal);
    if (response.status === 401 || response.status === 403) {
      // `player_pass` absent ou expiré : nouvelle session Turnstile.
      invalidateDessinAnimeSession();
      const fresh = await getDessinAnimeSession(pageUrl, { force: true, freshClearance: false });
      if (!fresh) break;
      cookies = { cf: fresh.cf, pass: fresh.pass };
      cookieHeader = fresh.cookie;
      response = await callPlayerApi(player.id, pageUrl, cookieHeader, signal);
    }
    if (!response.url) continue;
    const info = await streamFromEmbed(response.url, signal).catch(() => null);
    if (!info || seen.has(info.url)) continue;
    seen.add(info.url);

    let host = "abyss";
    try { host = new URL(info.url).hostname.replace(/^www\./, ""); } catch { /* hôte inconnu */ }
    const stream: ProviderStream = {
      url: info.url,
      provider: "dessinanime",
      source: "DessinAnime · Abyss",
      language: player.language,
      format: "mp4",
      decrypt: info.decrypt,
      headers: info.headers,
      host,
      qualities: info.label ? [info.label] : [],
      title: context.titles[0],
    };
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
  return streams;
}
