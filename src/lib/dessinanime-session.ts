/**
 * Session DessinAnime (`dessinanime.cc`) pour le provider serveur.
 *
 * Le site combine deux protections :
 *  - Cloudflare devant les pages (`cf_clearance`, fourni par
 *    `DESSINANIME_COOKIE` et renouvelable en résolvant le challenge dans
 *    Chrome quand il expire) ;
 *  - un Turnstile sur `POST /api/player-pass` avant que
 *    `POST /api/players/<id>` n'accepte de rendre l'URL du lecteur
 *    (`player_pass`, valable environ deux heures).
 *
 * Un simple appel HTTP ne peut pas produire le jeton Turnstile : on lance
 * Chrome quelques secondes, on ouvre la page de lecture, on laisse le lecteur
 * résoudre son propre widget, puis on exporte les cookies de session. Chrome
 * est piloté directement par le protocole CDP (WebSocket natif de Node 22),
 * sans paquet externe.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type DessinAnimeSession = {
  /** En-tête `Cookie` pour les pages (`cf_clearance=…`). */
  cf: string;
  /** En-tête `Cookie` pour `/api/players` (`player_pass=…`). */
  pass: string;
  /** Cookie complet (`cf_clearance=…; player_pass=…`). */
  cookie: string;
  /** Fin de validité estimée (ms). */
  expiresAt: number;
};

const SITE = "https://dessinanime.cc";
export const DESSINANIME_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

let cachedSession: DessinAnimeSession | null = null;
let cachedClearance: { cf: string; expiresAt: number } | null = null;
let knownClearance = "";
let inflight: Promise<DessinAnimeSession | null> | null = null;
let clearanceInflight: Promise<string | null> | null = null;

function cookieValue(name: string): string {
  const raw = (process.env.DESSINANIME_COOKIE ?? "").replace(/^cookie:\s*/i, "");
  const found = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(raw)?.[1]?.trim() ?? "";
  return found;
}

/** Cookies fournis par l'environnement (`.env.local`). */
export function envDessinAnimeCookies(): { cf: string; pass: string } {
  const cfValue = cookieValue("cf_clearance");
  const envPass = (process.env.DESSINANIME_PLAYER_PASS ?? "").trim().replace(/^player_pass=/, "");
  const passValue = envPass || cookieValue("player_pass");
  return {
    cf: cfValue ? `cf_clearance=${cfValue}` : "",
    pass: passValue ? `player_pass=${passValue}` : "",
  };
}

/** Cookies utilisables sans lancer Chrome : session en cache, sinon env. */
export function peekDessinAnimeCookies(): { cf: string; pass: string } {
  if (cachedSession && cachedSession.expiresAt > Date.now()) {
    return { cf: cachedSession.cf, pass: cachedSession.pass };
  }
  if (cachedClearance && cachedClearance.expiresAt > Date.now()) {
    return { cf: cachedClearance.cf, pass: "" };
  }
  return envDessinAnimeCookies();
}

export function invalidateDessinAnimeSession(): void {
  cachedSession = null;
}

export async function getDessinAnimeSession(
  pageUrl = `${SITE}/`,
  options: { force?: boolean; freshClearance?: boolean } = {},
): Promise<DessinAnimeSession | null> {
  if (!options.force && cachedSession && cachedSession.expiresAt - 60_000 > Date.now()) return cachedSession;
  if (inflight) return inflight;
  const acquireWithRetry = async (): Promise<DessinAnimeSession> => {
    const deadline = Date.now() + 64_000;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining < 8_000) break;
      const budget = Math.min(remaining, attempt === 0 ? 34_000 : remaining);
      try {
        return await acquireOnce(pageUrl, options.freshClearance === true, budget);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("session DessinAnime indisponible");
  };
  const task = acquireWithRetry()
    .then((session) => {
      cachedSession = session;
      knownClearance = session.cf;
      return session;
    })
    .catch((error) => {
      if (process.env.PROVIDER_DEBUG === "1") {
        console.warn("[dessinanime] session impossible:", error instanceof Error ? error.message : String(error));
      }
      return null;
    })
    .finally(() => {
      if (inflight === task) inflight = null;
    });
  inflight = task;
  return task;
}

/**
 * Renouvelle uniquement `cf_clearance` (pages publiques, sitemap, listes).
 * Le Turnstile de `player_pass` n'est pas nécessaire pour ces requêtes : on
 * s'arrête dès que Cloudflare a posé le cookie de clearance.
 */
export async function refreshDessinAnimeClearance(pageUrl = `${SITE}/`): Promise<string | null> {
  if (clearanceInflight) return clearanceInflight;
  const acquire = async (): Promise<DessinAnimeSession> => {
    const deadline = Date.now() + 40_000;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining < 8_000) break;
      try {
        return await acquireOnce(pageUrl, true, Math.min(remaining, 24_000), false);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("clearance DessinAnime indisponible");
  };
  const task = acquire()
    .then((session) => {
      cachedClearance = { cf: session.cf, expiresAt: Date.now() + 25 * 60_000 };
      knownClearance = session.cf;
      // La session complète contient l'ancien cf_clearance : elle n'est plus valable.
      cachedSession = null;
      return session.cf;
    })
    .catch((error) => {
      if (process.env.PROVIDER_DEBUG === "1") {
        console.warn("[dessinanime] clearance impossible:", error instanceof Error ? error.message : String(error));
      }
      return null;
    })
    .finally(() => {
      if (clearanceInflight === task) clearanceInflight = null;
    });
  clearanceInflight = task;
  return task;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function findChrome(): string | null {
  const explicit = process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
  const candidates = [
    explicit,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/opt/google/chrome/chrome",
    "/snap/bin/chromium",
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

type CdpMessage = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message?: string };
};

class CdpConnection {
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();

  constructor(private readonly ws: WebSocket) {
    ws.onmessage = (event: MessageEvent) => {
      try {
        const message = JSON.parse(String(event.data)) as CdpMessage;
        if (typeof message.id !== "number") return;
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error.message ?? JSON.stringify(message.error)));
        else entry.resolve(message.result ?? {});
      } catch {
        // message CDP illisible : ignoré
      }
    };
    ws.onclose = () => {
      for (const entry of this.pending.values()) entry.reject(new Error("CDP fermé"));
      this.pending.clear();
    };
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression: string, timeoutMs = 10_000): Promise<unknown> {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, timeoutMs);
    const details = result.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
    if (details) throw new Error(details.exception?.description ?? details.text ?? "exception JS");
    const value = result.result as { value?: unknown } | undefined;
    return value?.value;
  }

  close(): void {
    try { this.ws.close(); } catch { /* déjà fermé */ }
  }
}

async function waitForPort(profileDir: string, deadline: number): Promise<number> {
  const portFile = path.join(profileDir, "DevToolsActivePort");
  while (Date.now() < deadline) {
    try {
      const content = await readFile(portFile, "utf8");
      const port = Number.parseInt(content.split(/\r?\n/)[0] ?? "", 10);
      if (Number.isFinite(port) && port > 0) return port;
    } catch {
      // fichier pas encore écrit
    }
    await sleep(150);
  }
  throw new Error("Chrome n'a pas ouvert son port CDP");
}

async function clickAt(cdp: CdpConnection, x: number, y: number): Promise<void> {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, 3_000).catch(() => undefined);
  await sleep(80);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 }, 3_000).catch(() => undefined);
  await sleep(60);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 }, 3_000).catch(() => undefined);
}

type BrowserCookie = { name?: string; value?: string; domain?: string; expires?: number };

async function acquireOnce(pageUrl: string, freshClearance: boolean, budgetMs = 34_000, requirePass = true): Promise<DessinAnimeSession> {
  const chrome = findChrome();
  if (!chrome) throw new Error("Chrome introuvable");
  const profileDir = await mkdtemp(path.join(os.tmpdir(), "cornflix-da-"));
  // Toujours headless : aucune fenêtre Chrome ne doit s'ouvrir sur le poste
  // de l'utilisateur. Le challenge Cloudflare exige toutefois un WebGL et un
  // écran crédibles ; sans WebGL logiciel il reste bloqué sur « Un instant… ».
  const args = [
    "--headless=new",
    "--no-sandbox",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--enable-webgl",
    "--disable-dev-shm-usage",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-features=CalculateNativeWinOcclusion",
    "--disable-extensions",
    "--disable-blink-features=AutomationControlled",
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    "--hide-scrollbars",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--window-size=1280,900",
    "--lang=fr-FR",
    `--user-agent=${DESSINANIME_UA}`,
    "about:blank",
  ];
  const child = spawn(chrome, args, { stdio: "ignore", detached: true });
  child.unref();

  let cdp: CdpConnection | null = null;
  try {
    const deadline = Date.now() + 20_000;
    const port = await waitForPort(profileDir, deadline);
    let pageTarget: { webSocketDebuggerUrl?: string } | null = null;
    while (Date.now() < deadline && !pageTarget) {
      try {
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
        pageTarget = targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl) ?? null;
      } catch {
        // le serveur CDP n'écoute pas encore
      }
      if (!pageTarget) await sleep(200);
    }
    if (!pageTarget?.webSocketDebuggerUrl) throw new Error("cible CDP introuvable");

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("connexion CDP timeout")), 10_000);
      ws.onopen = () => { clearTimeout(timer); resolve(); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error("connexion CDP impossible")); };
    });
    cdp = new CdpConnection(ws);
    await cdp.send("Page.enable");
    await cdp.send("Page.bringToFront").catch(() => undefined);
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1920, screenHeight: 1200,
    }).catch(() => undefined);
    await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "Europe/Paris" });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: "Object.defineProperty(navigator, 'webdriver', { get: () => undefined });",
    }).catch(() => undefined);

    if (!freshClearance) {
      const injection = knownClearance || envDessinAnimeCookies().cf;
      const value = /^cf_clearance=(.+)$/.exec(injection)?.[1];
      if (value) {
        await cdp.send("Network.setCookie", {
          name: "cf_clearance",
          value,
          domain: ".dessinanime.cc",
          path: "/",
          secure: true,
          httpOnly: true,
        }).catch(() => undefined);
      }
    }

    const debug = process.env.PROVIDER_DEBUG === "1";
    if (debug) console.warn(`[dessinanime] Chrome headless → ${pageUrl}`);
    await cdp.send("Page.navigate", { url: pageUrl });
    const end = Date.now() + budgetMs;
    let lastClick = 0;
    let lastTurnstileClick = 0;
    let clickIndex = 0;
    let loadedAt = 0;
    let tick = 0;
    const clickSpots: Array<[number, number]> = [[214, 338], [200, 336], [250, 338]];

    while (Date.now() < end) {
      await sleep(550);
      tick += 1;
      let info: { title?: string; links?: number; ready?: string } = {};
      try {
        const raw = await cdp.evaluate(
          "JSON.stringify({title:document.title,links:document.querySelectorAll('a').length,ready:document.readyState})",
          3_000,
        );
        info = JSON.parse(String(raw ?? "{}")) as typeof info;
      } catch {
        // page en cours de navigation
      }
      const title = info.title ?? "";
      const challenge = /just a moment|un instant|v[ée]rification de s[ée]curit[ée]|attention required/i.test(title);
      if (challenge && Date.now() - lastClick > 2_800) {
        const [x, y] = clickSpots[Math.min(clickIndex, clickSpots.length - 1)]!;
        clickIndex += 1;
        lastClick = Date.now();
        await clickAt(cdp, x, y);
      }
      if (!challenge && (info.links ?? 0) > 5 && !loadedAt) loadedAt = Date.now();
      if (!challenge && loadedAt && Date.now() - lastTurnstileClick > 4_000) {
        const rawPoint = await cdp.evaluate(
          "(() => { const f = [...document.querySelectorAll('iframe')].find((el) => /challenges\\.cloudflare\\.com/i.test(el.src || '')); if (!f) return null; const r = f.getBoundingClientRect(); if (r.width < 20 || r.height < 10) return null; return JSON.stringify({ x: Math.round(r.left + Math.min(30, r.width / 2)), y: Math.round(r.top + r.height / 2) }); })()",
          2_500,
        ).catch(() => null);
        if (rawPoint) {
          try {
            const point = JSON.parse(String(rawPoint)) as { x?: number; y?: number };
            if (typeof point.x === "number" && typeof point.y === "number") {
              lastTurnstileClick = Date.now();
              await clickAt(cdp, point.x, point.y);
            }
          } catch {
            // point illisible
          }
        }
      }

      const cookieResult = await cdp.send("Network.getAllCookies", {}, 5_000).catch(() => ({})) as { cookies?: BrowserCookie[] };
      const cookies = (cookieResult.cookies ?? [])
        .filter((cookie) => (cookie.domain ?? "").includes("dessinanime.cc"));
      const cf = cookies.find((cookie) => cookie.name === "cf_clearance");
      const pass = cookies.find((cookie) => cookie.name === "player_pass");
      if (debug && (tick % 5 === 0 || pass?.value)) {
        console.warn(`[dessinanime] t+${tick * 0.55 | 0}s title=${JSON.stringify(title.slice(0, 60))} links=${info.links ?? 0} cookies=${cookies.map((cookie) => cookie.name).join(",")}`);
      }
      if (cf?.value && (pass?.value || !requirePass)) {
        const cfCookie = `cf_clearance=${cf.value}`;
        if (!requirePass) {
          const cfExpires = Number(cf.expires) * 1000;
          const fallback = Date.now() + 45 * 60_000;
          const expiresAt = Number.isFinite(cfExpires) && cfExpires > Date.now()
            ? Math.min(cfExpires - 120_000, fallback)
            : fallback;
          const passCookie = pass?.value ? `player_pass=${pass.value}` : "";
          return {
            cf: cfCookie,
            pass: passCookie,
            cookie: [cfCookie, passCookie].filter(Boolean).join("; "),
            expiresAt,
          };
        }
        const passCookie = `player_pass=${pass.value}`;
        const passExpires = Number(pass.expires) * 1000;
        const fallback = Date.now() + 45 * 60_000;
        const expiresAt = Number.isFinite(passExpires) && passExpires > Date.now()
          ? Math.min(passExpires - 120_000, fallback)
          : fallback;
        return {
          cf: cfCookie,
          pass: passCookie,
          cookie: `${cfCookie}; ${passCookie}`,
          expiresAt,
        };
      }
      if (loadedAt && Date.now() - loadedAt > 25_000) break;
    }
    if (debug) console.warn("[dessinanime] délai dépassé, player_pass absent");
    throw new Error("player_pass introuvable (Turnstile non validé)");
  } finally {
    cdp?.close();
    try { process.kill(-child.pid!, "SIGKILL"); } catch {
      try { child.kill("SIGKILL"); } catch { /* déjà arrêté */ }
    }
    await sleep(100);
    await rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
