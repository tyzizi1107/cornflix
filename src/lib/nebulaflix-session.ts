/**
 * Session Nebulaflix (`nebulaflix.org`) pour le provider serveur.
 *
 * Le site exige une vérification Cloudflare Turnstile côté serveur
 * (`POST /auth/turnstile_verify.php`) avant de délivrer la moindre URL de
 * flux via `/auth/stream.php` (sinon 403 `turnstile_required`). Un simple
 * appel HTTP ne peut pas produire ce jeton : on lance donc Chrome headless
 * quelques secondes, on rend un widget Turnstile avec la site key publique du
 * site, puis on exporte les cookies de session (`o2s-chl`, `nebula_sess`,
 * `nebula_vid`) et le jeton CSRF. La session obtenue reste valide ~2 h et est
 * réutilisée par toutes les requêtes du serveur.
 *
 * Aucun paquet externe : Chrome est piloté directement par le protocole CDP
 * (WebSocket natif de Node 22).
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type NebulaSession = {
  /** En-tête `Cookie` complet pour `nebulaflix.org`. */
  cookie: string;
  /** Jeton CSRF à envoyer dans `X-CSRF-Token`. */
  csrf: string;
  /** Identifiant visiteur `nebula_vid`. */
  vid: string;
  /** Horodatage (ms) de fin de validité estimée. */
  expiresAt: number;
};

const SITE = "https://nebulaflix.org";
const TURNSTILE_SITE_KEY = "0x4AAAAAAEyGzc9wrDOf__05";
const SESSION_TTL_MS = 7_000_000; // validité serveur 7200 s : marge de sécurité
// UA passé en argument de lancement (et non par Network.setUserAgentOverride :
// l'override CDP fait échouer le widget Turnstile en mode headless).
export const NEBULAFLIX_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const BROWSER_UA_CDP = NEBULAFLIX_UA;

let cachedSession: NebulaSession | null = null;
let inflight: Promise<NebulaSession | null> | null = null;

export function invalidateNebulaSession(): void {
  cachedSession = null;
}

export async function getNebulaSession(force = false): Promise<NebulaSession | null> {
  if (!force && cachedSession && cachedSession.expiresAt - 60_000 > Date.now()) return cachedSession;
  if (!force && inflight) return inflight;
  const task = acquireOnce()
    .then((session) => {
      cachedSession = session;
      return session as NebulaSession | null;
    })
    .catch((error) => {
      if (process.env.PROVIDER_DEBUG === "1") {
        console.warn("[nebulaflix] session impossible:", error instanceof Error ? error.message : String(error));
      }
      return null;
    })
    .finally(() => {
      if (inflight === task) inflight = null;
    });
  inflight = task;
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

  async evaluate(expression: string, timeoutMs = 15_000): Promise<unknown> {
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

async function acquireOnce(): Promise<NebulaSession> {
  const chrome = findChrome();
  if (!chrome) throw new Error("Chrome introuvable");
  const profileDir = await mkdtemp(path.join(os.tmpdir(), "cornflix-nf-"));
  const child = spawn(chrome, [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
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
    `--user-agent=${BROWSER_UA_CDP}`,
    "about:blank",
  ], { stdio: "ignore", detached: true });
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
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "Europe/Paris" });

    // La page d'accueil pose les cookies de session (`o2s-chl`, `nebula_sess`,
    // `nebula_vid`) sans déclencher la rafale d'appels `/auth/*` des pages de
    // lecture (qui peut faire répondre 429 au reste du site).
    await cdp.send("Page.navigate", { url: `${SITE}/` });
    for (let attempt = 0; attempt < 60; attempt++) {
      await sleep(250);
      const ready = await cdp.evaluate("document.readyState", 2_000).catch(() => "");
      if (ready === "complete") break;
    }
    await sleep(500);

    const tokenResult = await cdp.evaluate(`(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      if (!window.turnstile || typeof window.turnstile.render !== 'function') {
        await new Promise((resolve) => {
          const script = document.createElement('script');
          script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
          script.onload = () => resolve(true);
          script.onerror = () => resolve(false);
          document.head.appendChild(script);
          setTimeout(() => resolve(Boolean(window.turnstile)), 15000);
        });
      }
      for (let i = 0; i < 80; i++) {
        if (window.turnstile && typeof window.turnstile.render === 'function') break;
        await wait(250);
      }
      if (!window.turnstile || typeof window.turnstile.render !== 'function') return { error: 'turnstile api absent' };
      const slot = document.createElement('div');
      slot.id = 'nf-provider-turnstile';
      slot.style.cssText = 'position:fixed;top:10px;left:10px;width:320px;height:90px;z-index:2147483647;background:#111';
      document.body.appendChild(slot);
      window.__nfProviderTs = { token: null, error: null };
      try {
        window.turnstile.render(slot, {
          sitekey: ${JSON.stringify(TURNSTILE_SITE_KEY)},
          theme: 'dark',
          callback: (token) => { window.__nfProviderTs.token = token; },
          'error-callback': (error) => { window.__nfProviderTs.error = String(error); },
          'expired-callback': () => { window.__nfProviderTs.token = null; },
        });
      } catch (error) {
        return { error: String(error) };
      }
      for (let i = 0; i < 160; i++) {
        await wait(250);
        if (window.__nfProviderTs.token) return { token: window.__nfProviderTs.token };
        if (window.__nfProviderTs.error) return { error: window.__nfProviderTs.error };
      }
      return { error: 'timeout turnstile' };
    })()`, 55_000) as { token?: string; error?: string } | null;
    if (!tokenResult?.token) throw new Error(`jeton Turnstile absent (${tokenResult?.error ?? "inconnu"})`);

    const verify = await cdp.evaluate(`(async () => {
      const token = window.__nfProviderTs && window.__nfProviderTs.token;
      if (!token) return { status: 0, body: 'jeton perdu' };
      const response = await fetch('/auth/turnstile_verify.php', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      return { status: response.status, body: (await response.text()).slice(0, 300) };
    })()`, 20_000) as { status?: number; body?: string } | null;
    if (verify?.status !== 200) throw new Error(`vérification refusée (${verify?.status}: ${verify?.body ?? ""})`);

    const me = await cdp.evaluate(`(async () => {
      const response = await fetch('/auth/me.php', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      return response.ok ? await response.json() : null;
    })()`, 15_000) as { turnstile_verified?: boolean; csrf_token?: string } | null;
    if (!me?.turnstile_verified || !me.csrf_token) throw new Error("session Turnstile non vérifiée");

    const cookieResult = await cdp.send("Network.getAllCookies");
    const cookies = ((cookieResult.cookies as Array<{ name: string; value: string; domain: string }> | undefined) ?? [])
      .filter((cookie) => cookie.domain.includes("nebulaflix.org"));
    const cookie = cookies.map((item) => `${item.name}=${item.value}`).join("; ");
    const vid = cookies.find((item) => item.name === "nebula_vid")?.value ?? "";
    if (!cookie || !vid) throw new Error("cookies de session manquants");

    return {
      cookie,
      csrf: me.csrf_token,
      vid,
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
  } finally {
    cdp?.close();
    try { process.kill(-child.pid!, "SIGKILL"); } catch {
      try { child.kill("SIGKILL"); } catch { /* déjà arrêté */ }
    }
    await sleep(100);
    await rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
