import { serverEnv } from "./server-env";

/**
 * Veille automatique côté serveur : catalogue (Miaw, Anime-Sama, DessinAnime),
 * mangas et calendrier. Elle appelle l'API de synchronisation interne avec le
 * jeton VEILLE_TOKEN, comme le ferait un cron. Un seul passage à la fois.
 *
 * - Au démarrage : première passe après un court délai.
 * - Ensuite : une passe toutes les VEILLE_MINUTES minutes (10 par défaut).
 * - Si un import complet du catalogue est en cours, les lots s'enchaînent sans
 *   attendre l'intervalle, puis la cadence normale reprend.
 */
type AutoVeilleHost = typeof globalThis & {
  __cornflixAutoVeilleStarted?: boolean;
  __cornflixAutoVeilleRunning?: boolean;
  __cornflixAutoVeilleTimer?: ReturnType<typeof setTimeout>;
};

const DEFAULT_MINUTES = 10;
const FIRST_DELAY_MS = 20_000;
const CATALOGUE_NEXT_LOT_MS = 8_000;
const REQUEST_TIMEOUT_MS = 290_000;

function log(message: string) {
  console.log(`[veille auto] ${message}`);
}

export function startAutoVeille(): void {
  const host = globalThis as AutoVeilleHost;
  if (host.__cornflixAutoVeilleStarted) return;
  if (process.env.CORNFLIX_AUTO_VEILLE === "0") {
    log("désactivée (CORNFLIX_AUTO_VEILLE=0).");
    return;
  }
  const token = serverEnv("VEILLE_TOKEN")?.trim();
  if (!token) {
    log("désactivée : VEILLE_TOKEN absent.");
    return;
  }
  const parsed = Number.parseInt(process.env.VEILLE_MINUTES ?? "", 10);
  const intervalMinutes = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MINUTES;
  const intervalMs = intervalMinutes * 60_000;
  const base = (process.env.SITE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/+$/, "");
  const api = `${base}/api/administration/veille`;

  host.__cornflixAutoVeilleStarted = true;
  let lastFullPassAt = 0;
  let cataloguePending = false;

  function schedule(delayMs: number) {
    if (host.__cornflixAutoVeilleTimer) clearTimeout(host.__cornflixAutoVeilleTimer);
    const timer = setTimeout(() => void tick(), delayMs);
    timer.unref?.();
    host.__cornflixAutoVeilleTimer = timer;
  }

  async function tick(): Promise<void> {
    if (host.__cornflixAutoVeilleRunning) {
      schedule(intervalMs);
      return;
    }
    host.__cornflixAutoVeilleRunning = true;
    let nextDelay = intervalMs;
    try {
      // Pendant un import complet du catalogue, n'enchaîner que des lots
      // catalogue ; la passe complète (mangas + calendrier) garde sa cadence.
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
      host.__cornflixAutoVeilleRunning = false;
      schedule(nextDelay);
    }
  }

  log(`activée · première passe dans ${Math.round(FIRST_DELAY_MS / 1000)} s · ensuite toutes les ${intervalMinutes} min`);
  schedule(FIRST_DELAY_MS);
}
