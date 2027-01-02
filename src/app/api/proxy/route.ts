import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash } from "node:crypto";
import path from "node:path";

import { NextResponse } from "next/server";

import { impersonateRequest, warmImpersonation } from "@/lib/impersonate";
import { decodeProxyHeadersValue, decodeProxyTarget, encodeProxyHeadersValue, encodeProxyTarget } from "@/lib/proxy-headers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
// Même User-Agent que les fournisseurs : avec une version de Chrome récente,
// le CDN de Vidzy renvoie une playlist de variantes au lieu des segments.
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
// Les segments Vidzy font 1 à 3 Mo et le CDN met 2 à 11 s à les servir :
// 20 s coupait le téléchargement au milieu et le lecteur recevait une erreur
// fatale, ce qui le faisait repartir du début.
const TIMEOUT_MS = 60_000;

/**
 * CDN qui filtrent sur l'empreinte TLS : un `fetch` Node récolte un `403 nginx`
 * là où une empreinte Chrome passe. Pour ces hôtes, la requête part par
 * `scripts/curl-impersonate.py` (`curl_cffi`, `impersonate="chrome"`).
 */
const IMPERSONATE_HOSTS = /(?:tnmr\.org|owphbf24\.com|cloudwindow-route\.com|sprintcdn\.|vmnow\.online|vmget\.online)$/i;

/**
 * CDN qui répondent une AUTRE CHOSE selon le `Referer` : uqload sert le vrai
 * segment à qui n'envoie pas de Referer, et une page « Premium » (playlist de
 * 105 o) à qui envoie celui du site émetteur. Constaté sur Miaw : le même
 * segment faisait 376 Ko sans Referer et 105 o avec. Constaté aussi sur
 * Vidzy : son CDN répond 403 à un master demandé avec le Referer du site
 * émetteur, et 200 sans. Pour ces hôtes, le Referer du site source est retiré
 * (le User-Agent Chrome reste).
 */
const REFERER_SENSITIVE_HOSTS =
  /(?:^|\.)(?:uqload\.(?:vc|to|com|org)|vidzy\.(?:org|cc))$/i;
const IMPERSONATE_SCRIPT = path.join(process.cwd(), "scripts", "curl-impersonate.py");
const IMPERSONATE_PYTHON = process.env.CURL_CFFI_PYTHON ?? "python3";

type RelayResult = { ok: boolean; status: number; contentType: string; body: Buffer; headers: Record<string, string> };

/** Relaie une URL via `curl_cffi` (empreinte TLS Chrome). `null` = indisponible. */
function relayWithPython(
  url: string,
  options: { referer?: string | null; origin?: string | null; userAgent?: string | null; range?: string | null },
): Promise<RelayResult | null> {
  const args = [IMPERSONATE_SCRIPT, url];
  if (options.referer) args.push("--referer", options.referer);
  if (options.origin) args.push("--origin", options.origin);
  if (options.userAgent) args.push("--user-agent", options.userAgent);
  if (options.range) args.push("--range", options.range);

  return new Promise((resolve) => {
    execFile(
      IMPERSONATE_PYTHON,
      args,
      { timeout: TIMEOUT_MS + 5_000, maxBuffer: 64 * 1024 * 1024, encoding: "buffer" },
      (error, stdout, stderr) => {
        if (error) {
          // Code 3 = curl_cffi absent : on laisse l'appelant retomber sur fetch.
          if ((error as NodeJS.ErrnoException & { code?: number }).code !== 0) resolve(null);
          return;
        }
        const meta = stderr.toString("utf8");
        const status = Number.parseInt(/^status:\s*(\d+)/m.exec(meta)?.[1] ?? "0", 10);
        if (!status) {
          resolve(null);
          return;
        }
        const header = (name: string) => new RegExp(`^${name}:\\s*(.+)$`, "mi").exec(meta)?.[1]?.trim() ?? "";
        resolve({
          ok: status >= 200 && status < 300,
          status,
          contentType: header("content-type"),
          body: stdout,
          headers: {
            "content-range": header("content-range"),
            "accept-ranges": header("accept-ranges"),
          },
        });
      },
    );
  });
}

/** Relaie via `curl-impersonate` (binaire Node), puis `curl_cffi` si présent. */
async function relayWithImpersonation(
  url: string,
  options: { referer?: string | null; origin?: string | null; userAgent?: string | null; range?: string | null },
): Promise<RelayResult | null> {
  const headers: Record<string, string> = { Accept: "*/*" };
  if (options.referer) headers.Referer = options.referer;
  if (options.origin) headers.Origin = options.origin;
  if (options.userAgent) headers["User-Agent"] = options.userAgent;
  if (options.range) headers.Range = options.range;
  const relayed = await impersonateRequest(url, {
    headers,
    followRedirects: true,
    timeoutMs: TIMEOUT_MS,
    // Le proxy relaie la vidéo en cours de lecture : il ne doit pas attendre
    // derrière les requêtes de scraping encore en vol.
    priority: true,
  });
  if (relayed) {
    return {
      ok: relayed.status >= 200 && relayed.status < 300,
      status: relayed.status,
      contentType: relayed.headers["content-type"] ?? "",
      body: relayed.body,
      headers: {
        "content-range": relayed.headers["content-range"] ?? "",
        "accept-ranges": relayed.headers["accept-ranges"] ?? "",
      },
    };
  }
  return relayWithPython(url, options);
}

/**
 * Un master à variantes ne doit être renvoyé intact que si ses URI RELATIVES
 * se résolvent depuis la racine de son dossier. Vidzy nomme `master.m3u8`
 * aussi bien son master (`…/,code_n,.urlset/master.m3u8`) que sa playlist de
 * segments (`…/troll/master.m3u8`, `…/,code/master.m3u8`) : seule la première
 * forme reste intacte, l'autre est réécrite pour que ses segments passent par
 * le proxy — sinon le lecteur ne lit qu'un fichier de quelques secondes.
 */
/** Extensions de segments : jamais du texte, quoi qu'annonce le CDN. */
const SEGMENT_EXT = /\.(?:ts|m4s|mp4|m4v|aac|m4a|mp3|vtt|key|jpg|jpeg|png|webp|webm|cmfv|cmfa)$/i;

function isPlaylistUrl(url: URL, contentType: string): boolean {
  if (SEGMENT_EXT.test(url.pathname)) return false;
  return /mpegurl/i.test(contentType) || /\.m3u8(?:[?#]|$)/i.test(url.pathname + url.search);
}

function isMasterPlaylist(body: string, url: URL): boolean {
  if (!/#EXT-X-STREAM-INF/i.test(body)) return false;
  return /\/\.urlset\/master\.m3u8$/i.test(url.pathname);
}

function rewritePlaylist(
  body: string,
  baseUrl: string,
  requestUrl: URL,
  inherited: { referer?: string | null; origin?: string | null } = {},
): string {
  const proxyFor = (target: string) => {
    const absolute = new URL(target, baseUrl);
    // Certains masters signent l'URL par une query (`?s=…&e=…` chez Vidzy,
    // `?t=…` ailleurs) et exigent la même signature sur chaque variante et
    // chaque segment. `new URL(relative, base)` perd la query du parent : on
    // la reporte sur les URI relatives/sans query de la même origine.
    const parent = new URL(baseUrl);
    if (parent.search && absolute.origin === parent.origin) {
      for (const [key, value] of parent.searchParams) {
        if (!absolute.searchParams.has(key)) absolute.searchParams.append(key, value);
      }
    }
    const params = new URLSearchParams({ u: encodeProxyTarget(absolute.toString()) });
    // Les en-têtes de source repartent ENCODÉS (`h`) : segments et clés ne
    // portent plus le nom du site dans leur URL. On reprend les en-têtes
    // DÉJÀ DÉCODÉS (paramètre `h` du master compris), sinon les playlists
    // enfants perdaient le Referer/Origin du parent.
    const packed = encodeProxyHeadersValue({
      referer: inherited.referer ?? requestUrl.searchParams.get("referer"),
      origin: inherited.origin ?? requestUrl.searchParams.get("origin"),
    });
    if (packed) params.set("h", packed);
    const userAgent = requestUrl.searchParams.get("user-agent");
    if (userAgent) params.set("user-agent", userAgent);
    return `/api/proxy?${params.toString()}`;
  };

  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        // Réécrit les URI absolues à l'intérieur des balises HLS (clés, médias).
        const rewritten = line.replace(/URI="([^"]+)"/g, (_match, uri: string) => `URI="${proxyFor(uri)}"`);

        // Sous-titres : certains masters (shaka-packager) déclarent
        // une piste anglaise en `DEFAULT=YES`, que hls.js active d'office — le
        // navigateur affiche alors « English » et lance les sous-titres sans
        // qu'on l'ait demandé. On neutralise ce défaut, sauf pour le français.
        if (rewritten.startsWith("#EXT-X-MEDIA:") && /TYPE=SUBTITLES/i.test(rewritten)) {
          const isFrench = /LANGUAGE="(?:fr|fre|fra)/i.test(rewritten);
          // On nettoie aussi les virgules doublées (`NAME="FR Forced",,AUTO…`).
          const withoutDefault = rewritten
            .replace(/,?DEFAULT=(?:YES|NO)/gi, "")
            .replace(/,{2,}/g, ",")
            .replace(/,\s*$/, "");
          return `${withoutDefault},DEFAULT=${isFrench ? "YES" : "NO"}`;
        }
        return rewritten;
      }
      // Ligne de playlist (variante ou piste) : servie en direct, voir plus haut.
      return proxyFor(trimmed);
    })
    .join("\n");
}

/** Construit la réponse du proxy à partir d'un relais avec empreinte. */
function relayResponse(
  relayed: RelayResult,
  target: URL,
  rawRequested: boolean,
  requestUrl: URL,
  inherited: { referer?: string | null; origin?: string | null },
): NextResponse {
  const isPlaylist = isPlaylistUrl(target, relayed.contentType);
  const raw = rawRequested && isMasterPlaylist(relayed.body.toString("utf8"), target);
  if (isPlaylist) {
    return new NextResponse(raw ? relayed.body.toString("utf8") : rewritePlaylist(relayed.body.toString("utf8"), target.toString(), requestUrl, inherited), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }
  const passthrough = new Headers({
    "Content-Type": relayed.contentType || "application/octet-stream",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "private, max-age=300",
  });
  for (const [key, value] of Object.entries(relayed.headers)) {
    if (value) passthrough.set(key, value);
  }
  return new NextResponse(new Uint8Array(relayed.body), { status: relayed.status, headers: passthrough });
}

const ABYSS_ENC_HEAD = 65_536;

const MASK_128 = (BigInt(1) << BigInt(128)) - BigInt(1);

function ctrCounter(iv: Buffer, block: bigint): Buffer {
  const base = BigInt(`0x${iv.toString("hex")}`);
  const value = (base + block) & MASK_128;
  return Buffer.from(value.toString(16).padStart(32, "0"), "hex");
}

/** Déchiffre sur place la zone [0, 65 536) d'un MP4 Abyss. */
function decryptAbyssHeadInPlace(key: Buffer, body: Buffer, fileOffset: number): void {
  if (fileOffset >= ABYSS_ENC_HEAD || body.length === 0) return;
  const length = Math.min(body.length, ABYSS_ENC_HEAD - fileOffset);
  const decipher = createDecipheriv(
    "aes-256-ctr",
    key,
    ctrCounter(key.subarray(0, 16), BigInt(Math.floor(fileOffset / 16))),
  );
  const skip = fileOffset % 16;
  if (skip) decipher.update(Buffer.alloc(skip));
  const plain = Buffer.concat([decipher.update(body.subarray(0, length)), decipher.final()]);
  plain.copy(body, 0, 0, length);
}

const ABYSS_PART = 2 * 1024 * 1024;
const ABYSS_MAX_RESPONSE = 4 * 1024 * 1024;

/** Hôte DNS nu (pas d'IP, de port, de chemin) comme dans le manifeste Abyss. */
function isAbyssBareHost(value: string): boolean {
  if (!value || value.length > 253 || /^[\d.]+$/.test(value)) return false;
  return value.split(".").every((label) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
}

type AbyssChunkConfig = {
  m: number;
  r: number;
  s: number;
  h: string;
  hs?: string[];
  f?: { u: string; s: number; k: string };
};

/** Jeton `/sora/` : double base64 sans padding du chiffrement AES-CTR du chemin. */
function abyssChunkToken(path: string, size: number): string {
  const digits = Buffer.from(String(size).split("").map(Number));
  const key = Buffer.from(createHash("md5").update(digits).digest("hex"), "utf8");
  const cipher = createCipheriv("aes-256-ctr", key, key.subarray(0, 16));
  const encrypted = Buffer.concat([cipher.update(Buffer.from(path, "utf8")), cipher.final()]);
  const inner = encrypted.toString("base64").replace(/=+$/, "");
  return Buffer.from(inner, "utf8").toString("base64").replace(/=+$/, "");
}

function decodeAbyssChunkConfig(target: URL): AbyssChunkConfig | null {
  const match = /^\/chunk\/([A-Za-z0-9_-]+)$/.exec(target.pathname);
  if (!match?.[1]) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(Buffer.from(match[1], "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  const m = Number(raw.m);
  const r = Number(raw.r);
  const s = Number(raw.s);
  const h = typeof raw.h === "string" ? raw.h : "";
  if (!Number.isSafeInteger(m) || m <= 0 || !Number.isSafeInteger(r) || r <= 0 || !Number.isSafeInteger(s) || s <= ABYSS_ENC_HEAD) return null;
  if (!isAbyssBareHost(h)) return null;
  const part = Math.min(s, ABYSS_PART);
  const hs = Array.isArray(raw.hs) ? raw.hs.filter((host): host is string => typeof host === "string" && isAbyssBareHost(host)) : [];
  let f: AbyssChunkConfig["f"];
  if (raw.f && typeof raw.f === "object") {
    const candidate = raw.f as Record<string, unknown>;
    const u = typeof candidate.u === "string" ? candidate.u : "";
    const fs = Number(candidate.s);
    const k = typeof candidate.k === "string" ? candidate.k : "";
    try {
      const parsed = new URL(u);
      if (parsed.protocol === "https:" && isAbyssBareHost(parsed.hostname) && !parsed.port
        && Number.isSafeInteger(fs) && fs > 0 && fs <= s && fs % part === 0 && k) {
        f = { u, s: fs, k };
      }
    } catch {
      // tête ignorée : toutes les parts passeront par les jetons
    }
  }
  return { m, r, s, h, hs, ...(f ? { f } : {}) };
}

function parseAbyssRange(header: string | null, size: number): { start: number; end: number } | null {
  const fallbackEnd = Math.min(size - 1, ABYSS_MAX_RESPONSE - 1);
  if (!header) return { start: 0, end: fallbackEnd };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return { start: 0, end: fallbackEnd };
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return null;
  let end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (!Number.isSafeInteger(end) || end < start) return null;
  end = Math.min(end, start + ABYSS_MAX_RESPONSE - 1);
  return { start, end };
}

async function fetchAbyssChunkPart(
  config: AbyssChunkConfig,
  index: number,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Buffer> {
  const partSize = Math.min(config.s, ABYSS_PART);
  const lo = index * partSize;
  const hi = Math.min(lo + partSize - 1, config.s - 1);
  const want = hi - lo + 1;
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);

  if (config.f && lo < config.f.s) {
    const response = await fetch(config.f.u, {
      headers: { ...headers, Range: `bytes=${lo}-${hi}` },
      redirect: "follow",
      cache: "no-store",
      signal: requestSignal,
    });
    if (response.status !== 206 && response.status !== 200) {
      throw new Error(`part .fd ${index} HTTP ${response.status}`);
    }
    let body = Buffer.from(await response.arrayBuffer());
    if (body.length !== want) {
      if (response.status === 200 && body.length >= lo + want) body = body.subarray(lo, lo + want);
      else throw new Error(`part .fd ${index} : ${body.length} octets au lieu de ${want}`);
    }
    if (lo < ABYSS_ENC_HEAD) {
      const seed = decodeURIComponent(config.f.k);
      const key = Buffer.from(createHash("md5").update(seed, "utf8").digest("hex"), "utf8");
      decryptAbyssHeadInPlace(key, body, lo);
    }
    return body;
  }

  const path = `/mp4/${config.m}/${config.r}/${config.s}/${partSize}/${index}`;
  const token = abyssChunkToken(path, config.s);
  const hosts = [...new Set([config.h, ...(config.hs ?? [])])];
  let lastError: unknown = null;
  for (const host of hosts) {
    try {
      const response = await fetch(`https://${host}/sora/${config.s}/${token}`, {
        headers: { ...headers, Range: `bytes=0-${want - 1}` },
        redirect: "follow",
        cache: "no-store",
        signal: requestSignal,
      });
      if (response.status !== 206 && response.status !== 200) {
        lastError = new Error(`part ${index} HTTP ${response.status}`);
        continue;
      }
      let body = Buffer.from(await response.arrayBuffer());
      if (body.length !== want) {
        if (response.status === 200 && body.length >= want) body = body.subarray(0, want);
        else {
          lastError = new Error(`part ${index} : ${body.length} octets au lieu de ${want}`);
          continue;
        }
      }
      return body;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`part ${index} indisponible`);
}

/** MP4 Abyss découpé : tête `.fd` chiffrée puis parts `/sora/` de 2 Mio assemblées à la volée. */
async function relayAbyssChunk(target: URL, request: Request, headers: Record<string, string>): Promise<NextResponse> {
  const config = decodeAbyssChunkConfig(target);
  if (!config) return NextResponse.json({ error: "Flux Abyss invalide." }, { status: 400 });
  const range = parseAbyssRange(request.headers.get("range"), config.s);
  if (!range) {
    return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${config.s}` } });
  }
  const partSize = Math.min(config.s, ABYSS_PART);
  const firstPart = Math.floor(range.start / partSize);
  const lastPart = Math.floor(range.end / partSize);
  try {
    const indices: number[] = [];
    for (let index = firstPart; index <= lastPart; index++) indices.push(index);
    const buffers = await Promise.all(
      indices.map((index) => fetchAbyssChunkPart(config, index, headers, request.signal)),
    );
    const combined = Buffer.concat(buffers);
    const startOffset = range.start - firstPart * partSize;
    const body = combined.subarray(startOffset, startOffset + (range.end - range.start + 1));
    const outgoing = new Headers({
      "Content-Type": "video/mp4",
      "Content-Length": String(body.length),
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${range.start}-${range.start + body.length - 1}/${config.s}`,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "private, max-age=300",
    });
    return new NextResponse(new Uint8Array(body), { status: 206, headers: outgoing });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[api/proxy:abyss-chunk]", message);
    return NextResponse.json({ error: "Impossible de relayer ce flux." }, { status: 502 });
  }
}

/**
 * MP4 Abyss (`*.sssrr.org` / domaine équivalent) : les 65 536 premiers octets
 * sont chiffrés AES-256-CTR avec `md5hex(nom_du_fichier)` comme clé (et ses
 * 16 premiers octets comme compteur) ; le reste du fichier est en clair.
 * Le proxy déchiffre la zone concernée par la requête Range et force
 * `video/mp4` (le CDN annonce `application/octet-stream`).
 */
async function relayAbyssMp4(target: URL, request: Request, headers: Record<string, string>): Promise<NextResponse> {
  const requested = request.headers.get("range");
  let rangeHeader = requested;
  const open = requested ? /^bytes=(\d+)-$/.exec(requested) : null;
  if (open) {
    const start = Number(open[1]);
    rangeHeader = `bytes=${start}-${start + 4 * 1024 * 1024 - 1}`;
  } else if (!rangeHeader) {
    rangeHeader = "bytes=0-4194303";
  }
  try {
    const response = await fetch(target, {
      headers: { ...headers, ...(rangeHeader ? { Range: rangeHeader } : {}) },
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok && response.status !== 206) {
      const status = response.status === 404 ? 404 : response.status === 403 ? 403 : 502;
      return NextResponse.json({ error: `Flux indisponible (HTTP ${response.status}).`, upstream: response.status }, { status });
    }
    const body = Buffer.from(await response.arrayBuffer());
    const contentRangeHeader = response.headers.get("content-range");
    const contentRange = contentRangeHeader ? /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(contentRangeHeader) : null;
    const start = contentRange ? Number(contentRange[1]) : 0;
    const total = contentRange ? Number(contentRange[3]) : (Number(response.headers.get("content-length")) || body.length);
    if (start < ABYSS_ENC_HEAD && body.length > 0) {
      let segment = "";
      try { segment = decodeURIComponent(target.pathname.split("/").filter(Boolean).pop() ?? ""); } catch { segment = ""; }
      const key = Buffer.from(createHash("md5").update(segment, "utf8").digest("hex"), "utf8");
      decryptAbyssHeadInPlace(key, body, start);
    }
    const outgoing = new Headers({
      "Content-Type": "video/mp4",
      "Content-Length": String(body.length),
      "Accept-Ranges": "bytes",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "private, max-age=300",
    });
    if (contentRange) {
      outgoing.set("Content-Range", `bytes ${start}-${start + body.length - 1}/${total}`);
    }
    return new NextResponse(new Uint8Array(body), { status: contentRange ? 206 : response.status, headers: outgoing });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[api/proxy:abyss]", message);
    return NextResponse.json({ error: "Impossible de relayer ce flux." }, { status: 502 });
  }
}

/**
 * GET /api/proxy?url=…&referer=…&origin=…
 * Relaie un flux m3u8 / mp4 / mpd en ajoutant les en-têtes exigés par
 * l'hébergeur (Referer, Origin, User-Agent) et en réécrivant les playlists HLS
 * pour que segments et clés passent eux aussi par le proxy.
 */
export async function GET(request: Request) {
  warmImpersonation();
  const requestUrl = new URL(request.url);
  // `raw=1` : le master part intact (ses URI relatives sont résolues par le
  // navigateur). Seul le MASTER, jamais une playlist de segments : celle-ci
  // doit passer par le proxy, sinon les segments sont demandés en direct au CDN
  // (sans en-têtes, bloqués par ORB) et le lecteur ne peut rien analyser.
  const rawRequested = requestUrl.searchParams.get("raw") === "1";
  // Deux formes acceptées : `u` (cible encodée, celle qu'on émet) et `url`
  // (anciennes URLs déjà en cache et appels directs). Dans les deux cas, le
  // nom du site n'apparaît pas dans l'URL publique du premier cas.
  const rawUrl = (() => {
    const token = requestUrl.searchParams.get("u");
    if (token) {
      const decoded = decodeProxyTarget(token);
      if (decoded) {
        // Le protocole n'est pas dans le jeton : https, sauf si le CDN n'en
        // a pas (aucun cas connu, mais `http` reste possible par `url`).
        return `https://${decoded}`;
      }
    }
    return requestUrl.searchParams.get("url");
  })();
  if (!rawUrl) {
    return NextResponse.json({ error: "Paramètre « u » (ou « url ») requis." }, { status: 400 });
  }

  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: "URL invalide." }, { status: 400 });
  }
  if (!ALLOWED_PROTOCOLS.has(target.protocol)) {
    return NextResponse.json({ error: "Protocole non autorisé." }, { status: 400 });
  }

  const headers: Record<string, string> = {
    "User-Agent": requestUrl.searchParams.get("user-agent") ?? DEFAULT_UA,
    Accept: "*/*",
    "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
  };
  // En-têtes de la source. Ils voyagent chiffrés dans `h` : un `referer` en
  // clair écrivait « miaw.tv » en toutes lettres dans chaque URL de segment.
  // Les URLs déjà en cache (`referer`/`origin` à plat) restent acceptées.
  let sentReferer = requestUrl.searchParams.get("referer");
  let sentOrigin = requestUrl.searchParams.get("origin");
  const packed = requestUrl.searchParams.get("h");
  if (packed) {
    const decoded = decodeProxyHeadersValue(packed);
    sentReferer = decoded.referer ?? sentReferer;
    sentOrigin = decoded.origin ?? sentOrigin;
  }
  // Voir REFERER_SENSITIVE_HOSTS : ces CDN renvoient une page d'attente
  // « Premium » dès qu'ils reconnaissent le site émetteur.
  const dropReferer = REFERER_SENSITIVE_HOSTS.test(target.hostname);
  const referer = dropReferer ? null : sentReferer;
  const origin = dropReferer ? null : sentOrigin;
  if (referer) headers.Referer = referer;
  if (origin) headers.Origin = origin;
  const abyssMode = requestUrl.searchParams.get("abyss");
  if (abyssMode === "chunk") {
    return relayAbyssChunk(target, request, headers);
  }
  if (abyssMode === "1") {
    return relayAbyssMp4(target, request, headers);
  }
  const range = request.headers.get("range");
  const mp4 = requestUrl.searchParams.get("format") === "mp4";
  const openRange = mp4 && range ? /^bytes=(\d+)-$/.exec(range) : null;
  // Éviter qu’une seule requête ouverte englobe plusieurs Go et dépasse le délai du proxy.
  if (openRange) {
    const start = Number(openRange[1]);
    headers.Range = `bytes=${start}-${start + 4 * 1024 * 1024 - 1}`;
  } else if (range) headers.Range = range;

  if (IMPERSONATE_HOSTS.test(target.hostname)) {
    const relayed = await relayWithImpersonation(target.toString(), {
      referer,
      origin,
      userAgent: headers["User-Agent"],
      range: headers.Range ?? null,
    });
    if (relayed) {
      if (!relayed.ok && relayed.status !== 206) {
        return NextResponse.json(
          { error: `Flux indisponible (HTTP ${relayed.status}).` },
          { status: relayed.status === 404 ? 404 : 502 },
        );
      }
      // Un segment `.ts` n'est JAMAIS une playlist, même quand le CDN annonce
      // `application/vnd.apple.mpegurl` par défaut sur tout son domaine (cas
      // uqload/Miaw) : le réécrire rendait 230 o de texte au lieu de la vidéo,
      // et hls.js tombait en `fragParsingError`.
      return relayResponse(relayed, target, rawRequested, requestUrl, { referer, origin });
    }
  }

  try {
    const response = await fetch(target, {
      headers,
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok && response.status !== 206) {
      // Cloudflare peut refuser une IP datacenter (403/503) alors que
      // l'empreinte TLS d'un vrai navigateur passe : on retente avant de
      // rendre l'erreur au lecteur.
      if ([403, 429, 503].includes(response.status)) {
        try { await response.body?.cancel(); } catch { /* corps déjà consommé */ }
        const relayed = await relayWithImpersonation(target.toString(), {
          referer,
          origin,
          userAgent: headers["User-Agent"],
          range: headers.Range ?? null,
        });
        if (relayed && (relayed.ok || relayed.status === 206)) {
          return relayResponse(relayed, target, rawRequested, requestUrl, { referer: headers.Referer, origin: headers.Origin });
        }
      }
      // 403 renvoyé par le CDN Vidzy = jeton expiré ou limite du plan gratuit
      // (`play_limit_box` dans l'embed). On le transmet tel quel pour que le
      // lecteur puisse redemander un embed neuf au lieu de boucler.
      const status = response.status === 404 ? 404 : response.status === 403 ? 403 : 502;
      return NextResponse.json({ error: `Flux indisponible (HTTP ${response.status}).`, upstream: response.status }, { status });
    }

    const contentType = response.headers.get("content-type") ?? "";
    // Certains relais MP4 annoncent `text/html` (ou rien) tout en servant un
    // vrai MP4 : avec `format=mp4`, on impose le type vidéo pour que <video>
    // ne refuse pas le flux (`nosniff`).
    const effectiveType = mp4 && (!contentType || /^text\//i.test(contentType)) ? "video/mp4" : contentType;
    const isPlaylist = isPlaylistUrl(target, effectiveType);

    if (isPlaylist) {
      const body = await response.text();
      const raw = rawRequested && isMasterPlaylist(body, target);
      return new NextResponse(raw ? body : rewritePlaylist(body, response.url || target.toString(), requestUrl, { referer: headers.Referer, origin: headers.Origin }), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    const passthrough = new Headers();
    for (const key of ["content-type", "content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
      const value = response.headers.get(key);
      if (value) passthrough.set(key, value);
    }
    if (mp4 && effectiveType) passthrough.set("Content-Type", effectiveType);
    passthrough.set("Access-Control-Allow-Origin", "*");
    passthrough.set("Cache-Control", "private, max-age=300");
    return new NextResponse(response.body, { status: response.status, headers: passthrough });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[api/proxy]", message);
    return NextResponse.json({ error: "Impossible de relayer ce flux." }, { status: 502 });
  }
}
