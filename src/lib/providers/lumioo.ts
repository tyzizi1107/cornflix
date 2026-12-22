/**
 * Lumio (`lumioo.site`) et Lumixx (`lumixx.site`) — films, séries et animés.
 *
 * Les deux domaines servent **le même site** : Lumioo annonce lumixx.site comme
 * domaine de secours (`NEXT_DOMAIN` dans leur `js/config.js`), et seul le nom de
 * domaine change dans le code. On les traite donc avec un seul provider
 * paramétré par l'hôte, et non deux copies.
 *
 * Lumio n'a pas d'API de catalogue à nous : c'est un front TMDB qui assemble des
 * **lecteurs tiers** dans `js/modal.js`. Six sources y sont déclarées :
 *
 *   Source 1  fluxora.sbs/embed/zenix?tmdb=…        → Turnstile Cloudflare, non résolvable
 *   Source 2  2embed.cc/embed…                      → embeds opaques (aucun flux en clair)
 *   Source 3  anicloud.top/embed/{serie,movie}/…    → résolu ici via l'API AniCloud
 *   Source 4  wwembed.wavewatch.cc/api/v1/…         → domaine injoignable (DNS)
 *   Source 5  vidsrc.su/embed/…                     → SPA, aucun flux en clair
 *   Source 6  watch.nebule.site/#/watch/<id>        → bibliothèque HLS perso
 *
 * On n'émet que les sources qui donnent un flux **jouable** depuis un serveur :
 * Source 3 (via `anicloud.ts`) et Source 6 (HLS direct). Les autres restent
 * configurables dans `/admin/providers` — si l'une devient exploitable, on lui
 * ajoute un résolveur, pas un bouton qui ne lit rien.
 *
 * Tout est surchargeable depuis l'administration (`provider-config.ts`) :
 * domaine du site, gabarits d'URL de chaque source, activation.
 */

import { extractAnicloudStreams } from "./anicloud";
import { BASE_HEADERS, BROWSER_UA, fetchText, normalizeTitle, titleWords, type ProviderContext, type ProviderStream } from "./types";

/** Domaine de secours annoncé par Lumio lui-même. */
export const LUMIOO_HOST = "https://lumioo.site";
export const LUMIOO_BACKUP_HOST = "https://lumixx.site";
export const NEBULE_HOST = "https://watch.nebule.site";

export type LumioSourceId = "source1" | "source2" | "source3" | "source4" | "source5" | "source6";

/**
 * Gabarits d'URL des sources, tels que `js/modal.js` les construit.
 * `{tmdb}` `{season}` `{episode}` `{lang}` `{lang3}` `{title}` `{id}` sont
 * remplacés à l'exécution (`{lang}` = `vf`/`vo` comme chez Lumio, `{lang3}` =
 * `vf`/`vostfr` comme chez AniCloud).
 */
export const LUMIO_SOURCE_TEMPLATES: Record<LumioSourceId, { label: string; media: string; url: string }> = {
  source1: {
    label: "Source 1 · Fluxora",
    media: "Films, séries",
    url: "https://fluxora.sbs/embed/zenix?tmdb={tmdb}&type={type}&season={season}&episode={episode}&lang={lang}",
  },
  source2: {
    label: "Source 2 · 2embed",
    media: "Films, séries",
    url: "https://www.2embed.cc/embedtv/{tmdb}&s={season}&e={episode}",
  },
  source3: {
    label: "Source 3 · AniCloud",
    media: "Animés (VF / VOSTFR)",
    url: "https://anicloud.top/embed/{anicloudType}/{tmdb}/{season}/{episode}?lang={lang3}",
  },
  source4: {
    label: "Source 4 · WWEmbed 4K",
    media: "Films, séries",
    url: "https://wwembed.wavewatch.cc/api/v1/streaming/ww-{type}-{tmdb}-s{season}-e{episode}",
  },
  source5: {
    label: "Source 5 · Vidsrc",
    media: "Films, séries",
    url: "https://vidsrc.su/embed/{type}/{tmdb}/{season}/{episode}",
  },
  source6: {
    label: "Source 6 · Nébule (HLS)",
    media: "Films",
    url: `${NEBULE_HOST}/#/watch/{id}`,
  },
};

/** Surcharges lues depuis l'administration, par provider (`lumioo` / `lumixx`). */
export type LumioOverrides = {
  /** Domaine du site (change quand le domaine meurt). */
  site?: string;
  /** Gabarits d'URL par source. */
  templates?: Partial<Record<LumioSourceId, string>>;
  /** Hôte de la bibliothèque HLS de la source 6. */
  nebule?: string;
};

type NebuleEntry = { id: string; title?: string; name?: string; year?: number | string; streamUrl?: string; status?: string };

/** Bibliothèque HLS de la source 6, mise en cache une fois par exécution. */
let nebuleCache: { at: number; entries: NebuleEntry[] } | null = null;
const NEBULE_TTL_MS = 30 * 60_000;

async function nebuleLibrary(host: string, signal: AbortSignal): Promise<NebuleEntry[]> {
  if (nebuleCache && Date.now() - nebuleCache.at < NEBULE_TTL_MS) return nebuleCache.entries;
  for (const path of ["/api/library", "/api/catalogue", "/library.json"]) {
    const response = await fetchText(`${host}${path}`, {
      headers: { ...BASE_HEADERS, Accept: "application/json", "User-Agent": BROWSER_UA },
      signal,
      timeoutMs: 6_000,
    });
    if (!response?.ok) continue;
    try {
      const parsed = JSON.parse(response.text) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed as { items?: unknown; data?: unknown; titles?: unknown }).items
          ?? (parsed as { data?: unknown }).data
          ?? (parsed as { titles?: unknown }).titles;
      if (!Array.isArray(list)) continue;
      const entries = list
        .map((raw) => raw as Record<string, unknown>)
        .filter((raw) => raw && (raw.id ?? raw._id ?? raw.slug))
        .map((raw) => ({
          id: String(raw.id ?? raw._id ?? raw.slug),
          title: typeof raw.title === "string" ? raw.title : typeof raw.name === "string" ? raw.name : undefined,
          name: typeof raw.name === "string" ? raw.name : undefined,
          year: (raw.year ?? raw.release_date) as number | string | undefined,
          // Leur bibliothèque publie le master HLS en clair : inutile de passer
          // par leur route `#/watch/<id>`, qui n'est qu'une coquille JS.
          streamUrl: typeof raw.streamUrl === "string" ? raw.streamUrl : undefined,
          status: typeof raw.status === "string" ? raw.status : undefined,
        }));
      if (entries.length > 0) {
        nebuleCache = { at: Date.now(), entries };
        return entries;
      }
    } catch {
      // Bibliothèque pas en JSON : on essaie le chemin suivant.
    }
  }
  return [];
}

/** Meilleure correspondance de titre dans la bibliothèque de la source 6. */
function nebuleMatch(entries: NebuleEntry[], context: ProviderContext): NebuleEntry | null {
  const wanted = normalizeTitle(context.exactTitle ?? context.titles[0] ?? "");
  if (!wanted) return null;
  const wantedWords = titleWords(context.exactTitle ?? context.titles[0] ?? "");
  let best: { entry: NebuleEntry; score: number } | null = null;
  for (const entry of entries) {
    const candidate = normalizeTitle(entry.title ?? entry.name ?? "");
    if (!candidate) continue;
    let score = candidate === wanted ? 100 : 0;
    if (!score) {
      const hits = wantedWords.filter((word) => ` ${candidate} `.includes(` ${word} `)).length;
      score = wantedWords.length > 0 ? Math.round((hits / wantedWords.length) * 60) : 0;
    }
    const year = Number.parseInt(String(entry.year ?? ""), 10);
    if (score > 0 && year > 0 && context.year && String(year) === String(context.year).slice(0, 4)) score += 15;
    if (score > 0 && (!best || score > best.score)) best = { entry, score };
  }
  return best && best.score >= 80 ? best.entry : null;
}

/** Remplit un gabarit d'URL. */
export function buildSourceUrl(
  template: string,
  context: ProviderContext,
  language: "vf" | "vostfr",
  extra: { nebuleId?: string } = {},
): string {
  const season = Math.max(1, Number(context.season ?? 1));
  const episode = Math.max(1, Number(context.episode ?? 1));
  const type = context.mediaType === "tv" ? "tv" : "movie";
  return template
    .replace(/\{tmdb\}/g, String(context.tmdbId))
    .replace(/\{type\}/g, type)
    .replace(/\{anicloudType\}/g, context.mediaType === "tv" ? "serie" : "movie")
    .replace(/\{season\}/g, String(season))
    .replace(/\{episode\}/g, String(episode))
    .replace(/\{lang3\}/g, language)
    .replace(/\{lang\}/g, language === "vf" ? "vf" : "vo")
    .replace(/\{title\}/g, encodeURIComponent(context.exactTitle ?? context.titles[0] ?? ""))
    .replace(/\{id\}/g, encodeURIComponent(extra.nebuleId ?? ""));
}

/**
 * Sources d'un site Lumio, telles que l'administration les voit.
 * `enabled` par défaut : seules celles qu'on sait vraiment lire.
 */
export function lumioSourceDefaults(providerId: "lumioo" | "lumixx"): Array<{ id: LumioSourceId; label: string; media: string; url: string; enabled: boolean }> {
  const readable: LumioSourceId[] = ["source3", "source6"];
  return (Object.entries(LUMIO_SOURCE_TEMPLATES) as Array<[LumioSourceId, (typeof LUMIO_SOURCE_TEMPLATES)[LumioSourceId]]>).map(([id, entry]) => ({
    id,
    label: entry.label,
    media: entry.media,
    url: entry.url,
    enabled: readable.includes(id),
  }));
}

/**
 * Flux d'un site Lumio.
 *
 * `context` porte déjà le titre et le tmdbId : pas de recherche côté Lumio (il
 * n'en a pas), donc pas d'homonyme possible.
 */
export async function extractLumioStreams(
  providerId: "lumioo" | "lumixx",
  context: ProviderContext,
  overrides: LumioOverrides = {},
  enabledSources?: Set<string>,
): Promise<ProviderStream[]> {
  const { signal, mediaType } = context;
  if (!Number(context.tmdbId) || Number(context.tmdbId) <= 0) return [];

  const site = overrides.site ?? (providerId === "lumixx" ? LUMIOO_BACKUP_HOST : LUMIOO_HOST);
  const templates = { ...Object.fromEntries(Object.entries(LUMIO_SOURCE_TEMPLATES).map(([id, entry]) => [id, entry.url])), ...(overrides.templates ?? {}) } as Record<LumioSourceId, string>;
  const on = (id: LumioSourceId) => enabledSources ? enabledSources.has(id) : (id === "source3" || id === "source6");

  const streams: ProviderStream[] = [];

  // Source 3 — AniCloud : le lecteur public du site est la même chaîne que notre
  // provider AniCloud (`/embed/...` → `/api/v/...`), donc on réutilise son
  // extracteur au lieu de redeviner les jetons. Réservé aux animés côté Lumio.
  if (on("source3")) {
    try {
      const anicloud = await extractAnicloudStreams(context);
      for (const stream of anicloud) {
        streams.push({
          ...stream,
          provider: providerId,
          source: stream.source.replace(/^AniCloud/, "Lumio · AniCloud"),
        });
      }
    } catch {
      // AniCloud indisponible : les autres sources de Lumio restent tentées.
    }
  }

  // Source 6 — bibliothèque HLS de Nébule. Lumio ne route que des FILMS vers
  // elle (« Épisodes non gérés par cette source ») et compare des titres : on
  // fait pareil, et on ne rend l'URL que si le titre est vraiment dedans.
  if (on("source6") && mediaType === "movie") {
    const nebuleHost = overrides.nebule ?? NEBULE_HOST;
    const entries = await nebuleLibrary(nebuleHost, signal);
    const match = entries.length > 0 ? nebuleMatch(entries, context) : null;
    if (match) {
      const base = templates.source6.startsWith("http") ? templates.source6 : `${nebuleHost}/#/watch/{id}`;
      // `streamUrl` d'abord : c'est un master HLS lisible tel quel, avec pistes
      // audio fr + en. La page `#/watch/<id>` ne sert que de repli.
      const direct = match.streamUrl && match.status !== "pending" ? match.streamUrl : null;
      streams.push({
        url: direct ?? buildSourceUrl(base, context, "vf", { nebuleId: match.id }),
        provider: providerId,
        source: "Lumio · Nébule",
        language: "vf",
        format: direct ? "hls" : undefined,
        title: `${context.exactTitle ?? context.titles[0] ?? ""} VF`.trim(),
        headers: { Referer: `${nebuleHost}/` },
        // Source 6 ne sert que des films : pas de saison ni d'épisode à noter.
      });
    }
  }

  void site; // le domaine ne sert qu'à l'affichage admin et aux liens de secours
  return streams;
}

export const __lumioInternals = { nebuleLibrary, nebuleMatch, buildSourceUrl };
