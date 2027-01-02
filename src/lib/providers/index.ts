import { audioCode, audioIndex, classifyVersions } from "../audio-language";
import { isIncompleteDuration } from "../stream-duration";
/**
 * Adaptateur des providers : interroge toutes les sources compatibles en
 * parallèle (une par média : animes, films, séries), chacune avec son propre
 * budget (AbortController), ignore silencieusement les erreurs (404, challenge
 * Cloudflare, flux vides) et dédoublonne les résultats.
 *
 * Ajouter une source = déposer un fichier dans `src/lib/providers/` puis une
 * entrée dans `PROVIDERS` ci-dessous : `mediaTypes` et `languages` suffisent à
 * la brancher sur le bon catalogue.
 */

import { watchTitles } from "../watch-data";
import { playbackPosition } from "../playback-position";
import { catalogId, resolveCatalogId, type MediaType } from "@/lib/animes";
import { availabilityKey, getAvailabilityEntry, setAvailability } from "@/lib/availability";
import { extractAnimeSamaStreams } from "./anime-sama";
import { extractAnimeSamaTvStreams } from "./anime-sama-tv";
import { extractAnicloudStreams } from "./anicloud";
import { extractMoviezStreams } from "./moviez";
import { extractNebulaflixStreams } from "./nebulaflix";
import { extractNebustreamStreams } from "./nebustream";
import { getProviderConfig, getProviderConfigs, type ProviderConfig } from "./config";
import { extractLumioStreams, lumioSourceDefaults, LUMIOO_HOST, NEBULE_HOST } from "./lumioo";
import { extractCineregalStreams } from "./cineregal";
import { extractCinestreamStreams } from "./cinestream";
import { extractCoflixStreams } from "./coflix";
import { extractDessinAnimeStreams } from "./dessinanime";
import { extractFranimeStreams } from "./franime";
import { extractMiawStreams } from "./miaw";
import { bestDeclaredQuality, bestQualityPixels, orderStreams } from "./stream-order";
import { extractPurstreamStreams } from "./purstream";
import { extractWebflixStreams } from "./webflix";
import { resolveProviderStream, inspectHlsDuration, type ResolvedStream } from "./resolvers";
import { recordProviderAttempt } from "./stats";
import { slugifyTitle, type ProviderContext, type ProviderLanguage, type ProviderStream } from "./types";

export const PROVIDER_TIMEOUT_MS = 30_000;
/** Budget global : au-delà, on renvoie ce qui est déjà résolu. */
export const TOTAL_BUDGET_MS = 75_000;
const startedAt = Date.now();

/**
 * Ordre de passage des providers.
 *
 * Sur Render (CPU/mémoire limités et empreinte navigateur lancée en processus),
 * interroger les onze providers en même temps saturait l'instance : Miaw et
 * Purstream — qui fournissent l'essentiel des VF — dépassaient leur budget et
 * disparaissaient de la réponse. On lance donc d'abord Miaw et Purstream seuls
 * (le lecteur reçoit leurs flux immédiatement en mode progressif), puis les
 * autres providers par petits groupes de trois.
 */
const FIRST_WAVE_PROVIDERS = new Set(["miaw", "purstream", "nebustream", "moviez"]);
/**
 * Providers lents (lancement de Chrome headless pour Turnstile) : démarrés dès
 * le début, mais sans bloquer les vagues suivantes. Sinon un démarrage à froid
 * de Nebulaflix (~20 s) retardait Anime-Sama TV et Franime au-delà du budget
 * global, qui ne recevait plus leurs flux.
 */
const EAGER_PROVIDERS = new Set(["nebulaflix", "dessinanime"]);
const PROVIDER_PRIORITY = [
  "miaw",
  "purstream",
  "nebustream",
  "moviez",
  "nebulaflix",
  "dessinanime",
  "anime-sama-tv",
  "franime",
  "anime-sama",
  "cinestream",
  "coflix",
  "anicloud",
  "webflix",
  "cineregal",
];
const PROVIDER_WAVE_SIZE = 3;

export type ProviderDefinition = {
  id: string;
  label: string;
  /** Types de médias couverts. */
  mediaTypes: MediaType[];
  /** Langues réellement servies par la source. */
  languages: ProviderLanguage[];
  /** Catégorie affichée dans le sélecteur de sources. */
  category: "anime" | "film" | "serie" | "general";
  /** Budget propre au provider (défaut : PROVIDER_TIMEOUT_MS). */
  timeoutMs?: number;
  /**
   * Domaines du site, dans l'ordre : le premier sert par défaut, les suivants
   * sont des secours connus. Surchargeables depuis `/admin/providers`.
   */
  altHosts?: string[];
  /** Lecteurs du site, listés dans l'administration (URL surchargeable). */
  sources?: Array<{ id: string; label: string; media: string; url: string; enabled: boolean }>;
  extract: (context: ProviderContext) => Promise<ProviderStream[]>;
};

/**
 * Sources DÉSACTIVÉES : elles ne sont plus interrogées.
 *
 * - **Vidzy** : son plan gratuit coupe chaque épisode au 9ᵉ segment (~90 s)
 *   et le CDN répond 403 ensuite.
 * - **Cinestream** : ses serveurs ne servent pas de VF malgré ce qu'annonce
 *   le site (One Piece sort en japonais). Une source annoncée VF qui joue
 *   autre chose est pire qu'une source absente.
 * - **Anime-Sama, Purstream, Coflix, Franime** : retirées quand Miaw est
 *   devenue la seule source du site (son catalogue décide des fiches).
 *
 * C'est un choix de CODE : ces sources restent visibles dans
 * `/admin/providers`, mais éteintes, et l'administration ne peut pas les
 * rallumer (la décision vient d'un comportement constaté, pas d'un réglage).
 * Pour en rallumer une, retirer son identifiant d'ici.
 */
export const DISABLED_PROVIDERS = new Set<string>([
  // Aucune source n'est coupée dans le code : toutes sont réglables depuis
  // `/admin/providers` (activer / couper, domaine, lecteurs).
  //
  // Historique — pourquoi certaines ont été coupées un temps :
  // - **Vidzy** : son plan gratuit coupe chaque épisode au 9ᵉ segment (~90 s).
  // - **Cinestream** : ses serveurs ne servaient pas de VF. Retesté le 27/11 :
  //   les flux sont désormais résolus, mais le jeton `/api/s/…` répond
  //   « Invalid stream token » quand on le relit hors session — donc jouable
  //   uniquement tant que le site renouvelle le jeton. Laissée active, avec ce
  //   défaut connu.
  // - **Anime-Sama** : 6 flux Naruto S1E1 résolus (VF + VOSTFR, 1080p).
  // - **Purstream** : 1 flux HLS direct (`free.finepulfe.xyz`).
  // - **Coflix** : embeds dood.to / livavid.sbs, aucun résolveur → 0 flux
  //   jouable. Laissée active mais elle ne rapporte rien tant qu'aucun
  //   résolveur n'est écrit pour ces deux hébergeurs.
  // - **Franime** : plus de fichier de provider, elle n'existe plus.
  //
  // Remettre un identifiant ici la coupe de nouveau, et l'administration ne
  // pourra plus la rallumer.
]);

/**
 * Lumio avec sa configuration d'administration : domaine du site,
 * gabarits d'URL des lecteurs, et sources activées.
 *
 * Lecture à chaque appel (cache de 30 s dans `config.ts`) : un domaine mort se
 * corrige depuis `/admin/providers` sans redéployer.
 */
async function withLumioConfig(context: ProviderContext): Promise<ProviderStream[]> {
  const config = await getProviderConfig("lumioo");
  const defaults = lumioSourceDefaults();
  // `enabledSources` fait foi dès qu'il existe (même vide : « tout éteint »).
  const enabled = new Set(
    config?.enabledSources
      ?? defaults.filter((source) => source.enabled).map((source) => source.id),
  );
  return extractLumioStreams(
    context,
    { site: config?.site, templates: config?.templates, nebule: config?.nebule },
    enabled,
  );
}

const RAW_PROVIDERS: ProviderDefinition[] = ([
  {
    // Secours. Le CDN de Vidzy ne sert que ~90 s par épisode aux comptes
    // gratuits (`play_limit_box`, plan « P1 ») : passé le 9ᵉ segment, chaque
    // requête répond 403 et la lecture ne peut pas continuer. Anime-Sama
    // publie le même épisode chez ses propres hébergeurs, sans cette coupure
    // (vérifié : lecture continue à 10 min).
    id: "anime-sama",
    label: "Anime-Sama",
    altHosts: ["https://anime-sama.fr", "https://animes-sama.fr", "https://anime-sama.to"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr"],
    category: "anime",
    timeoutMs: 28_000,
    extract: extractAnimeSamaStreams,
  },
  {
    // Nouveau site Anime-Sama (`anime-sama.tv`, 2026) : recherche fetch.php,
    // pages saison `epsN = ["lien:<id>"]`, résolution des liens par
    // `/api/lien.php?j=<jeton>&l=<id>` puis embeds ansembed/vidmoly/voe…
    id: "anime-sama-tv",
    label: "Anime-Sama TV",
    altHosts: ["https://anime-sama.tv"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr"],
    category: "anime",
    timeoutMs: 28_000,
    extract: extractAnimeSamaTvStreams,
  },
  {
    // Films et séries via l'API autonome `api.moviez.ac` (identifiant TMDB
    // direct, jeton `t` échangé contre un master HLS uqload).
    id: "moviez",
    label: "MovieZ",
    altHosts: ["https://api.moviez.ac"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr"],
    category: "general",
    timeoutMs: 28_000,
    extract: extractMoviezStreams,
  },
  {
    // Films et séries par identifiant TMDB via les trois backends publics de
    // Nebustream (MovieZ, Nebu HLS, Purstream).
    id: "nebustream",
    label: "Nebustream",
    altHosts: ["https://nebustream.xyz"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr"],
    category: "general",
    timeoutMs: 28_000,
    extract: extractNebustreamStreams,
  },
  {
    // Catalogue `catalog.php` + pages watch publiques, flux MP4 R2 résolus
    // via une session Turnstile obtenue par Chrome headless (CDP).
    id: "nebulaflix",
    label: "Nebulaflix",
    altHosts: ["https://nebulaflix.org"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr"],
    category: "general",
    // Démarrage à froid de Chrome headless + résolution Turnstile (~20-40 s) :
    // budget large pour ne pas perdre le flux au premier appel.
    timeoutMs: 70_000,
    extract: extractNebulaflixStreams,
  },
  {
    // Dessins animés (films et séries) : pages de lecture publiques, lecteur
    // Abyss (MP4 à tête AES-CTR, déchiffrée par `/api/proxy?abyss=1`).
    // L'API lecteur exige un Turnstile : session obtenue par Chrome headless.
    id: "dessinanime",
    label: "DessinAnime",
    altHosts: ["https://dessinanime.cc"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr", "vo"],
    category: "anime",
    timeoutMs: 73_000,
    extract: extractDessinAnimeStreams,
  },
  {
    // Films, séries et animés : playlists HLS et fichiers MP4 contrôlés par Miaw.
    id: "miaw",
    label: "Miaw",
    altHosts: ["https://miaw.tv"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr", "vo"],
    category: "general",
    timeoutMs: 28_000,
    extract: extractMiawStreams,
  },
  {
    // Animes VF et VOSTFR. API JSON publique du site (son front est une SPA) :
    // fiche par slug, épisodes par section (sagas), lecteurs par épisode.
    // Seule source qui numérote en ABSOLU par saga, d'où le calcul d'offset
    // dans `anicloud.ts`.
    id: "anicloud",
    label: "AniCloud",
    altHosts: ["https://anicloud.top"],
    mediaTypes: ["tv"],
    languages: ["vf", "vostfr"],
    category: "anime",
    // Recherche + fiche + épisodes + lecteurs : ~4 requêtes sérialisées.
    timeoutMs: 22_000,
    extract: extractAnicloudStreams,
  },
  {
    // Films et séries VF / VOSTFR. API JSON publique : fiche série avec tous
    // ses épisodes et leurs lecteurs d'un coup, ou fiche film avec ses
    // `player1…6`. Voir `webflix.ts`.
    id: "webflix",
    label: "Webflix",
    altHosts: ["https://webflix.quest", "https://webflix.life"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr", "vo"],
    category: "general",
    timeoutMs: 20_000,
    extract: extractWebflixStreams,
  },
  {
    // Films et séries VF / VOSTFR, sans catalogue propre : CineRegal ne connaît
    // que des `tmdbId` et sert ses lecteurs par un script tiers. Seul son
    // lecteur vidzy est repris (les autres sont injoignables ou derrière un
    // Turnstile). Voir `cineregal.ts`.
    id: "cineregal",
    label: "CineRegal",
    altHosts: ["https://cineregal.onl"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr"],
    category: "general",
    // Deux pages vidzy vérifiées en parallèle : ~1 s.
    timeoutMs: 15_000,
    extract: extractCineregalStreams,
  },
  {
    // Films, séries et animés. Lumio n'a pas d'API de catalogue : c'est un
    // front TMDB qui assemble des lecteurs tiers (`js/modal.js`). On reprend
    // les deux qui donnent un flux lisible — AniCloud et la bibliothèque HLS
    // de Nébule — les autres restant configurables. Voir `lumioo.ts`.
    id: "lumioo",
    label: "Lumio",
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr"],
    category: "general",
    timeoutMs: 20_000,
    altHosts: [LUMIOO_HOST, NEBULE_HOST],
    sources: lumioSourceDefaults(),
    extract: withLumioConfig,
  },
  {
    // Animés VF / VOSTFR. Chaîne Kitsu → saisons → lecteur encodé (base64 →
    // hex → XOR), voir `franime.ts`. Cloudflare peut répondre un challenge sur
    // les endpoints lecteurs : le provider rend alors 0 flux sans casser les
    // autres.
    id: "franime",
    label: "Franime",
    altHosts: ["https://franime.fr", "https://api.franime.fr"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr"],
    category: "anime",
    timeoutMs: 28_000,
    extract: extractFranimeStreams,
  },
  {
    id: "purstream",
    label: "Purstream",
    altHosts: ["https://purstream.vc", "https://api.purstream.vc"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr", "vo"],
    category: "general",
    timeoutMs: 18_000,
    extract: extractPurstreamStreams,
  },
  {
    // Films et séries VF + VOSTFR. Pas de compte : ses embeds (Vidzy,
    // Uqload, Doodstream, Kokoflix) passent par les résolveurs du site.
    // Recherche : `/filter?keyword=` (les autres paramètres renvoient tout).
    id: "coflix",
    label: "Coflix",
    altHosts: ["https://coflix.gold"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf", "vostfr", "vo"],
    category: "general",
    timeoutMs: 30_000,
    extract: extractCoflixStreams,
  },
  {
    // Films et séries en VF. Le site réserve ses flux aux comptes : les
    // identifiants viennent de `CINESTREAM_EMAIL` / `CINESTREAM_PASSWORD`.
    // Ses playlists vont au-delà de la limite de Vidzy (segment 201 vérifié).
    id: "cinestream",
    label: "Cinestream",
    altHosts: ["https://cinestream.studio"],
    mediaTypes: ["tv", "movie"],
    languages: ["vf"],
    category: "general",
    timeoutMs: 28_000,
    extract: extractCinestreamStreams,
  },
] satisfies ProviderDefinition[] as ProviderDefinition[]);

/** Toutes les sources connues, y compris celles que `DISABLED_PROVIDERS` coupe. */
export const ALL_PROVIDERS: ProviderDefinition[] = RAW_PROVIDERS;

/** Sources réellement interrogées. */
export const PROVIDERS: ProviderDefinition[] = RAW_PROVIDERS.filter((provider) => !DISABLED_PROVIDERS.has(provider.id));

export type StreamQuery = {
  /** `tv-123` / `movie-123` (ou un ancien identifiant). */
  id: string;
  /**
   * Type réel de la fiche, quand il diffère de l'identifiant : le catalogue
   * TMDB garde `tv-` pour tout ce qui vient de `/tv`, même quand TMDB appelle
   * ça un « film » (téléfilm). C'est ce type qui choisit `/movie/` chez Vidzy.
   */
  mediaType?: MediaType | null;
  season?: number | null;
  episode?: number | null;
  expectedDurationSeconds?: number | null;
  /**
   * Numéro absolu Franime, quand la fiche numérote en continu (One Piece :
   * saison 23, épisode 1 → 1156). C'est ce numéro qu'attend le lecteur Franime.
   */
  absoluteEpisode?: number | null;
  /** Numéro affiché par la fiche, quand il diffère du numéro absolu. */
  relativeEpisode?: number | null;
  /** Remake condensé : épisode absolu de départ de l'arc d'origine. */
  remakeStart?: number | null;
  /** Nombre d'épisodes par saison TMDB, pour retrouver les mêmes arcs. */
  seasonLengths?: number[];
  /** Nombre total d'épisodes de la série. */
  totalEpisodes?: number;
  /** Saisons TMDB de la fiche (longueurs, titres). */
  seasons?: import("@/lib/anime-types").AnimeSeason[];
  /** Restreint à certains providers. */
  providers?: string[];
  /** Langue voulue par le lecteur (`vf` / `vostfr`), pour l'ordre des flux. */
  preferLanguage?: "vf" | "vostfr" | "vo" | null;
  /** Ordre de sources choisi par l'utilisateur (préférences du compte). */
  sourceOrder?: string[] | null;
  /** Restreint à certaines langues (`vf`, `vostfr`). */
  languages?: ProviderLanguage[];
  /** Ne pas relire le cache de disponibilité (nouvelle tentative explicite). */
  force?: boolean;
};

export type ReadyStream = {
  /** URL du flux, lue via `/api/proxy`. */
  url: string;
  /** URL proxy prête pour la balise <video>. */
  proxyUrl: string;
  /** Embed d'origine (ouvrir dans un onglet). */
  embedUrl: string;
  category: ProviderDefinition["category"];
  /** Hébergeur (sibnet, vidmoly…). */
  host: string;
  source: string;
  /** Provider d'origine (`vidzy`, `franime`…), affiché dans la liste des sources. */
  provider: string;
  /** Site qui a fourni le lecteur (Franime, Miaw, Anime-Sama…). */
  providerName: string;
  /** Domaine du site qui a fourni le lecteur. */
  providerSite: string;
  /** Nom du lecteur annoncé par le provider, quand il en donne un. */
  readerName: string;
  /** Hôte du média résolu, utile pour diagnostiquer un lecteur erroné. */
  readerHost: string;
  language: ProviderLanguage;
  languageLabel: string;
  originalLanguage?: string;
  expectedDurationSeconds?: number | null;
  durationSeconds?: number;
  quality: string | null;
  /** Résolutions disponibles dans le flux HLS (sélecteur de qualité). */
  qualities: string[];
  /** Pistes proposées par le provider (sous-titres, audio). */
  tracks?: import("./types").ProviderTracks;
  /**
   * Master HLS signé du provider, quand il en existe un : hls.js y lit les
   * pistes audio (VF et japonais dans le même fichier) qu'une playlist de
   * segments ne déclare jamais.
   */
  masterUrl?: string | null;
  /** Langue réellement jouée, déduite des pistes du fichier. */
  playback?: "vostfr" | "vf" | "vo";
  type: ResolvedStream["type"];
  title: string;
  /** Numérotation réellement utilisée chez la source (diag). */
  providerSeason: number | null;
  providerEpisode: number | null;
  tmdbSeason: number | null;
  tmdbEpisode: number | null;
  /** Décalage (s) dans un fichier groupé, et durée de l'épisode demandé. */
  startAt?: number | null;
  clipDuration?: number | null;
};

export type StreamsResponse = {
  id: string;
  mediaType: MediaType;
  tmdbId: number;
  season: number | null;
  episode: number | null;
  streams: ReadyStream[];
  /** Vrai quand la réponse vient du cache de disponibilité. */
  cached?: boolean;
};

/**
 * Nom public d'une source : le nom de son hébergeur, jamais celui du site qui
 * l'a trouvée. Deux lecteurs d'un même hébergeur sont numérotés par le lecteur.
 */
/**
 * Libellé neutre d'un hébergeur.
 *
 * Le nom de l'hébergeur n'est pas un nom de site : il ne dit pas d'où vient le
 * flux. Deux cas à part, parce qu'ils NOMMENT le site source :
 *  - un `host` qui est un simple mot (`cinestream`, `vidzy`, `free`) est le nom
 *    du site, pas un hébergeur ;
 *  - un `host` qui n'est qu'un préfixe de CDN (`cdn`, `api`, `watch`) ne dit
 *    rien non plus.
 * Dans les deux cas on retombe sur un nom générique numéroté par le lecteur.
 */
const GENERIC_HOSTS = /^(?:cdn|api|watch|free|stream|streaming|video|player|srv|edge|static|media)$/i;

function neutralSource(host: string, url?: string | null): string {
  const value = host.trim();
  // Mot seul sans point = nom de site (`cinestream`, `moviez`, `vidzy`), pas un
  // hébergeur. Le flux a souvent une vraie adresse : on prend celle du CDN qui
  // le sert, jamais le nom du site.
  if (!value.includes(".")) {
    // `hostOf` renvoie le PREMIER label (`api`, `strm11`) : on repart du vrai
    // hôte complet pour que le repli `api` → `moviez` fonctionne comme ailleurs.
    const full = (() => {
      try {
        return new URL(url ?? "").host.replace(/^www\./, "");
      } catch {
        return "";
      }
    })();
    return full ? neutralSource(full) : "Source";
  }
  const parts = value.replace(/^www\./, "").split(".").filter(Boolean);
  const label = parts.length > 1 && parts[0]!.length <= 4 ? parts[1]! : parts[0];
  if (!label || GENERIC_HOSTS.test(label)) return "Source";
  const clean = label.replace(/[^a-z0-9-]/gi, "");
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "Source";
}

/**
 * Noms de code des sources, stables et sans marque.
 *
 * L'ordre des sources (préférences du compte) et l'API `/api/streams` ont
 * besoin d'un identifiant par source ; on n'y met plus le nom du site. Le code
 * est fixe pour une même source : l'ordre enregistré par un utilisateur reste
 * valable après la mise à jour.
 */
const PROVIDER_CODES: Record<string, string> = {
  "anime-sama": "kestrel",
  "anime-sama-tv": "kestrel2",
  moviez: "vega",
  nebustream: "nova",
  nebulaflix: "orion",
  dessinanime: "prism",
  miaw: "lumen",
  anicloud: "onyx",
  webflix: "vector",
  cineregal: "quartz",
  cinestream: "cobalt",
  coflix: "ember",
  franime: "marlin",
  purstream: "pixel",
  lumioo: "zephyr",
};

/** Nom de code d'une source (`miaw` → `lumen`). */
export function providerCode(provider: string): string {
  const key = provider.trim().toLowerCase();
  return PROVIDER_CODES[key] ?? neutralSource(key).toLowerCase();
}

/** Source d'un code (`lumen` → `miaw`), pour relire une préférence. */
export function providerFromCode(code: string): string | null {
  const key = code.trim().toLowerCase();
  for (const [provider, value] of Object.entries(PROVIDER_CODES)) {
    if (value === key) return provider;
  }
  return null;
}

// `proxyUrlFor` vit dans `proxy-url.ts` : le lecteur (navigateur) l'importe
// aussi, et ce module-ci tire MongoDB. Ré-exporté pour les appelants serveur.
import { proxyUrlFor } from "./proxy-url";

export { proxyUrlFor };

type ResolvedPair = { stream: ProviderStream; resolved: ResolvedStream };

async function runProvider(
  provider: ProviderDefinition,
  context: Omit<ProviderContext, "signal">,
  onResolved: (pair: ResolvedPair) => Promise<void>,
): Promise<boolean> {
  const providerStartedAt = Date.now();
  const controller = new AbortController();
  const budget = provider.timeoutMs ?? PROVIDER_TIMEOUT_MS;
  let timedOut = false;
  let errored = false;
  let served = 0;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
    console.warn(`[providers:${provider.id}] budget de ${budget} ms dépassé`);
  }, budget);
  const pending = new Map<string, Promise<void>>();
  const onStream = (stream: ProviderStream) => {
    const key = stream.language + "|" + stream.url;
    if (pending.has(key) || controller.signal.aborted) return;
    pending.set(key, resolveProviderStream(stream, controller.signal).then(async ready => {
      if (ready) {
        if (provider.id === "webflix" && ready.type === "hls" && ready.durationSeconds === undefined) {
          ready.durationSeconds = await inspectHlsDuration(ready, controller.signal, context.expectedDurationSeconds).catch(() => undefined);
        }
        if (isIncompleteDuration(ready.durationSeconds, context.expectedDurationSeconds, stream.startAt, stream.clipDuration)) return;
        served += 1;
        return onResolved({ stream, resolved: ready });
      }
    }).catch(() => undefined));
  };
  try {
    const streams = await provider.extract({ ...context, signal: controller.signal, onStream });
    streams.forEach(onStream);
    await Promise.allSettled(pending.values());
  } catch (error) {
    errored = true;
    if (!controller.signal.aborted) console.warn(`[providers:${provider.id}]`, error instanceof Error ? error.message : "indisponible");
  } finally {
    clearTimeout(timeout);
  }
  if (process.env.PROVIDER_DEBUG === "1") {
    console.log(`[providers:${provider.id}] ${Date.now() - providerStartedAt} ms${timedOut ? " (budget dépassé)" : ""}${errored ? " (erreur)" : ""}`);
  }
  // Compteurs d'usage affichés dans le centre de contrôle : c'est ce qui
  // permet de repérer une source jamais utilisée ou qui ne répond plus.
  recordProviderAttempt(provider.id, {
    answered: !timedOut && !errored,
    streams: served,
  });
  // Un timeout ou une erreur réseau n'est pas une preuve que le contenu est
  // absent : on ne doit pas le mettre en cache comme « vide ».
  return !timedOut && !errored;
}

/**
 * Pistes de sous-titres proxifiées : leur URL nommait le CDN
 * (`https://<site>/srtproxy/…`). Le lecteur les charge via `/api/proxy`, qui
 * réécrit et relaie. Les autres champs (langue, libellé) sont conservés.
 */
function proxyTracks(
  tracks: import("./types").ProviderTracks | undefined,
): import("./types").ProviderTracks | undefined {
  if (!tracks?.subtitles?.length) return tracks;
  return {
    ...tracks,
    subtitles: tracks.subtitles.map((track) => ({
      language: track.language,
      label: track.label,
      url: /^https?:/i.test(track.url) ? proxyUrlFor({ url: track.url }) : track.url,
    })),
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Interroge tous les providers compatibles en parallèle pour un épisode ou un film. */
export async function getStreams(query: StreamQuery, onReady?: (streams: ReadyStream[]) => void): Promise<StreamsResponse | null> {
  const parsed = await resolveCatalogId(query.id);
  if (!parsed) { console.log("[prov] parse null"); return null; }
  // La recherche de métadonnées ci-dessous vérifie l’existence du contenu.
  // Une panne temporaire TMDB ne doit pas interdire définitivement sa lecture.
  const id = parsed.documentId ?? catalogId(parsed.mediaType, parsed.tmdbId);

  const mediaType = parsed.mediaType === "movie" ? "movie" : query.mediaType ?? parsed.mediaType;
  const { season, episode, absoluteEpisode } = playbackPosition(mediaType, query);
  const cacheKey = availabilityKey(id, season, episode);

  const allowed = query.providers && query.providers.length > 0 ? new Set(query.providers) : null;
  const wantedLanguages = query.languages && query.languages.length > 0 ? new Set(query.languages) : null;

  // Fiche déjà vérifiée sans flux (sur TOUS les providers) : inutile de
  // relancer les scrapers. Une requête restreinte à certains providers ou
  // langues, ou une relance explicite, doit toujours interroger les sources.
  if (!query.force && !allowed && !wantedLanguages) {
    const known = await getAvailabilityEntry(cacheKey);
    if (known?.status === "empty") {
      // Un clic sur « Relancer » ne doit pas rendre la même réponse vide : la
      // re-vérification est faite en arrière-plan et le lecteur reprend seul.
      void scheduleRecheck(query);
      return {
        id,
        mediaType,
        tmdbId: parsed.tmdbId,
        season,
        episode,
        streams: [],
        cached: true,
      };
    }
  }

  // Fiche locale : `id` est `tv-0`, il faut demander les titres par le document.
  const [titles, configs] = await Promise.all([
    watchTitles(parsed.documentId ? parsed.documentId : id),
    getProviderConfigs(query.force),
  ]);
  if (!titles) { console.log("[prov] titles null pour", parsed.documentId ?? id); return null; }
  // Un filtre de langue est une PRÉFÉRENCE, pas une exclusion : les sources de
  // l'autre langue sont demandées aussi (elles servent de repli et alimentent
  // le sélecteur de sources), simplement classées après.
  // La base (`/admin/providers`) peut couper une source que le code laisse
  // active : c'est ce qui permet d'éteindre un domaine mort sans redéployer.

  const switchedOn = (provider: ProviderDefinition) => {
    const config = configs.get(provider.id);
    return config?.enabled !== false && config?.retired !== true;
  };

  const providers = PROVIDERS.filter((provider) => (
    provider.mediaTypes.includes(mediaType)
    && !DISABLED_PROVIDERS.has(provider.id)
    && switchedOn(provider)
    && (!allowed || allowed.has(provider.id))
  ));

  if (process.env.PROVIDER_DEBUG === "1") {
    console.info(`[providers] ${id} type=${mediaType} saison=${season ?? "-"} épisode=${episode} fournisseurs actifs=${providers.length}`);
  }

  const context = {
    tmdbId: parsed.tmdbId,
    expectedDurationSeconds: query.expectedDurationSeconds,
    mediaType,
    season,
    episode,
    absoluteEpisode,
    remakeStart: Number(query.remakeStart) > 0 ? Number(query.remakeStart) : null,
    relativeEpisode: Number.isFinite(Number(query.relativeEpisode)) ? Number(query.relativeEpisode) : null,
    seasonLengths: query.seasonLengths ?? [],
    totalEpisodes: Number(query.totalEpisodes) || 0,
    seasons: query.seasons ?? [],
    // Le titre de la fiche catalogue est déjà en tête ; on ajoute l'original
    // TMDB en FIN de liste (jamais en premier) : il aide à trouver une autre
    // adaptation, mais ne doit pas détourner la recherche vers la série
    // d'origine (One Piece Log → One Piece).
    titles: [...new Set([...titles.titles, titles.originalTitle].filter((value): value is string => Boolean(value)))],
    exactTitle: titles.titles[0] ?? null,
    // Fiche du catalogue (slug) : les tables de correspondance s'y accrochent
    // (remakes dont le site publie une saison dédiée).
    slug: slugifyTitle(titles.titles[0] ?? ""),
    dessinAnimeSlug: titles.dessinAnimeSlug ?? null,
    year: titles.year,
    firstAirDate: titles.firstAirDate ?? null,
    imdbId: titles.imdbId,
  };

  const labelById = new Map(PROVIDERS.map((provider) => [provider.id, provider.label]));
  const categoryById = new Map(PROVIDERS.map((provider) => [provider.id, provider.category]));

  const results: ResolvedPair[] = [];
  const collect = () => {
    const streams: ReadyStream[] = [];
    const seen = new Set<string>();
    const classified = results.flatMap(({ stream, resolved }) => {
      // La source doit cibler l'épisode demandé, quelle que soit sa langue.
      if (mediaType === "tv" && (stream.tmdbSeason !== season || stream.tmdbEpisode !== episode)) return [];
      const tracks = resolved.tracks ?? stream.tracks;
      const codes = tracks?.audioLanguages ?? [];
      return classifyVersions(stream.language, codes, {
        needsTrackProof: stream.needsTrackProof,
        originalLanguage: titles.originalLanguage,
        burnedInFrench: stream.burnedInFrench,
        frenchSubtitles: tracks?.subtitles?.some(track => audioCode(track.language, track.label) === "fr"),
        selectableAudio: resolved.type === "hls",
      }).map(language => ({ stream: { ...stream, language }, resolved }));
    });
    for (const { stream, resolved } of classified) {
      // Dédoublonnage : même URL de média, ou même média + langue déjà couverts.
      // On ne déduplique PAS sur le premier label du CDN : deux lecteurs
      // distincts (uqload `_n` et ansembed `_n`) peuvent partager le même CDN
      // et n'être que deux variantes de qualité du même chemin.
      const resolvedHost = hostOf(resolved.url);
      const key = `${resolved.url}|${stream.language}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const headers = { ...resolved.headers, ...(stream.resolveHeaders ?? {}) };
      // L'URL réelle reste côté serveur : `url` porte l'URL du PROXY, seule
      // forme exposée. Les clients lisent `proxyUrl` (même valeur) et
      // `masterUrl` (également proxifié), plus jamais l'adresse du CDN ni le
      // nom du site source.
      const playUrl = proxyUrlFor(
        { url: resolved.url, headers },
        {
          mp4: resolved.type === "mp4" && (stream.provider === "miaw" || stream.provider === "nebulaflix" || stream.provider === "webflix" || stream.provider === "dessinanime"),
          abyss: resolved.decrypt === "abyss-mp4",
          abyssChunk: resolved.decrypt === "abyss-chunk",
        },
      );
      streams.push({
        url: playUrl,
        // Pas de `raw` : Vidzy sert AUSSI une playlist de variantes nommée
        // `index-v1-a1.m3u8` ; la laisser intacte ramenait le lecteur sur une
        // playlist de master (« Missing Target Duration »). Tout est réécrit.
        proxyUrl: playUrl,
        // L'embed du site source n'est plus exposé : il nommait la provenance
        // (`https://<site>/embed-…`, `https://uqload.vc/…`) et aucun écran ne
        // l'ouvre. Le champ reste pour ne pas casser les clients existants.
        embedUrl: "",
        category: categoryById.get(stream.provider) ?? "general",
        // Jamais le nom du site : soit un vrai nom d'hébergeur, soit le code du
        // provider. Une valeur qui vaut déjà le nom du provider (`moviez`,
        // `vidzy`) est un nom de site déguisé en hébergeur : on la remplace.
        host: providerCode(stream.provider),
        // Libellé NEUTRE : le seul nom d'hébergeur. Le nom du site d'où vient
        // le flux (« Miaw · Uqload », « Anime-Sama · Ansembed ») n'a plus sa
        // place dans la réponse : il est remplacé par le nom de code stable du
        // provider (voir `provider`), qui sert à l'ordre des sources et aux
        // préférences sans rien révéler.
        // Le libellé d'une source est SON NUMÉRO dans le lecteur (« Source 3 »),
        // calculé côté client : la réponse n'a donc aucun nom à porter. Seul
        // `provider` (nom de code) sert à ordonner et à mémoriser un choix.
        source: providerCode(stream.provider),
        // Nom de code au lieu du nom du site : même stabilité d'une session à
        // l'autre, sans écrire « miaw »/« anime-sama » dans l'URL ou la réponse.
        provider: providerCode(stream.provider),
        providerName: labelById.get(stream.provider) ?? stream.provider,
        providerSite: (() => {
          const site = PROVIDERS.find((entry) => entry.id === stream.provider)?.altHosts[0];
          try {
            return site ? new URL(site).hostname.replace(/^www\./, "") : "";
          } catch {
            return "";
          }
        })(),
        readerName: (() => {
          const parts = stream.source.split("·").map((part) => part.trim()).filter(Boolean);
          const reader = parts.length > 1 ? parts[parts.length - 1] : stream.source.trim();
          const providerLabel = labelById.get(stream.provider) ?? stream.provider;
          return reader && reader.toLowerCase() !== providerLabel.toLowerCase()
            ? reader
            : stream.host || resolvedHost || "Flux direct";
        })(),
        readerHost: resolvedHost,
        language: stream.language,
        languageLabel: stream.language.toUpperCase(),
        originalLanguage: titles.originalLanguage,
        expectedDurationSeconds: query.expectedDurationSeconds,
        durationSeconds: resolved.durationSeconds,
        // La qualité affichée est la MEILLEURE que le flux annonce : le
        // résolveur ne remplit `quality` qu'à partir du master, et un flux
        // HLS à plusieurs variantes n'en donnait aucune (`null`).
        quality: resolved.quality ?? bestDeclaredQuality(resolved.qualities?.length ? resolved.qualities : stream.qualities),
        // Les qualités lues par le résolveur, sinon celles annoncées par le
        // provider lui-même (uqload via Miaw les donne à la résolution).
        qualities: resolved.qualities?.length ? resolved.qualities : stream.qualities ?? [],
        // Pistes du provider (Vidzy : VF et VOSTFR partagent le même fichier,
        // seules les pistes audio/sous-titres changent) → réglages du lecteur.
        // Les pistes (sous-titres) portaient l'adresse du CDN, donc le nom du
        // site : elles passent par le proxy comme le flux.
        tracks: proxyTracks(resolved.tracks ?? stream.tracks),
        // Master proxifié lui aussi : il portait l'adresse du CDN en clair.
        masterUrl: resolved.masterUrl
          ? proxyUrlFor({ url: resolved.masterUrl, headers }, { master: true })
          : null,
        playback: (resolved.tracks ?? stream.tracks)?.playback ?? null,
        type: resolved.type,
        title: stream.title ?? "",
        providerSeason: stream.providerSeason ?? null,
        providerEpisode: stream.providerEpisode ?? null,
        tmdbSeason: stream.tmdbSeason ?? null,
        tmdbEpisode: stream.tmdbEpisode ?? null,
        ...(stream.startAt || stream.clipDuration
          ? { startAt: stream.startAt ?? null, clipDuration: stream.clipDuration ?? null }
          : {}),
      });
    }

    const unique = new Set<string>();
    const verified = streams.filter(stream => {
      const key = stream.url + "|" + stream.language;
      if (unique.has(key) || (wantedLanguages && !wantedLanguages.has(stream.language))) return false;
      unique.add(key);
      return true;
    });
    const ordered = orderStreams(verified, {
      preferLanguage: query.preferLanguage ?? null,
      sourceOrder: query.sourceOrder ?? null,
    });
    return ordered;
  };

  let done = false;
  let published = 0;
  const publishedLanguages = new Set<string>();
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  const publish = () => {
    if (!onReady || done) return;
    const items = collect();
    if (query.preferLanguage && !items.some(item => item.language === query.preferLanguage)) return;
    if (items.length <= published) return;
    published = items.length;
    items.forEach(item => publishedLanguages.add(item.language));
    onReady(items);
  };
  const append = (pair: ResolvedPair) => {
    if (done) return;
    results.push(pair);
    if (!onReady) return;
    // Une source HD peut démarrer tout de suite. Grouper les arrivées suivantes.
    if (!publishedLanguages.has(pair.stream.language) && bestQualityPixels({ ...pair.resolved, language: pair.stream.language }) >= 1080 && !pair.stream.tracks?.videoCodec) {
      publish();
    } else if (!previewTimer) {
      previewTimer = setTimeout(() => { previewTimer = undefined; publish(); }, publishedLanguages.has(pair.stream.language) ? 160 : 90);
    }
  };
  const rankOfProvider = (provider: ProviderDefinition) => {
    const rank = PROVIDER_PRIORITY.indexOf(provider.id);
    return rank < 0 ? PROVIDER_PRIORITY.length : rank;
  };
  const eager = providers
    .filter(provider => EAGER_PROVIDERS.has(provider.id))
    .sort((a, b) => rankOfProvider(a) - rankOfProvider(b));
  const firstWave = providers
    .filter(provider => FIRST_WAVE_PROVIDERS.has(provider.id) && !EAGER_PROVIDERS.has(provider.id))
    .sort((a, b) => rankOfProvider(a) - rankOfProvider(b));
  const remaining = providers
    .filter(provider => !FIRST_WAVE_PROVIDERS.has(provider.id) && !EAGER_PROVIDERS.has(provider.id))
    .sort((a, b) => rankOfProvider(a) - rankOfProvider(b));
  const runOne = (provider: ProviderDefinition) => runProvider(provider, {
    ...context, providerSite: configs.get(provider.id)?.site,
  }, async pair => {
    const { stream, resolved } = pair;
    const tracks = {
      ...stream.tracks,
      ...resolved.tracks,
      audio: resolved.tracks?.audio ?? stream.tracks?.audio,
      audioLanguages: resolved.tracks?.audioLanguages?.length ? resolved.tracks.audioLanguages : stream.tracks?.audioLanguages,
      subtitles: resolved.tracks?.subtitles?.length ? resolved.tracks.subtitles : stream.tracks?.subtitles,
    };
    append({ stream, resolved: { ...resolved, tracks: { ...tracks, subtitles: tracks.subtitles ?? [] } } });
  });
  const wavesStartedAt = Date.now();
  // Laisse aux providers prioritaires un court temps d'avance, puis démarre
  // les autres sans attendre qu'un provider lent atteigne son budget : un
  // premier wave bloqué ne doit plus retarder une source rapide.
  const FIRST_WAVE_GRACE_MS = 1_500;
  const runWaves = async () => {
    // Les providers « eager » (Nebulaflix) démarrent immédiatement et ne
    // bloquent jamais le démarrage des vagues suivantes.
    const eagerPromise = Promise.all(eager.map(runOne));
    const firstPromise = Promise.all(firstWave.map(runOne));
    const remainingFlags: boolean[] = [];
    let ranAll = true;
    const remainingPromise = (async () => {
      let graceTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          firstPromise,
          new Promise<void>(resolve => { graceTimer = setTimeout(resolve, FIRST_WAVE_GRACE_MS); }),
        ]);
      } finally {
        clearTimeout(graceTimer);
      }
      const queue = [...remaining];
      const worker = async () => {
        while (queue.length > 0) {
          if (Date.now() - wavesStartedAt >= TOTAL_BUDGET_MS) {
            ranAll = false;
            return;
          }
          const provider = queue.shift()!;
          remainingFlags.push(await runOne(provider));
        }
      };
      await Promise.all(Array.from({ length: Math.min(PROVIDER_WAVE_SIZE, queue.length) }, worker));
    })();
    const [firstFlags, eagerFlags] = await Promise.all([firstPromise, eagerPromise, remainingPromise]);
    return { flags: [...firstFlags, ...eagerFlags, ...remainingFlags], ranAll };
  };
  let deadline: ReturnType<typeof setTimeout>;
  let allProvidersHealthy = false;
  const complete = await Promise.race([
    runWaves().then(({ flags, ranAll }) => {
      allProvidersHealthy = ranAll && flags.every(Boolean);
      return true;
    }),
    new Promise<false>(resolve => { deadline = setTimeout(() => resolve(false), TOTAL_BUDGET_MS); }),
  ]);
  done = true;
  clearTimeout(deadline);
  clearTimeout(previewTimer);
  const streams = collect();
  const hd = streams.some(stream => bestQualityPixels(stream) >= 720);
  if (process.env.PROVIDER_DEBUG === "1") {
    const candidates = results.filter(pair => pair.stream.language === "vf");
    const confirmed = candidates.filter(({ stream, resolved }) => audioIndex(
      resolved.tracks?.audioLanguages ?? stream.tracks?.audioLanguages ?? [], "vf",
    ) >= 0).length;
    console.info(`[providers] ${id} : ${streams.length} résultat(s), terminé=${complete}, fournisseursOK=${allProvidersHealthy}`);
    console.info(`[providers] ${id} VF : ${candidates.length} résolus, ${confirmed} avec preuve de langue, ${streams.filter(item => item.language === "vf").length} publiés`);
  }

  // Mémorise la disponibilité (fiche + épisode) pour masquer les contenus vides.
  // Un « vide » n'est enregistré que si tous les providers ont répondu
  // normalement (pas de budget dépassé ni d'erreur réseau) et hors démarrage à
  // froid de l'instance (le binaire d'empreinte navigateur peut être en cours
  // de téléchargement sur Render).
  const coldStart = Date.now() - startedAt < 120_000;
  const cacheableEmpty = complete && allProvidersHealthy && !coldStart;
  if (providers.length > 0 && !wantedLanguages && !allowed && (streams.length > 0 || cacheableEmpty)) {
    const status = streams.length > 0 ? "available" : "empty";
    const updates = [setAvailability(cacheKey, status, streams.length, undefined, hd)];
    // Pour une série, un seul épisode sans flux (épisode spécial, quota d'un
    // lecteur…) ne doit pas masquer toute la fiche : on ne la marque « vide »
    // que lorsqu'un flux est trouvé, ou pour un film (clé = fiche).
    if (mediaType === "movie" || streams.length > 0) {
      updates.push(setAvailability(id, status, streams.length, undefined, hd));
    }
    await Promise.all(updates);
  }

  return {
    id,
    mediaType,
    tmdbId: parsed.tmdbId,
    season,
    episode,
    streams,
  };
}

/**
 * Re-vérifie une paire marquée « vide » sans faire attendre l'utilisateur.
 * Une seule vérification en vol par clé, et jamais plus d'une toutes les 2 min.
 */
const rechecks = new Map<string, number>();

function scheduleRecheck(query: StreamQuery): void {
  const key = availabilityKey(query.id, query.season ?? 1, query.episode ?? 1);
  const last = rechecks.get(key) ?? 0;
  if (Date.now() - last < 2 * 60_000) return;
  rechecks.set(key, Date.now());
  void getStreams({ ...query, force: true }).catch(() => undefined);
}

/**
 * Catalogue des providers pour l'administration et le sélecteur de sources.
 *
 * `PROVIDERS` ne contient déjà plus ceux que `DISABLED_PROVIDERS` coupe : on
 * les remet ici (`disabled: true`), sinon l'administration ne pourrait pas les
 * rallumer.
 */
export function listProviders(): Array<Omit<ProviderDefinition, "extract"> & { disabled: boolean }> {
  const present = new Set(PROVIDERS.map((provider) => provider.id));
  const missing = ALL_PROVIDERS
    .filter((provider) => !present.has(provider.id))
    .map((provider) => ({ provider, disabled: true }));
  return [
    ...PROVIDERS.map((provider) => ({ ...stripExtract(provider), disabled: false })),
    ...missing.map((entry) => ({ ...stripExtract(entry.provider), disabled: entry.disabled })),
  ];
}

function stripExtract(provider: ProviderDefinition): Omit<ProviderDefinition, "extract"> {
  const { extract: _extract, ...rest } = provider;
  return rest;
}

/**
 * Providers dont la configuration est modifiable depuis l'administration.
 * Toutes : chaque source peut être coupée, et son domaine changé quand il meurt.
 */
export function configurableProviders(): Array<Omit<ProviderDefinition, "extract">> {
  return ALL_PROVIDERS.map(stripExtract);
}

export type { ProviderConfig };
