/**
 * Requêtes HTTP avec une empreinte TLS/HTTP2 de vrai navigateur.
 *
 * Pourquoi : en production (Render, IP datacenter), Cloudflare répond 403
 * « Just a moment… » aux requêtes `fetch` de Node sur certains sites
 * (miaw.tv, api.franime.fr…), alors que le même code passe en local. Un
 * navigateur réel utilise une empreinte TLS différente : `curl-impersonate`
 * (projet lexiforest, binaire statique) reproduit cette empreinte.
 *
 * Le binaire est téléchargé une seule fois (sha256 vérifié, comme le paquet
 * `@webcrawl/curl-impersonate`), mis en cache dans le dossier temporaire du
 * processus, puis réutilisé. Si le téléchargement échoue (réseau bloqué), les
 * appelants retombent simplement sur `fetch` : rien ne casse.
 */

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as https from "node:https";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const IMPERSONATE_VERSION = "v2.3.2";
const RELEASE_BASE = `https://github.com/lexiforest/curl-impersonate/releases/download/${IMPERSONATE_VERSION}`;
const PROFILE = "chrome150";

/** Mêmes empreintes que `@webcrawl/curl-impersonate@1.5.2`. */
const ASSET_SHA256: Record<string, string> = {
  "arm64-macos": "638ed43cc93cb5da91f794ff23fce1735fec3dc5c09ee87cc499d802c25d2d35",
  "x86_64-macos": "4e9fe855a34d011de88bf216c196f6957624526678b99b4f2135acc9ffa8c156",
  "x86_64-linux-gnu": "bc9bd2522fe1850dd54c0fff189c8dd606df3f222ab2a905f2dd255123c3f495",
  "aarch64-linux-gnu": "35a351db883f5ce82945bd8280c727b08e27aa48594d4eb9e091d8c80e936d52",
  "x86_64-linux-musl": "ce79849f3be2e15d06364f89aeebb901b6be7b48947e2af8dae0616bbc87731f",
  "aarch64-linux-musl": "1519bcee11f9c93a7ed95026bd951d53e8c7cd093f3ac53651b143e5a1e2098f",
};

const UA_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

function isMusl(): boolean {
  try {
    const out = execFileSync("ldd", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return /musl/i.test(out);
  } catch {
    return false;
  }
}

function assetForPlatform(): string | null {
  if (process.platform === "darwin") {
    if (process.arch === "arm64") return "arm64-macos";
    if (process.arch === "x64") return "x86_64-macos";
    return null;
  }
  if (process.platform === "linux") {
    const musl = isMusl();
    if (process.arch === "arm64") return musl ? "aarch64-linux-musl" : "aarch64-linux-gnu";
    if (process.arch === "x64") return musl ? "x86_64-linux-musl" : "x86_64-linux-gnu";
  }
  return null;
}

function cachePath(asset: string): string {
  return join(tmpdir(), `cornflix-curl-impersonate-${IMPERSONATE_VERSION}-${asset}`, "curl-impersonate");
}

let binaryPromise: Promise<string | null> | null = null;
let lastFailure = 0;

/**
 * Nombre maximal de processus curl-impersonate simultanés.
 *
 * Sur Render (petite instance : peu de CPU et ~512 Mo de RAM), lancer tous les
 * providers et tous leurs lecteurs en parallèle démarrait des dizaines de
 * binaires statiques en même temps : les processus saturaient la mémoire et le
 * CPU, les requêtes prenaient 3 à 10 fois plus longtemps et les providers
 * expiraient avant de renvoyer leurs flux (d'où des VF manquantes). On borne
 * donc la concurrence ; les appels du proxy vidéo passent en priorité devant
 * les appels de scraping pour ne pas ralentir la lecture.
 */
const MAX_CONCURRENT_IMPERSONATIONS = Math.max(
  1,
  Number.parseInt(process.env.CURL_IMPERSONATE_CONCURRENCY ?? "", 10) || 3,
);
let activeImpersonations = 0;
type SlotWaiter = {
  resolve: (acquired: boolean) => void;
  signal?: AbortSignal | null;
  onAbort?: () => void;
};
const slotQueue: SlotWaiter[] = [];

function acquireImpersonationSlot(priority: boolean, signal?: AbortSignal | null): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (activeImpersonations < MAX_CONCURRENT_IMPERSONATIONS) {
    activeImpersonations += 1;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const waiter: SlotWaiter = { resolve, signal };
    if (signal) {
      waiter.onAbort = () => {
        const index = slotQueue.indexOf(waiter);
        if (index >= 0) slotQueue.splice(index, 1);
        resolve(false);
      };
      signal.addEventListener("abort", waiter.onAbort, { once: true });
    }
    if (priority) slotQueue.unshift(waiter);
    else slotQueue.push(waiter);
  });
}

function releaseImpersonationSlot(): void {
  activeImpersonations = Math.max(0, activeImpersonations - 1);
  while (slotQueue.length > 0) {
    const waiter = slotQueue.shift()!;
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener("abort", waiter.onAbort);
    }
    if (waiter.signal?.aborted) {
      waiter.resolve(false);
      continue;
    }
    activeImpersonations += 1;
    waiter.resolve(true);
    return;
  }
}

/** Précharge le binaire sans bloquer : le premier rendu serveur peut le lancer. */
export function warmImpersonation(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  void ensureImpersonateBinary().catch(() => undefined);
}

function httpsGet(url: string, redirects = 0): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error("trop de redirections"));
      return;
    }
    const request = https.get(url, { timeout: 45_000 }, (response) => {
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (status >= 300 && status < 400 && location) {
        response.resume();
        resolve(httpsGet(new URL(location, url).href, redirects + 1));
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(`HTTP ${status}`));
        return;
      }
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", reject);
  });
}

function extractBinary(tarball: Buffer, destination: string): Promise<void> {
  const directory = dirname(destination);
  const scratch = join(directory, ".extract");
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(scratch, { recursive: true });
  return new Promise((resolve, reject) => {
    const tar = spawn("tar", ["-xzf", "-", "-C", scratch, "curl-impersonate"], { stdio: ["pipe", "ignore", "pipe"] });
    const errors: Buffer[] = [];
    tar.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    tar.on("error", reject);
    tar.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`tar a échoué (${code}) : ${Buffer.concat(errors).toString("utf8").slice(0, 200)}`));
        return;
      }
      try {
        const extracted = join(scratch, "curl-impersonate");
        chmodSync(extracted, 0o755);
        renameSync(extracted, destination);
        rmSync(scratch, { recursive: true, force: true });
        resolve();
      } catch (error) {
        reject(error);
      }
    });
    tar.stdin.on("error", reject);
    tar.stdin.end(tarball);
  });
}

async function downloadBinary(asset: string, destination: string): Promise<boolean> {
  try {
    const tarball = await httpsGet(`${RELEASE_BASE}/curl-impersonate-${IMPERSONATE_VERSION}.${asset}.tar.gz`);
    const expected = ASSET_SHA256[asset];
    const actual = createHash("sha256").update(tarball).digest("hex");
    if (!expected || actual !== expected) return false;
    mkdirSync(dirname(destination), { recursive: true });
    await extractBinary(tarball, destination);
    return existsSync(destination);
  } catch (error) {
    if (process.env.PROVIDER_DEBUG === "1") {
      console.warn("[impersonate] binaire indisponible :", error instanceof Error ? error.message : error);
    }
    return false;
  }
}

/** Chemin du binaire, téléchargé à la première utilisation. `null` si indisponible. */
export async function ensureImpersonateBinary(): Promise<string | null> {
  const override = process.env.CURL_IMPERSONATE_BIN;
  if (override) return existsSync(override) ? override : null;
  const asset = assetForPlatform();
  if (!asset) return null;
  const destination = cachePath(asset);
  if (existsSync(destination)) return destination;
  if (Date.now() - lastFailure < 15_000) return null;
  if (!binaryPromise) {
    binaryPromise = downloadBinary(asset, destination)
      .then((ok) => {
        if (!ok) lastFailure = Date.now();
        return ok ? destination : null;
      })
      .finally(() => { binaryPromise = null; });
  }
  return binaryPromise;
}

type ParsedHeaders = { status: number; headers: Record<string, string>; setCookies: string[] };

function parseHeaderDump(dump: string): ParsedHeaders {
  let status = 0;
  let headers: Record<string, string> = {};
  let setCookies: string[] = [];
  for (const line of dump.split(/\r?\n/)) {
    const statusMatch = /^HTTP\/[\d.]+\s+(\d{3})/i.exec(line);
    if (statusMatch) {
      // Avec -L, le dernier bloc est la réponse finale.
      status = Number(statusMatch[1]);
      headers = {};
      setCookies = [];
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "set-cookie") setCookies.push(value);
    else if (key) headers[key] = value;
  }
  return { status, headers, setCookies };
}

function normalizeHeaders(input: HeadersInit | undefined): Record<string, string> {
  if (!input) return {};
  if (input instanceof Headers) {
    const out: Record<string, string> = {};
    input.forEach((value, key) => { out[key] = value; });
    return out;
  }
  if (Array.isArray(input)) return Object.fromEntries(input);
  return { ...(input as Record<string, string>) };
}

function coherentHeaders(caller: Record<string, string>): Record<string, string> {
  const extra: Record<string, string> = {};
  for (const [key, value] of Object.entries(caller)) {
    const lower = key.toLowerCase();
    if (["user-agent", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform", "accept-encoding", "host", "content-length", "connection"].includes(lower)) continue;
    extra[lower] = value;
  }
  return {
    "User-Agent": UA_MAC,
    "sec-ch-ua": `"Chromium";v="150", "Google Chrome";v="150", "Not.A/Brand";v="99"`,
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": "\"macOS\"",
    "Upgrade-Insecure-Requests": "1",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-User": "?1",
    "Sec-Fetch-Dest": "document",
    ...extra,
  };
}

export type ImpersonateResult = {
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  body: Buffer;
  text: string;
  /** URL après redirections éventuelles (`-L`). */
  finalUrl: string;
};

export type ImpersonateOptions = {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  timeoutMs?: number;
  signal?: AbortSignal | null;
  followRedirects?: boolean;
  /** Passe devant la file d'attente (proxy vidéo, lecture en cours). */
  priority?: boolean;
};

/**
 * Exécute une requête via curl-impersonate (empreinte Chrome 150).
 * `null` quand le binaire est indisponible ou que l'exécution échoue.
 */
export async function impersonateRequest(
  url: string,
  options: ImpersonateOptions = {},
): Promise<ImpersonateResult | null> {
  const binary = await ensureImpersonateBinary();
  if (!binary) return null;
  if (options.signal?.aborted) return null;
  const acquired = await acquireImpersonationSlot(Boolean(options.priority), options.signal);
  if (!acquired) return null;
  if (options.signal?.aborted) {
    releaseImpersonationSlot();
    return null;
  }

  const timeoutMs = Math.max(1_000, Math.min(options.timeoutMs ?? 10_000, 90_000));
  const headers = coherentHeaders(normalizeHeaders(options.headers));
  const directory = mkdtempSync(join(tmpdir(), "cornflix-imp-"));
  const headerFile = join(directory, "headers");
  const bodyFile = join(directory, "body");
  const requestFile = join(directory, "request");
  try {
    const method = (options.method ?? "GET").toUpperCase();
    const body = options.body;
    const args = [
      "-sS",
      "--compressed",
      "--impersonate", PROFILE,
      "-m", String(Math.max(1, Math.ceil(timeoutMs / 1000))),
      "-D", headerFile,
      "-o", bodyFile,
      "-w", "%{http_code}\\n%{url_effective}",
    ];
    if (options.followRedirects) args.push("-L", "--max-redirs", "5");
    if (method !== "GET" && method !== "HEAD") args.push("-X", method);
    if (body !== undefined && body !== null) {
      let payload: Buffer;
      if (typeof body === "string") payload = Buffer.from(body);
      else if (body instanceof URLSearchParams) payload = Buffer.from(body.toString());
      else if (body instanceof ArrayBuffer) payload = Buffer.from(body);
      else if (ArrayBuffer.isView(body)) payload = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
      else payload = Buffer.from(String(body));
      writeFileSync(requestFile, payload);
      args.push("--data-binary", `@${requestFile}`);
    }
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined || value === null) continue;
      args.push("-H", `${key}: ${value}`);
    }
    args.push(url);

    const outcome = await new Promise<{ stdout: string; stderr: string; code: number } | null>((resolve) => {
      const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      let settled = false;
      const finish = (value: { stdout: string; stderr: string; code: number } | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve(value);
      };
      const onAbort = () => {
        child.kill("SIGKILL");
        finish(null);
      };
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish(null);
      }, timeoutMs + 2_000);
      options.signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
      child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
      child.on("error", () => finish(null));
      child.on("close", (code) => finish({ stdout, stderr, code: code ?? -1 }));
    });
    if (!outcome) return null;
    // Même en cas de code de sortie non nul (timeout partiel), on garde ce qui
    // a été reçu si le statut HTTP est lisible.
    let headerDump = "";
    try { headerDump = readFileSync(headerFile, "utf8"); } catch { /* réponse vide */ }
    const parsed = parseHeaderDump(headerDump);
    const [codeLine = "", ...urlLines] = outcome.stdout.split(/\r?\n/);
    const status = parsed.status || Number(codeLine.trim()) || 0;
    if (!status) return null;
    const finalUrl = urlLines.join("\n").trim() || url;
    let bodyBuffer: Buffer;
    try { bodyBuffer = readFileSync(bodyFile); } catch { bodyBuffer = Buffer.alloc(0); }
    return {
      status,
      headers: parsed.headers,
      setCookies: parsed.setCookies,
      body: bodyBuffer,
      text: bodyBuffer.toString("utf8"),
      finalUrl,
    };
  } finally {
    releaseImpersonationSlot();
    rmSync(directory, { recursive: true, force: true });
  }
}
