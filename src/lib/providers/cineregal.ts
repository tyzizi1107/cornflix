/**
 * CineRegal (`cineregal.onl`) — films et séries, VF et VOSTFR.
 *
 * Le site n'a ni catalogue ni recherche à lui : ses fiches sont des pages TMDB
 * (il ne connaît que des `tmdbId`). Sa valeur, c'est sa liste de lecteurs,
 * servie par un script tiers (`movies.codes/fr/server.js`) chargé au démarrage :
 *
 *   vidzy    → vidzy.org/serie/<tmdb>/<s>/<e>/vf     (résolu par resolvers.ts)
 *   pandora  → heiwastream.fr/embed/…               (SPA, non résolue)
 *   viper    → wwembed.wavewatch.cc/…               (domaine injoignable)
 *   frembed  → frembed.cyou/api/…                   (domaine injoignable)
 *   vostfr1  → cinesrc.st/embed/…                   (SPA, non résolue)
 *   hd       → fluxora.sbs/embed/zenix?tmdb=…       (voir ci-dessous)
 *
 * Seul **vidzy** donne un flux sans dépendre d'un embed opaque, d'où un provider
 * volontairement minimal : il n'émet que les lecteurs dont le gabarit d'URL est
 * public et le domaine vivant, et laisse `resolvers.ts` faire le reste.
 *
 * **Fluxora / Zenix** est écarté à dessein : son lecteur répond bien
 * (`/api/embed-player/sources?sid=…` liste des candidats), mais la lecture passe
 * par `/api/embed-player/unlock` avec un jeton **Cloudflare Turnstile** et un
 * CSRF de session. Ce n'est pas contournable côté serveur, et on ne cherche pas
 * à le contourner.
 *
 * Rien à chercher ici : `tmdbId` est l'identifiant de la fiche, il part
 * directement dans l'URL du lecteur. Aucun risque d'homonyme, aucune requête de
 * recherche, donc un provider très rapide.
 */

import {
  BASE_HEADERS,
  BROWSER_UA,
  fetchText,
  type ProviderContext,
  type ProviderLanguage,
  type ProviderStream,
} from "./types";

const SITE = "https://cineregal.onl";
const VIDZY = "https://vidzy.org";

/** Le lecteur vidzy tel que CineRegal le compose (voir `movies.codes/fr/server.js`). */
function vidzyUrl(tmdbId: number, mediaType: "tv" | "movie", season: number, episode: number, language: ProviderLanguage): string {
  if (mediaType === "movie") return `${VIDZY}/movie/${tmdbId}/${language}`;
  return `${VIDZY}/serie/${tmdbId}/${season}/${episode}/${language}`;
}

/**
 * Vérifie que la page vidzy porte bien un iframe de lecture.
 *
 * Inutile de résoudre l'embed ici : `resolvers.ts` sait déjà le faire
 * (`resolveVidzy`). En revanche un `404` ou une page sans iframe signifie que
 * vidzy n'a pas la fiche, et émettre l'URL quand même ferait perdre du temps au
 * résolveur puis afficherait une source morte dans le lecteur.
 */
async function hasEmbed(url: string, signal: AbortSignal): Promise<boolean> {
  const response = await fetchText(url, {
    headers: { ...BASE_HEADERS, Accept: "text/html", "User-Agent": BROWSER_UA },
    signal,
    timeoutMs: 8_000,
  });
  if (!response?.ok) return false;
  return /vidzy\.cc\/embed-|\.m3u8/.test(response.text);
}

export async function extractCineregalStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { tmdbId, mediaType, season, episode, signal } = context;
  if (!Number(tmdbId) || Number(tmdbId) <= 0) return [];

  const seasonNumber = Math.max(1, Number(season ?? 1));
  const episodeNumber = Math.max(1, Number(episode ?? 1));

  // Les deux langues sont tentées : CineRegal propose `vf` pour tout et
  // `vostfr1` seulement pour les séries, mais vidzy répond souvent les deux.
  const wanted: ProviderLanguage[] = ["vf", "vostfr"];
  const checked = await Promise.all(wanted.map(async (language) => {
    const url = vidzyUrl(Number(tmdbId), mediaType, seasonNumber, episodeNumber, language);
    return { language, url, ok: await hasEmbed(url, signal) };
  }));

  const streams: ProviderStream[] = [];
  for (const entry of checked) {
    if (!entry.ok) continue;
    streams.push({
      url: entry.url,
      provider: "cineregal",
      source: `CineRegal · vidzy`,
      language: entry.language,
      needsTrackProof: true,
      title: `${context.exactTitle ?? context.titles[0] ?? ""}${mediaType === "tv" ? ` S${seasonNumber}E${episodeNumber}` : ""} ${entry.language === "vf" ? "VF" : "VOSTFR"}`.trim(),
      // vidzy.org renvoie l'iframe vidzy.cc : c'est ce Referer que le résolveur
      // et le CDN attendent (même chemin que les autres providers vidzy).
      resolveHeaders: { Referer: `${SITE}/` },
      headers: { Referer: `${VIDZY}/` },
      providerSeason: seasonNumber,
      providerEpisode: episodeNumber,
      tmdbSeason: seasonNumber,
      tmdbEpisode: episodeNumber,
    });
  }
  return streams;
}

export const __cineregalInternals = { vidzyUrl, hasEmbed };
