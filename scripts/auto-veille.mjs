/**
 * Veille automatique hors du serveur web.
 *
 * À lancer dans un worker ou un cron Render séparé :
 *   SITE_URL=https://ton-site.onrender.com VEILLE_TOKEN=... npm run veille:auto
 *
 * Le serveur web ne lance plus cette boucle au démarrage.
 */
import { readFileSync } from "node:fs";

function loadEnvFiles() {
  for (const file of [".env.local", ".env"]) {
    try {
      for (const line of readFileSync(new URL(`../${file}`, import.meta.url), "utf8").split("\n")) {
        const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (!match) continue;
        const value = match[2].replace(/^["']|["']$/g, "");
        if (!process.env[match[1]]) process.env[match[1]] = value;
      }
    } catch {
      // fichier absent
    }
  }
}
loadEnvFiles();

const token = (process.env.VEILLE_TOKEN ?? "").trim();
if (!token) {
  console.error("[veille auto] VEILLE_TOKEN absent : configure-le dans l'environnement du worker.");
  process.exit(1);
}

const base = (process.env.SITE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/+$/, "");
const api = `${base}/api/administration/veille`;
const parsedMinutes = Number.parseInt(process.env.VEILLE_MINUTES ?? "", 10);
const intervalMinutes = Number.isFinite(parsedMinutes) && parsedMinutes > 0 ? parsedMinutes : 10;
const intervalMs = intervalMinutes * 60_000;
const FIRST_DELAY_MS = 20_000;
const CATALOGUE_NEXT_LOT_MS = 8_000;
const REQUEST_TIMEOUT_MS = 290_000;
const ONCE = process.argv.includes("--once");

let timer;
let stopped = false;
let lastFullPassAt = 0;
let cataloguePending = false;

function log(message) {
  console.log(`[veille auto] ${message}`);
}

function schedule(delayMs) {
  if (stopped || ONCE) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void tick(), delayMs);
}

async function tick() {
  let nextDelay = intervalMs;
  try {
    const fullPassDue = !cataloguePending || Date.now() - lastFullPassAt >= intervalMs;
    const target = fullPassDue ? "all" : "catalogue";
    if (fullPassDue) lastFullPassAt = Date.now();
    const startedAt = Date.now();
    const response = await fetch(api, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ target }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 409) {
      const retryAfterMs = Number(result.retryAfterMs);
      nextDelay = Math.max(5_000, Math.min(60_000, Number.isFinite(retryAfterMs) ? retryAfterMs : 15_000));
    } else if (!response.ok) {
      log(`échec ${response.status} : ${result.error ?? "synchronisation impossible"}`);
    } else {
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      if (fullPassDue) {
        log(
          `passe terminée en ${seconds} s · ${result.catalogueSync?.totalVisible ?? 0} fiches du catalogue · `
          + `${result.mangaWatch?.newChapters ?? 0} nouveau(x) chapitre(s) · ${result.calendar?.total ?? 0} sortie(s) au calendrier`,
        );
        if (result.errors?.length) log(`avertissements : ${result.errors.join(" · ")}`);
      } else if (result.catalogueSync) {
        log(
          `lot catalogue ${result.catalogueSync.pagesDone ?? 0}/${result.catalogueSync.pagesTotal ?? 0} · `
          + `${result.catalogueSync.pending ?? 0} fiches à enrichir · ${seconds} s`,
        );
      }
      const catalogue = result.catalogueSync;
      cataloguePending = Boolean(catalogue && !catalogue.complete && !catalogue.waiting);
      if (cataloguePending) nextDelay = CATALOGUE_NEXT_LOT_MS;
    }
  } catch (error) {
    log(`serveur injoignable (${base}) : ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (ONCE) process.exit(0);
    schedule(nextDelay);
  }
}

process.on("SIGTERM", () => {
  stopped = true;
  if (timer) clearTimeout(timer);
  process.exit(0);
});
process.on("SIGINT", () => {
  stopped = true;
  if (timer) clearTimeout(timer);
  process.exit(0);
});

log(`activée · serveur ${base} · première passe dans ${Math.round(FIRST_DELAY_MS / 1000)} s · ensuite toutes les ${intervalMinutes} min`);
schedule(ONCE ? 0 : FIRST_DELAY_MS);
