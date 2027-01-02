"use client";

import { EpisodeCard } from "./episode-card";
import { ArrowLeftIcon, ExitFullscreenIcon, FullscreenIcon, PauseIcon, PipIcon, PlayIcon, VolumeIcon, VolumeOffIcon } from "./icons";
import { audioCode, audioIndex, audioContradictsVersion, classifyVersion } from "@/lib/audio-language";
import { selectHlsAudio } from "@/lib/hls-audio-selection";
import { isIncompleteDuration } from "@/lib/stream-duration";

/**
 * Lecteur plein écran, sans habillage de page : dès l'arrivée, la vidéo occupe
 * tout l'écran, avec ses contrôles superposés (titre + sous-titre en bas à
 * gauche, barre de progression, rangée d'icônes) et un panneau d'épisodes qui
 * s'ouvre par-dessus l'image.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { readSharedStreams, recentStreams, rememberStreams, streamCacheKey, type StreamItem, type StreamsPayload } from "@/lib/player-stream-cache";
import { preparedHlsLoader, prepareVideo } from "@/lib/prepared-video";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type Hls from "hls.js";
import { fetchPreferredIntroSegments } from "@/lib/introdb-client.mjs";
import { LANGUAGE_LABELS, isAnimeLanguage, type AnimeLanguage, detailHref } from "@/lib/anime-types";
import { bestQualityPixels, orderStreams } from "@/lib/providers/stream-order";
import { warmWatch } from "@/lib/warm-watch";
import { episodeKey, resumeTarget } from "@/lib/resume";
import { resumeCatalogueEpisodeNumber } from "@/lib/resume-visuals.mjs";

/** Nom affiché du provider d'origine, dans la liste des sources du lecteur. */
import { PlayerSettings } from "@/components/player-settings";
import { PlayerProgress } from "@/components/player-progress";
import { capturePlayerFrame, PlayerGlass } from "@/components/player-glass";
import { useLibrary } from "@/lib/library";

import { SeasonPosters } from "@/components/season-posters";
import { DEFAULT_PREFERENCES, PLAYER_AUDIO_BOOST_LEVELS } from "@/lib/preferences";
import { useAuth } from "@/components/auth/auth-provider";
import { partyItemFromHref } from "@/lib/watch-party";
import { useWatchParty } from "@/components/use-watch-party";
import { WatchPartyPanel } from "@/components/watch-party-panel";
import { cn } from "@/lib/utils";



type EpisodeItem = {
  number: number;
  title: string | null;
  href: string;
  still?: string | null;
  runtime?: number | null;
  /** Langues réellement proposées, et numéro absolu de la série (coche). */
  hasVf?: boolean;
  hasVo?: boolean;
  airDate?: string;
  absolute?: number | null;
};
type SeasonItem = { slug: string; name: string; number: number; affiche?: string | null; episodes: EpisodeItem[] };

type Props = {
  initialPartyId?: string;
  openParty?: boolean;
  animeId: string;
  /** Identifiant IMDb : repères d'ouverture et de générique (IntroDB). */
  imdbId?: string | null;
  tmdbId?: number | null;
  title: string;
  displayTitle: string;
  seasonSlug: string;
  seasonName: string;
  episodeNumber: number;
  /** Numéro de l’épisode dans sa saison (TMDB), distinct du numéro absolu anime. */
  seasonEpisodeNumber?: number;
  /** Durée TMDB en minutes, disponible avant les métadonnées du lecteur vidéo. */
  episodeRuntimeMinutes?: number | null;
  seasonNumber: number;
  episodeTitle?: string;
  language: AnimeLanguage;
  explicitLanguage?: boolean;
  languageHrefs: Partial<Record<AnimeLanguage, string>>;
  previousHref?: string;
  nextHref?: string;
  coverImage?: string | null;
  coverIsEpisodeStill?: boolean;
  poster?: string | null;
  seasons: SeasonItem[];
  activeSeasonSlug: string;
  episodes: EpisodeItem[];
  /** Film : ni saison, ni liste d'épisodes (un seul média). */
  isMovie?: boolean;
};

/** Les vitesses proposées, du plus lent au plus rapide. */
const SPEED_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/** Amplification du volume conservée localement pour les visiteurs non connectés. */
const AUDIO_BOOST_STORAGE_KEY = "cornflix-player-audio-boost";
const LANGUAGE_STORAGE_KEY = "cornflix-player-language";

type AudioGraph = {
  context: AudioContext;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  limiter: DynamicsCompressorNode;
};

function audioBoostLabel(value: number): string {
  if (value <= 1) return "Normal";
  if (value === 3) return "+150 %";
  return `+${Math.round((value - 1) * 100)} %`;
}

const HIDE_CONTROLS_MS = 3_000;
const HIDE_SHORTCUTS_MS = 7_000;
/** Le bouton « Épisode suivant » apparaît quand il reste ce temps de vidéo. */
const NEXT_EPISODE_REMAINING_S = 60;

function streamQualityLabel(stream: StreamItem): string {
  const pixels = bestQualityPixels(stream);
  if (pixels >= 2160) return "UHD · 4K";
  if (pixels >= 1440) return "QHD · 1440p";
  if (pixels >= 1080) return "FHD · 1080p";
  if (pixels >= 720) return "HD · 720p";
  if (pixels >= 480) return "SD · 480p";
  if (pixels > 0) return `${pixels}p`;
  return "Qualité non précisée";
}

function formatTime(seconds: number, showHours = false): string {
  const total = Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const minutes = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return showHours || h > 0 ? `${String(h).padStart(2, "0")}:${minutes}` : minutes;
}

/**
 * Les métadonnées de toute la saison sont déjà envoyées au lecteur.
 * Une navigation dans cette saison peut donc remplacer son épisode localement
 * sans attendre une nouvelle réponse Next.js. Les autres pages gardent le routeur.
 */
export function EmbedPlayer(props: Props) {
  const [active, setActive] = useState<Props>(props);
  const current = useRef(active);
  current.current = active;

  const resolveEpisode = useCallback((href: string, savedLanguage?: AnimeLanguage): Props | null => {
    if (props.isMovie || props.initialPartyId) return null;
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin || url.searchParams.has("party")) return null;
    const index = props.episodes.findIndex(item =>
      new URL(item.href, window.location.origin).pathname === url.pathname);
    if (index < 0) return null;
    const item = props.episodes[index]!;
    // La langue ne figure plus dans l'adresse : elle vient de l'état de
    // navigation (épisode précédent) ou de la langue en cours.
    const previousLanguage = window.history.state?.cornflixEpisodeLanguage;
    const language = savedLanguage ?? (isAnimeLanguage(previousLanguage) ? previousLanguage : current.current.language);
    return {
      ...props,
      openParty: false,
      initialPartyId: undefined,
      seasonEpisodeNumber: item.number,
      episodeNumber: item.absolute ?? item.number,
      episodeTitle: item.title ?? undefined,
      episodeRuntimeMinutes: item.runtime ?? null,
      coverImage: item.still || props.poster || null,
      coverIsEpisodeStill: Boolean(item.still),
      previousHref: props.episodes[index - 1]?.href,
      nextHref: props.episodes[index + 1]?.href,
      language,
      explicitLanguage: true,
      languageHrefs: {
        vf: item.hasVf ? item.href : undefined,
        vostfr: item.hasVo ? item.href : undefined,
      },
    };
  }, [props]);

  const openEpisode = useCallback((href: string) => {
    const next = resolveEpisode(href);
    if (!next) return false;
    window.history.pushState({ cornflixEpisodeLanguage: next.language }, "", href);
    setActive(next);
    return true;
  }, [resolveEpisode]);

  useEffect(() => {
    const restore = (event: PopStateEvent) => {
      const language = event.state?.cornflixEpisodeLanguage;
      const next = resolveEpisode(window.location.href, language === "vf" || language === "vostfr" || language === "vo" ? language : undefined);
      if (next) setActive(next);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [resolveEpisode]);

  return <EpisodePlayer
    key={`${active.animeId}-${active.seasonSlug}-${active.seasonEpisodeNumber ?? active.episodeNumber}-${active.language}`}
    {...active}
    openLocalEpisode={openEpisode}
  />;
}

function EpisodePlayer({
  initialPartyId,
  openLocalEpisode,
  openParty = false,
  animeId,
  imdbId,
  tmdbId,
  episodeRuntimeMinutes,
  title,
  displayTitle,
  seasonSlug,
  seasonName,
  episodeNumber,
  seasonEpisodeNumber = episodeNumber,
  seasonNumber,
  episodeTitle,
  language,
  explicitLanguage = false,
  previousHref,
  nextHref,
  seasons,
  activeSeasonSlug,
  episodes,
  isMovie = false,
}: Props & { openLocalEpisode: (href: string) => boolean }) {
  const router = useRouter();
  const { saveEpisode, savePosition, progress, positions } = useLibrary();
  const lastProgress = progress[animeId];
  // Une ancienne progression peut porter le rang relatif (1) pour une
  // saison dont la fiche commence à 77. Conserver sa position si la liste
  // réelle des épisodes confirme qu'il s'agit bien du même épisode.
  const legacyEpisode = lastProgress?.season === seasonSlug && lastProgress.episode !== episodeNumber &&
    (lastProgress.watchEpisode ?? resumeCatalogueEpisodeNumber(episodes.map(item => ({ number: item.number, absoluteNumber: item.absolute ?? undefined })), lastProgress.episode)) === seasonEpisodeNumber
    ? lastProgress.episode : undefined;

  /* ------------------------------ sources ------------------------------ */
  const [streams, setStreams] = useState<StreamItem[]>([]);
  /**
   * Langue réellement lue. La langue de l'URL n'est qu'une préférence : si sa
   * source ne répond pas, le lecteur bascule sur l'autre langue et l'interface
   * doit suivre, sinon le panneau annonce une langue et joue l'autre.
   */
  const auth = useAuth();
  const authUser = auth.user;
  const authLoading = auth.loading;
  /** Langue préférée du compte, quand elle est connue. */
  const accountLanguage: AnimeLanguage | null =
    authUser?.preferences?.preferredLanguage === "vf" ? "vf"
    : authUser?.preferences?.preferredLanguage === "vostfr" ? "vostfr"
    : authUser?.preferences?.preferredLanguage === "vo" ? "vo"
    : null;
  /** Une fois la vidéo lancée, sa langue ne change plus toute seule. */
  const playingSourceRef = useRef(false);
  // Une séance partagée conserve la langue de son hôte.
  const [initialLanguage, setInitialLanguage] = useState<AnimeLanguage>(() => initialPartyId ? language
    : explicitLanguage ? language
    : isMovie ? accountLanguage ?? "vf"
    : accountLanguage ?? language);
  // Le compte arrive parfois après le premier rendu : sa langue préférée ne
  // s'applique que tant que la vidéo n'a pas démarré. Changer la langue d'une
  // vidéo en lecture relançait la recherche et basculait sur un autre flux
  // alors que celui en cours fonctionnait.
  if (!authLoading && accountLanguage && !initialPartyId && !explicitLanguage
      && !playingSourceRef.current && initialLanguage !== accountLanguage) {
    setInitialLanguage(accountLanguage);
  }
  const [activeLanguage, setActiveLanguage] = useState<AnimeLanguage>(initialLanguage);
  /** Langue du flux réellement retenu : c'est elle qui décide audio + sous-titres. */
  const [playedLanguage, setPlayedLanguage] = useState<AnimeLanguage>(initialLanguage);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  /** Le navigateur sait-il décoder le H.264/AAC des flux du site ? */
  const [canDecodeH264, setCanDecodeH264] = useState<boolean | null>(null);
  useEffect(() => {
    const probe = document.createElement("video");
    const mse = typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("video/mp4; codecs=\"avc1.640029,mp4a.40.2\"");
    const native = Boolean(
      probe.canPlayType("video/mp4; codecs=\"avc1.640029,mp4a.40.2\"") ||
      probe.canPlayType("video/mp4; codecs=\"avc1.42E01E\"") ||
      probe.canPlayType("application/vnd.apple.mpegurl"),
    );
    setCanDecodeH264(Boolean(mse) || native);
  }, []);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const [languageOverride, setLanguageOverride] = useState<AnimeLanguage | null>(null);
  const requestedLanguage = languageOverride ?? initialLanguage;

  // Langue choisie par un visiteur sans compte : gardée dans le navigateur,
  // jamais écrite dans l'adresse.
  useEffect(() => {
    if (authLoading) return;
    if (explicitLanguage || initialPartyId) return;
    const preferred = authUser?.preferences?.preferredLanguage;
    if (preferred === "vf" || preferred === "vostfr" || preferred === "vo") return;
    if (playingSourceRef.current) return;
    try {
      const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (stored === "vf" || stored === "vostfr" || stored === "vo") setLanguageOverride((value) => value ?? stored);
    } catch {
      // Stockage indisponible : la langue reste celle de la session.
    }
  }, [explicitLanguage, initialPartyId, authUser?.preferences?.preferredLanguage, authLoading]);

  const corrections = useRef(new Map<string, StreamItem | null>());
  const rejectedDurations = useRef(new Set<string>());
  const recoveryLanguage = useRef<AnimeLanguage | null>(null);
  const retryUsed = useRef(false);
  const fallbackTried = useRef(false);
  const resumePlaying = useRef<boolean | null>(null);
  useEffect(() => {
    recoveryLanguage.current = null;
    retryUsed.current = false;
    fallbackTried.current = false;
  }, [animeId, seasonNumber, episodeNumber, requestedLanguage]);

  useEffect(() => {
    if (!authLoading) return;
    const controller = new AbortController();
    const key = streamCacheKey(animeId, seasonNumber, seasonEpisodeNumber);
    if (recentStreams.has(key)) return;
    const params = new URLSearchParams({
      id: animeId, season: String(seasonNumber), episode: String(seasonEpisodeNumber),
      absoluteEpisode: String(episodeNumber), progressive: "1", prefer: requestedLanguage,
    });
    void readSharedStreams(key, `/api/streams?${params}`, controller.signal, payload => {
      rememberStreams(key, payload);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [animeId, seasonNumber, seasonEpisodeNumber, episodeNumber, authLoading, requestedLanguage]);

  useEffect(() => {
    // Attendre de savoir si un compte est connecté : sa langue préférée
    // décide de l'ordre des flux. Chercher avant provoquait une seconde
    // recherche et un changement de flux en pleine lecture.
    if (authLoading) return;
    const controller = new AbortController();
    // Charger le moteur en parallèle de la recherche des sources.
    void import("hls.js").catch(() => undefined);
    const probe = document.createElement("video");
    setStatus("loading");
    setBuffering(false);
    setStreams([]);
    setIndex(0);
    if (!recoveryLanguage.current) setNotice(null);
    const required = recoveryLanguage.current;
    const wantedLanguage = required ?? requestedLanguage;
    setActiveLanguage(wantedLanguage);
    const params = new URLSearchParams({ id: animeId, season: String(seasonNumber), episode: String(seasonEpisodeNumber), absoluteEpisode: String(episodeNumber) });
    // Après une première recherche vide, on redemande directement aux sources.
    if (attempt > 0) params.set("force", "1");
    // La langue voulue part avec la demande : l'ordre des flux en dépend.
    const key = streamCacheKey(animeId, seasonNumber, seasonEpisodeNumber);
    params.set("prefer", wantedLanguage);
    let started = false;
    let cachedHit = false;
    const accept = (payload: StreamsPayload & { partial?: boolean }) => {
      if (controller.signal.aborted) return;
      if (payload.error) {
        if (!started) setStatus("error");
        return;
      }
      // Sur les navigateurs sans HEVC, un MP4 peut jouer uniquement le son.
      const supported = (payload.streams ?? []).flatMap(item => {
        const key = item.language + item.proxyUrl;
        if (!corrections.current.has(key)) return [item];
        const corrected = corrections.current.get(key);
        return corrected ? [corrected] : [];
      }).filter(item => {
        if (rejectedDurations.current.has(item.masterUrl ?? item.proxyUrl) || isIncompleteDuration(item.durationSeconds, item.expectedDurationSeconds ?? (episodeRuntimeMinutes ? episodeRuntimeMinutes * 60 : null), item.startAt, item.clipDuration)) return false;
        const codec = item.tracks?.videoCodec;
        return !codec || !!probe.canPlayType(`video/mp4; codecs="${codec}"`);
      });
      const ordered = orderStreams(supported, { preferLanguage: wantedLanguage });
      if (ordered.length && !attempt && !cachedHit) {
        rememberStreams(key, { streams: ordered, partial: payload.partial });
      }
      if (started) {
        // Les lecteurs tardifs complètent les secours sans redémarrer la vidéo.
        setStreams(list => {
          if (!list.length) return list;
          const seen = new Set(list.map(item => item.language + item.proxyUrl));
          return [...list, ...ordered.filter(item => !seen.has(item.language + item.proxyUrl))];
        });
        return;
      }
      const wanted = ordered.findIndex(item => item.language === wantedLanguage);
      if (payload.partial && wanted < 0) return;
      if (required && wanted < 0) { setStatus("error"); setNotice(null); return; }
      // Seule la réponse finale de la recherche en cours peut confirmer un repli.
      if (!payload.partial && wanted < 0 && ordered.length) {
        setNotice(`Bascule en ${ordered[0].language.toUpperCase()} : aucun lien disponible en ${requestedLanguage.toUpperCase()}`);
      }
      started = ordered.length > 0;
      if (started) performance.mark("cornflix:first-playable-source");
      setStreams(ordered);
      setStatus(started ? "ready" : "empty");
      setIndex(wanted >= 0 ? wanted : 0);
    };
    const cached = recentStreams.get(key);
    if (!attempt && cached && Date.now() - cached.at < 60_000 && cached.streams.some(item => item.language === requestedLanguage)) {
      cachedHit = true;
      // Le préchargement a pu recevoir beaucoup de secours entre-temps :
      // garder le premier flux de la langue au lieu de changer de provider
      // uniquement parce que la réponse complète est déjà disponible.
      if (cached.startup?.length) accept({ streams: cached.startup, partial: true });
      accept({ streams: cached.streams, partial: cached.partial });
      cachedHit = false;
      if (!cached.partial && started) return () => controller.abort();
    }
    void readSharedStreams(key, `/api/streams?${params.toString()}&progressive=1`, controller.signal, accept, attempt > 0)
      .catch(() => { if (!controller.signal.aborted && !started) setStatus("error"); });
    return () => controller.abort();
  }, [animeId, seasonNumber, seasonEpisodeNumber, episodeNumber, requestedLanguage, attempt, authLoading, episodeRuntimeMinutes]);

  const source = streams[index] ?? streams[0] ?? null;
  const [mediaReload, setMediaReload] = useState(0);

  /**
   * Fichier groupé (deux épisodes dans une même vidéo, cf. Heiwa/Webflix) :
   * `startAt` est le début de l'épisode demandé dans le média et
   * `clipDuration` sa durée. Tous les temps manipulés par le lecteur
   * (progression, reprise, génériques) restent relatifs à l'épisode.
   */
  const clipRef = useRef<{ start: number; duration: number | null }>({ start: 0, duration: null });
  clipRef.current = {
    start: Math.max(0, Number(source?.startAt) || 0),
    duration: source?.clipDuration && source.clipDuration > 0 ? source.clipDuration : null,
  };
  const episodeDurationOf = (mediaDuration: number) => {
    const clip = clipRef.current;
    if (!clip.duration) return mediaDuration;
    if (Number.isFinite(mediaDuration) && mediaDuration > 0) {
      return Math.min(clip.duration, Math.max(0, mediaDuration - clip.start));
    }
    return clip.duration;
  };
  const episodeTimeOf = (mediaTime: number) => Math.max(0, mediaTime - clipRef.current.start);

  /** Numéro de la source dans l'ordre de qualité de la langue sélectionnée. */
  const sourceLabel = useMemo(() => {
    if (!source) return "Chargement…";
    const sameLanguage = orderStreams(streams.filter((item) => item.language === source.language), { preferLanguage: source.language });
    const rank = sameLanguage.findIndex((item) => item.proxyUrl === source.proxyUrl && item.url === source.url);
    return `Flux ${rank >= 0 ? rank + 1 : 1}`;
  }, [source, streams]);

  // Repère de génération : quand un nouveau flux remplace la balise <video>,
  // les effets ne se relancent pas (mêmes dépendances) et les sous-titres
  // restaient éteints sur l'épisode suivant. On incrémente à chaque source.
  const [mediaEpoch, setMediaEpoch] = useState(0);
  useEffect(() => {
    setMediaEpoch((value) => value + 1);
  }, [source?.proxyUrl, source?.masterUrl, source?.url, mediaReload]);

  // « Reprendre le visionnage » ne s'enregistre que si une source existe vraiment :
  // ouvrir un épisode sans flux ne doit pas laisser une fiche en attente à 0:00.
  // On enregistre la langue RÉELLEMENT jouée au passage, sinon la reprise
  // repartait sur la langue de l'URL (VOSTFR) après un épisode vu en VF.
  const playedForSave = useRef(source?.language ?? null);
  playedForSave.current = source?.language ?? playedForSave.current;
  // Une Watch Party ne doit pas alimenter « Reprendre le visionnage » : le
  // programme est choisi par l’hôte, pas par le spectateur.
  const partyNoProgressRef = useRef(Boolean(initialPartyId || openParty));
  const saveWatchPosition = useCallback((...args: Parameters<typeof savePosition>) => {
    if (partyNoProgressRef.current) return;
    savePosition(...args);
  }, [savePosition]);
  useEffect(() => {
    if (!source || partyNoProgressRef.current) return;
    const played = playedForSave.current ?? language;
    saveEpisode(animeId, seasonSlug, seasonName, episodeNumber, played, seasonEpisodeNumber, legacyEpisode);
  }, [animeId, seasonSlug, seasonName, episodeNumber, seasonEpisodeNumber, legacyEpisode, language, saveEpisode, source]);

  // La langue affichée suit le flux réellement en lecture, et l'URL suit la
  // langue jouée : recharger ou partager le lien doit ouvrir le même flux.
  useEffect(() => {
    if (!source?.language) return;
    const played: AnimeLanguage = source.language;
    setActiveLanguage(played);
    setPlayedLanguage(played);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, played);
    } catch {
      // Stockage plein ou bloqué : la langue reste celle de la session.
    }
    // La langue n'est plus dans l'URL (les adresses sont celles de Vidzy) :
    // on nettoie seulement un ancien `?lang=` pour que le partage ne réimpose
    // pas une langue à quelqu'un d'autre.
    const url = new URL(window.location.href);
    if (!url.searchParams.has("party") && (url.searchParams.has("lang") || window.history.state?.cornflixEpisodeLanguage !== played)) {
      url.searchParams.delete("lang");
      window.history.replaceState({ ...window.history.state, cornflixEpisodeLanguage: played }, "", url.toString());
    }
  }, [source]);

  /** Langue réellement lue (VF ou VOSTFR), indépendante de l'URL. */
  const displayLanguage: AnimeLanguage = activeLanguage;

  /**
   * Lien d'épisode qui conserve la langue regardée : la langue affichée prime
   * sur la préférence du compte. Elle est écrite dans l'URL, qui reste donc la
   * seule référence d'un épisode à l'autre.
   */
  const withLanguage = useCallback((href: string) => {
    const url = new URL(href, "http://local");
    url.searchParams.delete("lang");
    return `${url.pathname}${url.search}`;
  }, []);


  /* ------------------------------ lecteur ------------------------------ */
  const videoRef = useRef<HTMLVideoElement>(null);
  const glassFrameRef = useRef<HTMLCanvasElement | null>(null);
  const party = useWatchParty(videoRef, {
    media: JSON.stringify([animeId, seasonSlug, seasonEpisodeNumber]),
    title: isMovie ? title : `${title} · ${seasonName} · Épisode ${seasonEpisodeNumber}`,
    language: playedLanguage,
  }, initialPartyId, authUser?.name);
  useEffect(() => {
    if (!openParty || initialPartyId || !authUser || party.active || party.pending) return;
    const key = "party-start:" + animeId;
    try {
      const started = Number(sessionStorage.getItem(key));
      sessionStorage.removeItem(key);
      if (Date.now() - started < 60_000) void party.create();
    } catch { /* Création manuelle si le stockage est indisponible. */ }
  }, [openParty, initialPartyId, authUser, animeId, party.active, party.pending, party.create]);
  const partyFollowing = party.following;
  const partyFollowingRef = useRef(false);
  partyFollowingRef.current = partyFollowing;
  partyNoProgressRef.current = Boolean(partyFollowing || party.active || party.pending || openParty);
  const syncParty = party.sync;
  const changeEpisode = (href: string) => {
    if (partyFollowing || party.pending) return;
    if (!party.room) {
      const video = videoRef.current;
      const position = video && Number.isFinite(video.currentTime) ? episodeTimeOf(video.currentTime) : 0;
      if (video && position >= 5) {
        saveWatchPosition(animeId, position, episodeDurationOf(video.duration), seasonSlug, episodeNumber, playedLanguage);
      }
      const target = withLanguage(href);
      if (!openLocalEpisode(target)) router.push(target);
      return;
    }
    const label = href.split("?")[0].split("/").at(-1);
    const next = partyItemFromHref(withLanguage(href), `${title} · Épisode ${label}`, playedLanguage);
    if (!next || next.media === party.room.media) return;
    void party.action({ action: "switch", from: party.room.media, ...next });
  };
  const hlsRef = useRef<Hls | null>(null);
  const mediaLanguageRef = useRef<AnimeLanguage>(initialLanguage);
  const shellRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeApplied = useRef(false);

  /** L'autoplay muet de départ n'est appliqué qu'une fois. */
  const quietStartDone = useRef(false);
  const lastSaved = useRef(0);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  /** Temps et durée réels, hors rendu : servis à la reprise et au changement de source. */
  const liveTime = useRef(0);
  const liveDuration = useRef(0);
  /** Position à réappliquer après un changement de source (même épisode). */
  const carryPosition = useRef<number | null>(null);
  useEffect(() => {
    liveTime.current = 0;
    carryPosition.current = null;
    resumePlaying.current = null;
    playingSourceRef.current = false;
    lastSaved.current = 0;
  }, [animeId, seasonNumber, episodeNumber]);
  const [duration, setDuration] = useState(0);
  const nearEnd = duration > 0 && currentTime > 0 && duration - currentTime <= 50;
  useEffect(() => {
    if (!nearEnd || !nextHref) return;
    const href = withLanguage(nextHref);
    router.prefetch(href, { kind: PrefetchKind.FULL });
    warmWatch(href, { prepareVideo: true, maxAge: 10_000 });
  }, [nearEnd, nextHref, withLanguage, router]);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  /** Vitesse de lecture : part de la préférence du compte, modifiable ici. */
  const [speed, setSpeed] = useState(1);
  /** Amplification du volume : gain Web Audio au-delà de 100 %. */
  const [audioBoost, setAudioBoost] = useState(1);
  const audioBoostRef = useRef(1);
  const audioBoostChanged = useRef(false);
  const audioGraphRef = useRef<AudioGraph | null>(null);
  /** Réglages modifiables directement dans le menu du lecteur. */
  const [autoplayOn, setAutoplayOn] = useState(true);
  const [autoNextOn, setAutoNextOn] = useState(true);
  const [startMutedOn, setStartMutedOn] = useState(true);
  const speedRef = useRef(1);
  const speedChanged = useRef(false);
  const outputRef = useRef({ volume: 1, muted: false });
  // Une fois qu'un flux a été choisi, les réglages de démarrage du compte
  // ne doivent plus être réappliqués à chaque changement de source.
  const preserveOutput = useRef(false);
  /** Réglages du menu, lus par les événements du <video> (sans re-render). */
  const autoplayRef = useRef(true);
  const autoNextRef = useRef(true);
  const startMutedRef = useRef(true);
  autoplayRef.current = autoplayOn && !partyFollowing && !initialPartyId && !openParty;
  autoNextRef.current = autoNextOn && !party.active && !partyFollowing;
  startMutedRef.current = startMutedOn;
  const changeSpeed = (value: number) => {
    if (partyFollowing) return;
    speedChanged.current = true;
    speedRef.current = value;
    setSpeed(value);
    const video = videoRef.current;
    if (video) video.playbackRate = value;
  };
  /**
   * Chaîne d'amplification du son : <video> → gain → limiteur → sortie.
   * Elle n'est créée qu'à la demande (choix du boost ou interaction avec le
   * lecteur) pour ne jamais couper le son tant que le boost reste à 1.
   */
  const ensureAudioGraph = useCallback((): AudioGraph | null => {
    const existing = audioGraphRef.current;
    if (existing) return existing;
    const video = videoRef.current;
    if (!video) return null;
    const AudioContextCtor = window.AudioContext
      ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return null;
    try {
      const context = new AudioContextCtor();
      const source = context.createMediaElementSource(video);
      const gain = context.createGain();
      gain.gain.value = audioBoostRef.current;
      // Limiteur doux : évite la saturation numérique quand le gain dépasse 1.
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -1;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.25;
      source.connect(gain);
      gain.connect(limiter);
      limiter.connect(context.destination);
      const graph: AudioGraph = { context, source, gain, limiter };
      audioGraphRef.current = graph;
      void context.resume().catch(() => undefined);
      return graph;
    } catch {
      return null;
    }
  }, []);
  const applyAudioGain = useCallback(() => {
    const graph = audioGraphRef.current;
    if (!graph) return;
    const value = audioBoostRef.current;
    const now = graph.context.currentTime;
    try {
      graph.gain.gain.cancelScheduledValues(now);
      graph.gain.gain.setTargetAtTime(value, now, 0.015);
    } catch {
      graph.gain.gain.value = value;
    }
    if (graph.context.state === "suspended") void graph.context.resume().catch(() => undefined);
  }, []);
  /** À appeler depuis un geste utilisateur pour réveiller le boost mémorisé. */
  const resumeAudioGraph = useCallback(() => {
    if (audioBoostRef.current > 1 && !audioGraphRef.current) {
      ensureAudioGraph();
      applyAudioGain();
    }
    const graph = audioGraphRef.current;
    if (graph?.context.state === "suspended") void graph.context.resume().catch(() => undefined);
  }, [applyAudioGain, ensureAudioGraph]);
  useEffect(() => () => {
    const graph = audioGraphRef.current;
    audioGraphRef.current = null;
    if (!graph) return;
    try {
      graph.source.disconnect();
      graph.gain.disconnect();
      graph.limiter.disconnect();
      void graph.context.close();
    } catch {
      // Contexte déjà fermé ou média démonté.
    }
  }, []);
  const [autoSkipIntroOn, setAutoSkipIntroOn] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  // Panneau ouvert : l'état vit dans une ref, pas dans un `useState`. Les
  // gestionnaires du <video> sont posés une seule fois (éléments DOM stables) ;
  // avec un `useState`, ils lisaient une valeur périmée « fermé » et le clic à
  // côté du panneau mettait la lecture en pause. La ref est lue au moment du
  // clic, donc toujours à jour. Aucun rendu n'en dépend directement : c'est le
  // contenu du panneau (état du lecteur) qui change quand on l'ouvre.
  const menuOpenRef = useRef(false);
  // `menu` reste un état React : c'est lui qui monte et démonte le panneau.
  // La ref ci-dessus est la seule source de vérité pour les gestionnaires du
  // <video>, et les deux sont toujours modifiés ensemble.
  const [menu, setMenu] = useState<"settings" | null>(null);
  // Le <video> est créé une seule fois : ses gestionnaires gardent les valeurs
  // du premier rendu. Cet état doit donc être lu dans une ref, sinon un clic à
  // côté du panneau ouvert met la lecture en pause (valeur périmée « fermé »).
  const episodePanelRef = useRef(false);
  /** Le dernier clic a-t-il commencé sur l'image elle-même ? */
  const stageClickRef = useRef(false);
  const volumeOpenRef = useRef(false);
  /** Dernier tap tactile sur l'image : sert à distinguer simple et double tap. */
  const lastStageTapRef = useRef<{ at: number; side: "left" | "right" } | null>(null);
  /** Simple tap tactile en attente de confirmation (pour laisser passer un éventuel double tap). */
  const stageTapTimerRef = useRef<number | null>(null);
  const lastTouchPointerAt = useRef(0);
  const suppressStageClickUntil = useRef(0);
  const seekFlashTimer = useRef<number | null>(null);
  /**
   * Réplique affichée par notre propre calque de sous-titres.
   *
   * Pourquoi pas le rendu natif du navigateur : mesuré dans Chrome, celui-ci
   * ignore `::cue` (couleur, taille, fond, ombre — tout reste par défaut) et
   * ne peint pas la cue dans certaines conditions. On lit donc les `VTTCue`
   * de la piste active et on les dessine dans la page, où le style est maîtrisé.
   */
  const [cueText, setCueText] = useState("");
  /** Trace des sous-titres dans la console (`?debugSubs=1`). */
  const DEBUG_SUBS = typeof window !== "undefined"
    && new URLSearchParams(window.location.search).has("debugSubs");
  /** Réplique courante, en ref : écrite à chaque lecture de piste. */
  const cueTextRef = useRef("");
  /** Pistes audio annoncées par le flux HLS en cours (vide = piste unique). */
  const [hlsAudio, setHlsAudio] = useState<Array<{ name: string; lang: string }>>([]);
  /** Cadrage de l'image : le lecteur garde ses bandes noires, remplit ou couvre. */
  const [fit, setFit] = useState<"contain" | "fill" | "cover">("contain");
  const [episodePanel, setEpisodePanel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seasonSlugState, setSeasonSlugState] = useState(activeSeasonSlug);
  /** Repère visuel affiché après un double tap (±10 s). */
  const [seekFlash, setSeekFlash] = useState<{ side: "left" | "right"; delta: number } | null>(null);

  /** Reprise à la minute près — réservée aux comptes connectés. */
  const { user, setUser } = useAuth();

  /** Enregistre un réglage dans les préférences du compte (lecteur ↔ compte). */
  const updatePreferences = useCallback(async (patch: Record<string, unknown>) => {
    if (!user) return;
    const preferences = { ...user.preferences, ...patch };
    try {
      const response = await fetch("/api/compte/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences }),
      });
      const payload = (await response.json().catch(() => ({}))) as { user?: typeof user };
      if (response.ok && payload.user) setUser(payload.user);
    } catch {
      // Réglage non enregistré : le lecteur garde le choix pour cette session.
    }
  }, [user, setUser]);
  /** Personnalisation du lecteur (page Préférences). */
  const playerPrefs = user?.preferences ?? DEFAULT_PREFERENCES;
  // La vitesse choisie dans les paramètres du compte sert de départ.
  const preferredSpeed = playerPrefs.playerSpeed ?? 1;
  useEffect(() => {
    if (speedChanged.current) return;
    speedRef.current = preferredSpeed;
    setSpeed(preferredSpeed);
    if (videoRef.current) videoRef.current.playbackRate = preferredSpeed;
  }, [preferredSpeed]);
  // Le boost mémorisé s'applique dès que le lecteur a un geste utilisateur ;
  // les visiteurs non connectés le gardent en stockage local.
  const preferredAudioBoost = playerPrefs.playerAudioBoost ?? 1;
  useEffect(() => {
    if (audioBoostChanged.current) return;
    let next = preferredAudioBoost;
    if (!user) {
      try {
        const stored = Number(window.localStorage.getItem(AUDIO_BOOST_STORAGE_KEY));
        if (PLAYER_AUDIO_BOOST_LEVELS.some((level) => Math.abs(level - stored) < 0.01)) next = stored;
      } catch {
        // Stockage indisponible : on garde la préférence par défaut.
      }
    }
    audioBoostRef.current = next;
    setAudioBoost(next);
  }, [preferredAudioBoost, user]);
  useEffect(() => {
    setAutoplayOn(playerPrefs.playerAutoplay);
    setAutoNextOn(playerPrefs.playerAutoNext);
    setStartMutedOn(playerPrefs.playerStartMuted);
    setAutoSkipIntroOn(Boolean(playerPrefs.playerAutoSkipIntro));
  }, [playerPrefs.playerAutoplay, playerPrefs.playerAutoNext, playerPrefs.playerStartMuted, playerPrefs.playerAutoSkipIntro]);
  const prefsRef = useRef(playerPrefs);
  prefsRef.current = playerPrefs;
  const resumeAt = useMemo(() => {
    if (initialPartyId || !user || !user.preferences.playerResume) return 0;
    // Position lue dans la table PAR ÉPISODE : la fiche garde une seule
    // progression, que `saveEpisode` réécrit à chaque changement de langue ou
    // de source — d'où la reprise qui repartait de zéro.
    const known = positions[episodeKey(animeId, seasonSlug, episodeNumber)] ?? (legacyEpisode !== undefined ? positions[episodeKey(animeId, seasonSlug, legacyEpisode)] : undefined);
    return resumeTarget(known, known?.duration);
  }, [positions, animeId, seasonSlug, episodeNumber, legacyEpisode, user, initialPartyId]);

  // `source.url` est désormais l'URL du proxy : l'extension du CDN a disparu,
  // c'est le `type` annoncé par la source qui tranche.
  const isHls = source ? source.type === "hls" : false;

  /**
   * Repères du générique, en secondes.
   *
   * Le lecteur ne peut pas les deviner : ils dépendent de l'épisode. On les
   * mémorise par épisode au moment où l'utilisateur saute l'intro, et on s'en
   * sert la fois suivante. Par défaut (rien de connu), une ouverture de 90 s
   * et un générique de fin de 90 s, les durées les plus courantes.
   */
  const [markers, setMarkers] = useState<{ opening: number; ending: number }>({ opening: 90, ending: 90 });

  /**
   * Numéro d'épisode DANS la saison, base 1 : One Piece S23E1 (numéro TMDB
   * 1156) → 1. C'est la numérotation du secours IntroDB.app.
   */
  const fallbackEpisodeNumber = useMemo(() => {
    const position = episodes.findIndex((item) => item.number === seasonEpisodeNumber);
    return position >= 0 ? position + 1 : seasonEpisodeNumber;
  }, [episodes, seasonEpisodeNumber]);

  // TheIntroDB v4 en premier, IntroDB.app pour compléter les segments absents.
  // Les coordonnées TMDB utilisent le numéro DANS la saison (pas l'absolu).
  const runtimeSeconds = episodeRuntimeMinutes ? episodeRuntimeMinutes * 60 : null;
  // La durée TMDB suffit généralement. Si le montage réellement lu diffère
  // nettement, rechercher les repères de cette version plutôt que de l'autre.
  const markerDuration = Number.isFinite(duration) && duration > 0
    && (!runtimeSeconds || Math.abs(duration - runtimeSeconds) > 60)
    ? Math.round(duration) : runtimeSeconds;
  useEffect(() => {
    const controller = new AbortController();
    const apply = (data: Awaited<ReturnType<typeof fetchPreferredIntroSegments>>) => {
      if (controller.signal.aborted) return;
      const intro = data.intro;
      const outro = data.outro;
      setIntroRange(intro && intro.end > intro.start ? intro : null);
      setOutroRange(outro);
      introOutroRef.current = Boolean(outro);
      setMarkers({
        opening: intro?.end ?? 90,
        ending: outro?.start ?? 90,
      });
    };
    fetchPreferredIntroSegments({
      tmdbId, imdbId, isMovie, season: seasonNumber, episode: seasonEpisodeNumber,
      fallbackEpisode: fallbackEpisodeNumber,
      durationSeconds: markerDuration, signal: controller.signal, onPrimary: apply,
    }).then(apply).catch(() => undefined);
    return () => controller.abort();
  }, [tmdbId, imdbId, isMovie, seasonNumber, seasonEpisodeNumber, fallbackEpisodeNumber, markerDuration]);

  // Les repères arrivent APRÈS la vidéo : sans ce rappel, le bouton « Épisode
  // suivant » attendait le `timeupdate` suivant, parfois la mauvaise minute.
  useEffect(() => {
    refreshMarkersRef.current();
  }, [markers.opening, markers.ending]);

  /** Bouton « Épisode suivant » : visible sur la fin de l'épisode. */
  const [showNextEpisode, setShowNextEpisode] = useState(false);
  /**
   * Bouton « Passer l'intro » : visible pendant l'ouverture, jusqu'à sa fin.
   * Les bornes viennent d'IntroDB (`intro.start` / `intro.end`) ; sans données,
   * l'ouverture par défaut (90 s) ne le déclenche pas.
   */
  const [introRange, setIntroRange] = useState<{ start: number; end: number } | null>(null);
  /** Bornes du générique de fin (repère bleu sur la barre de progression). */
  const [outroRange, setOutroRange] = useState<{ start: number; end: number | null } | null>(null);
  const progressSegments = useMemo(() => {
    const list: Array<{ start: number; end: number; color: string }> = [];
    if (introRange) list.push({ ...introRange, color: "#ffffff" });
    if (outroRange) {
      const end = Math.min(outroRange.end ?? duration, duration || Infinity);
      if (end > outroRange.start) list.push({ start: outroRange.start, end, color: "#ffffff" });
    }
    return list;
  }, [introRange, outroRange, duration]);
  /**
   * Position lue à chaque image, et état du bouton « Passer l'intro ».
   *
   * `currentTime` (état) n'avance que sur `timeupdate`, quatre fois par
   * seconde : le bouton apparaissait en retard, disparaissait trop tôt, ou
   * jamais quand la fenêtre d'ouverture était courte. La boucle d'affichage
   * des sous-titres tourne à chaque image : c'est elle qui met à jour ces deux
   * valeurs, et React ne rend que lorsque l'état du bouton change.
   */
  const introLiveRef = useRef(0);
  const introVisibleRef = useRef(false);
  const autoIntroSkippedRef = useRef(false);
  const [introVisible, setIntroVisible] = useState(false);
  const introRangeLiveRef = useRef<{ start: number; end: number } | null>(null);
  introRangeLiveRef.current = introRange && (!duration || introRange.end <= duration) ? introRange : null;
  const syncIntroButton = (time: number) => {
    introLiveRef.current = time;
    const range = introRangeLiveRef.current;
    // « Passer le générique » : saute l'ouverture une fois par épisode, dès
    // que sa position est connue et que la lecture entre dedans.
    if (
      range
      && prefsRef.current.playerAutoSkipIntro
      && !autoIntroSkippedRef.current
      && !partyFollowingRef.current
      && time >= range.start
      && time < range.end
    ) {
      const video = videoRef.current;
      if (video && Number.isFinite(video.duration) && range.end < episodeDurationOf(video.duration) - 1) {
        autoIntroSkippedRef.current = true;
        video.currentTime = clipRef.current.start + range.end + 0.5;
        introVisibleRef.current = false;
        setIntroVisible(false);
        return;
      }
    }
    const visible = Boolean(range && time >= range.start && time < range.end);
    if (visible === introVisibleRef.current) return;
    introVisibleRef.current = visible;
    setIntroVisible(visible);
  };
  /** `true` dès qu'IntroDB a donné la vraie position du générique de fin. */
  const introOutroRef = useRef(false);
  /**
   * `refreshMarkers` vit dans l'effet des événements vidéo : la ref permet aux
   * boutons de le déclencher sans recâbler tous les écouteurs.
   */
  const refreshMarkersRef = useRef<() => void>(() => undefined);
  /** Derniers repères connus, lus hors des effets. */
  const markersRef = useRef(markers);
  markersRef.current = markers;

  const subtitleOptions = useMemo(() => source?.tracks?.subtitles?.filter(
    option => audioCode(option.language, option.label) === "fr"
  ) ?? [], [source?.tracks?.subtitles]);
  // En VOSTFR, les sous-titres français sont activés automatiquement et ne
  // sont plus proposés dans les réglages du lecteur.
  const selectedSubtitle = source?.language === "vostfr" ? subtitleOptions[0] : undefined;
  const subtitlesOn = !!selectedSubtitle;
  const [finishing, setFinishing] = useState(false);
  const audioLanguageCodes = hlsAudio.length
    ? hlsAudio.map((track) => track.lang)
    : source?.tracks?.audioLanguages ?? [];
  const selectedAudio = audioIndex(audioLanguageCodes, source?.language ?? requestedLanguage, source?.originalLanguage);
  const wantedAudioIndex = selectedAudio < 0 ? null : selectedAudio;

  const rememberPlayback = useCallback(() => {
    const video = videoRef.current;
    capturePlayerFrame(video, glassFrameRef);
    if (carryPosition.current === null && video && video.readyState >= 1) {
      outputRef.current = { volume: video.volume, muted: video.muted };
    }
    preserveOutput.current = true;
    const position = carryPosition.current ?? (video && video.readyState >= 1 ? episodeTimeOf(video.currentTime) : liveTime.current);
    if (Number.isFinite(position) && position >= 0) carryPosition.current = position;
  }, []);

  const handleStreamError = useCallback((wrongAudio = false, codes: string[] = [], incompleteDuration?: number) => {
    if (!source) return;
    if (incompleteDuration !== undefined) {
      const badMedia = source.masterUrl ?? source.proxyUrl;
      if (rejectedDurations.current.has(badMedia)) return;
      rejectedDurations.current.add(badMedia);
      // Toutes les versions de ce même fichier sont incomplètes, même en VO.
      const keep = (item: StreamItem) => (item.masterUrl ?? item.proxyUrl) !== badMedia;
      const key = streamCacheKey(animeId, seasonNumber, seasonEpisodeNumber);
      const cached = recentStreams.get(key);
      if (cached) {
        const valid = cached.streams.filter(keep);
        if (valid.length) recentStreams.set(key, { ...cached, streams: valid, startup: cached.startup.filter(keep) });
        else recentStreams.delete(key);
      }
      const remaining = streams.filter(keep);
      // Ne pas mémoriser les secondes de l'extrait ni le considérer terminé.
      carryPosition.current ??= Math.max(0, liveTime.current || resumeAt);
      setShowNextEpisode(false);
      setStreams(remaining);
      const next = remaining.findIndex(item => item.language === source.language);
      setIndex(next >= 0 ? next : 0);
      setNotice(`Source incomplète (${Math.round(incompleteDuration)} s), recherche d’un épisode complet…`);
      if (remaining.length) {
        setStatus("ready");
        setBuffering(true);
      } else if (!retryUsed.current) {
        retryUsed.current = true;
        recoveryLanguage.current = null;
        setStatus("loading");
        setAttempt(value => value + 1);
      } else {
        setStatus("error");
        setBuffering(false);
      }
      return;
    }
    rememberPlayback();
    const language = source.language;
    if (wrongAudio && codes.length) {
      const detected = classifyVersion(language, codes, {
        originalLanguage: source.originalLanguage,
        frenchSubtitles: source.tracks?.subtitles?.some(track => audioCode(track.language, track.label) === "fr"),
      });
      if (!detected) corrections.current.set(language + source.proxyUrl, null);
      if (detected && detected !== language) {
        const corrected: StreamItem = { ...source, language: detected, languageLabel: detected.toUpperCase(),
          tracks: { ...source.tracks, audioLanguages: codes } };
        corrections.current.set(language + source.proxyUrl, corrected);
        const correctedList = streams.map((item, i) => i === index ? corrected : item);
        const alternative = correctedList.findIndex((item, i) => i > index && item.language === language);
        setStreams(correctedList);
        setIndex(alternative >= 0 ? alternative : index);
        setMediaReload(value => value + 1);
        setNotice(alternative >= 0
          ? `Flux reclassé en ${detected.toUpperCase()}, essai d’une autre source ${language.toUpperCase()}…`
          : `Audio détecté : ${detected.toUpperCase()} (et non ${language.toUpperCase()}).`);
        return;
      }
    }
    const next = streams.findIndex((item, i) => i > index && item.language === language);
    if (next >= 0) {
      if (wrongAudio) setStreams(list => list.filter((_, i) => i !== index));
      setIndex(wrongAudio ? next - 1 : next);
      setNotice("Source indisponible, passage à la suivante…");
      return;
    }
    // Toutes les sources de la langue en cours ont échoué : essayer l'autre
    // langue si elle est déjà dans la liste (VF → VOSTFR, ou l'inverse).
    const otherLanguage: AnimeLanguage = (["vf", "vostfr", "vo"] as AnimeLanguage[]).find(value => value !== language && streams.some(item => item.language === value)) ?? (language === "vf" ? "vostfr" : "vf");
    if (!fallbackTried.current) {
      const otherIndex = streams.findIndex((item) => item.language === otherLanguage);
      if (otherIndex >= 0) {
        fallbackTried.current = true;
        const target = wrongAudio && otherIndex > index ? otherIndex - 1 : otherIndex;
        if (wrongAudio) setStreams(list => list.filter((_, i) => i !== index));
        setIndex(target);
        setNotice(`Aucune source ${language.toUpperCase()} ne fonctionne, passage en ${otherLanguage.toUpperCase()}…`);
        return;
      }
      // L'autre langue n'est pas encore connue : relancer la recherche dans
      // cette langue, une seule fois, pour ne pas boucler sur une source morte.
      if (language === requestedLanguage) {
        fallbackTried.current = true;
        recoveryLanguage.current = otherLanguage;
        setNotice(`Aucune source ${language.toUpperCase()} ne fonctionne, recherche en ${otherLanguage.toUpperCase()}…`);
        setAttempt(current => current + 1);
        return;
      }
    }
    recoveryLanguage.current = language;
    if (!retryUsed.current) {
      retryUsed.current = true;
      setAttempt(current => current + 1);
      return;
    }
    setStreams([]);
    setIndex(0);
    setStatus("error");
    setBuffering(false);
    setNotice(null);
  }, [index, streams, source, rememberPlayback, requestedLanguage, animeId, seasonNumber, seasonEpisodeNumber, resumeAt]);
  const failCurrent = useRef(handleStreamError);
  useEffect(() => { failCurrent.current = handleStreamError; }, [handleStreamError]);

  // Mise en place du flux (HLS via hls.js, sinon lecture native).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !source) return;
    mediaLanguageRef.current = source.language;
    let destroyed = false;
    let failed = false;
    let lastProgress = Date.now();
    let position = video.currentTime;
    let wantsPlay = resumePlaying.current ?? autoplayRef.current;
    const shouldPlay = wantsPlay;
    const fail = (wrongAudio = false, codes: string[] = [], incompleteDuration?: number) => {
      if (destroyed || failed || (video.ended && incompleteDuration === undefined)) return;
      failed = true;
      resumePlaying.current = wantsPlay;
      failCurrent.current(wrongAudio, codes, incompleteDuration);
    };
    const verifyDuration = (duration: number) => {
      if (!Number.isFinite(duration) || duration <= 0) return false;
      if (!isIncompleteDuration(duration, source.expectedDurationSeconds ?? runtimeSeconds, source.startAt, source.clipDuration)) return false;
      fail(false, [], episodeDurationOf(duration));
      video.pause();
      return true;
    };
    const checkNativeDuration = () => {
      if (video.readyState >= 1 && (!isHls || !hlsRef.current)) verifyDuration(video.duration);
    };
    video.addEventListener("loadedmetadata", checkNativeDuration);
    video.addEventListener("durationchange", checkNativeDuration);
    const verifyPicture = () => {
      if (video.readyState >= 2 && !video.videoWidth && !video.videoHeight) fail();
    };
    video.addEventListener("playing", verifyPicture);
    const onPlay = () => { wantsPlay = true; lastProgress = Date.now(); };
    const onPause = () => { if (!video.error && !failed) wantsPlay = false; };
    const onError = () => { if (video.error) fail(); };
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("error", onError);
    // Certaines sources cessent de répondre sans émettre d'erreur fatale.
    const watchdog = window.setInterval(() => {
      if (video.currentTime !== position || video.ended || !navigator.onLine ||
          (video.paused && video.readyState >= 1 && !wantsPlay)) {
        position = video.currentTime;
        lastProgress = Date.now();
      // Le premier fragment d'un film 1080p peut peser ~20 Mo : relayé par
      // Render, il met parfois plus de 15 s à arriver (le disque/CPU local est
      // plus rapide). On laisse au tampon initial le temps de se remplir,
      // sinon le lecteur abandonnait une source parfaitement jouable.
      } else if (Date.now() - lastProgress >= 45000) fail();
    }, 1000);
    const cleanup = () => {
      destroyed = true;
      window.clearInterval(watchdog);
      video.removeEventListener("loadedmetadata", checkNativeDuration);
      video.removeEventListener("durationchange", checkNativeDuration);
      video.removeEventListener("playing", verifyPicture);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("error", onError);
    };
    const applyOutput = () => {
      if (preserveOutput.current) {
        video.volume = outputRef.current.volume;
        video.muted = outputRef.current.muted;
      } else {
        video.muted = startMutedRef.current;
        outputRef.current = { volume: video.volume, muted: video.muted };
      }
      video.playbackRate = speedRef.current;
      applyAudioGain();
    };
    const play = () => {
      if (!shouldPlay || destroyed || failed) return;
      void video.play().then(() => {
        if (destroyed || failed) return;
        if (!quietStartDone.current) {
          quietStartDone.current = true;
          if (!preserveOutput.current && startMutedRef.current) video.muted = false;
        }
      }).catch((error) => {
        if (error?.name === "NotAllowedError") wantsPlay = false;
        else if (error?.name !== "AbortError") fail();
      });
    };
    setError(null);
    setBuffering(true);
    resumeApplied.current = false;
    // Nouvelle source : les pistes précédentes ne valent plus rien.
    setHlsAudio([]);
    setFinishing(false);
    cueTextRef.current = "";
    setCueText("");
    // Safari et certains navigateurs mobiles lisent le HLS sans MediaSource.
    const nativeTracks = (video as HTMLVideoElement & {
      audioTracks?: ArrayLike<{ language: string; label: string; enabled: boolean }> & EventTarget;
    }).audioTracks;
    const selectNativeAudio = () => {
      if (!nativeTracks?.length) return;
      const tracks = Array.from(nativeTracks);
      const codes = tracks.map(track => audioCode(track.language, track.label));
      const wanted = audioIndex(codes, mediaLanguageRef.current, source.originalLanguage);
      if (wanted >= 0) tracks.forEach((track, i) => { track.enabled = i === wanted; });
      else if (video.readyState >= 1 && (
        audioContradictsVersion(codes, mediaLanguageRef.current, source.originalLanguage)
      )) fail(true, codes);
    };
    const nativePlayback = () => {
      if (destroyed || failed) return;
      if (isHls && !video.canPlayType("application/vnd.apple.mpegurl")) return fail();
      video.addEventListener("loadedmetadata", selectNativeAudio);
      nativeTracks?.addEventListener("addtrack", selectNativeAudio);
      video.src = source.masterUrl ?? source.proxyUrl;
      applyOutput();
      play();
    };
    const cleanupNative = () => {
      video.removeEventListener("loadedmetadata", selectNativeAudio);
      nativeTracks?.removeEventListener("addtrack", selectNativeAudio);
      video.removeAttribute("src");
      video.load();
    };
    if (isHls) {
      import("hls.js")
        .then(({ default: HlsLib }) => {
          if (destroyed) return;
          if (!HlsLib.isSupported()) return nativePlayback();
          const startupPosition = clipRef.current.start + (carryPosition.current ?? resumeAt ?? 0);
          const hls = new HlsLib({
            enableWorker: true,
            autoStartLoad: false,
            audioPreference: source.language === "vf" ? { lang: "fr" } : source.originalLanguage ? { lang: source.originalLanguage } : undefined,
            loader: preparedHlsLoader(HlsLib),
            startPosition: startupPosition,
            // Une piste VTT directe est chargée par le menu des sous-titres.
            enableWebVTT: !source.tracks?.directWebVtt,
            backBufferLength: 90,
            // Évite de recharger depuis le début sur un simple ralentissement réseau
            maxBufferLength: 60,
            maxMaxBufferLength: 120,
            maxBufferSize: 60 * 1000 * 1000,
            maxBufferHole: 0.5,
            // Tolérance avant de considérer l'erreur comme fatale. Un fragment
            // 1080p relayé depuis un hébergement distant peut dépasser 30 s.
            fragLoadingTimeOut: 60000,
            manifestLoadingTimeOut: 30000,
            levelLoadingTimeOut: 30000,
            // Ne pas abandonner au premier trou de buffer
            appendErrorMaxRetry: 3,
          });
          hlsRef.current = hls;
          // Le master déclare les pistes audio (VF + japonais dans un même
          // fichier) : on le charge quand le provider en donne un, sinon la
          // playlist de segments jouée directement.
          // `masterUrl` arrive DÉJÀ sous forme d'URL de proxy (en-têtes de la
          // source inclus, encodés) : on la charge telle quelle, sans rien
          // reconstruire — sinon les en-têtes de la source seraient perdus.
          const playable = source.masterUrl ?? source.proxyUrl;
          // Pistes audio du manifeste (Vidzy en déclare parfois plusieurs).
          hls.on(HlsLib.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
            const tracks = (data.audioTracks ?? []).map((track, position) => ({
              name: track.name || track.lang || `Piste ${position + 1}`,
              lang: audioCode(track.lang, track.name),
            }));
            if (destroyed || failed || hlsRef.current !== hls) return;
            const { codes, incompatible } = selectHlsAudio(hls, mediaLanguageRef.current, source.originalLanguage);
            if (incompatible) {
              fail(true, codes);
              return;
            }
            setHlsAudio(tracks.length > 1 ? tracks : []);
          });
          hls.on(HlsLib.Events.MANIFEST_PARSED, () => {
            if (destroyed || failed) return;
            // hls.js démarre sur la piste par défaut (souvent le japonais) :
            // on applique tout de suite la langue demandée, sans attendre
            // l'effet qui dépend du re-rendu.
            try {
              const { codes, incompatible } = selectHlsAudio(hls, mediaLanguageRef.current, source.originalLanguage, true);
              if (incompatible) return fail(true, codes);
            } catch {
              // Pas de pistes multiples : rien à faire.
            }
            // Démarrer comme pendant le préchargement, après le choix de
            // la piste audio, pour réutiliser les mêmes fragments.
            hls.startLoad(startupPosition);
            // Les pistes texte du manifeste sont désactivées ; celles du
            // provider (`data-player-subs`) restent gérées par l'effet des
            // sous-titres, sinon elles étaient éteintes juste après.
            if (video.textTracks) {
              for (const track of Array.from(video.textTracks)) {
                if (track.kind !== "subtitles" && track.kind !== "captions") continue;
                track.mode = "disabled";
              }
            }
            // Muet au départ seulement si la préférence le demande (sinon le
            // navigateur peut refuser l'autoplay : le ▶ central reste là).
            applyOutput();
            play();
          });
          hls.on(HlsLib.Events.LEVEL_LOADED, (_event, data) => {
            if (!data.details.live) verifyDuration(data.details.totalduration);
          });
          hls.on(HlsLib.Events.ERROR, (_event, data) => {
            if (data.fatal) fail();
          });
          // Installer les écouteurs avant toute lecture, même si le manifeste est préchargé.
          hls.attachMedia(video);
          hls.loadSource(playable);
        })
        .catch(() => {
          if (destroyed) return;
          hlsRef.current?.destroy();
          hlsRef.current = null;
          nativePlayback();
        });
      return () => {
        cleanup();
        if (!hlsRef.current) cleanupNative();
        hlsRef.current?.destroy();
        hlsRef.current = null;
      };
    }

    nativePlayback();
    return () => {
      cleanup();
      cleanupNative();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.proxyUrl, source?.masterUrl, isHls, mediaReload]);

  // Piste audio choisie : on la réapplique dès qu'elle change, qu'un nouveau
  // manifeste arrive (hls.js repart sur la piste par défaut sinon) ou que le
  // choix est fait après le chargement du flux.
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls) return;
    const select = () => {
      try {
        selectHlsAudio(hls, mediaLanguageRef.current, source?.originalLanguage);
      } catch {
        // Piste absente du flux courant : on garde la piste par défaut.
      }
    };
    select();
    hls.on("hlsAudioTracksUpdated" as never, select as never);
    // hls.js revient à la piste par défaut (le japonais) quand on entre en
    // plein écran ou après un saut : on réapplique à chaque fois, sinon la VF
    // choisie dans le compte repassait en japonais en cours de lecture.
    const enforce = () => select();
    hls.on("hlsAudioTrackSwitched" as never, enforce as never);
    videoRef.current?.addEventListener("enterpictureinpicture", enforce);
    return () => {
      hls.off("hlsAudioTracksUpdated" as never, select as never);
      hls.off("hlsAudioTrackSwitched" as never, enforce as never);
      videoRef.current?.removeEventListener("enterpictureinpicture", enforce);
    };
  }, [wantedAudioIndex, source?.proxyUrl, source?.masterUrl, mediaReload, hlsAudio.length]);

  // Ne charger que la piste choisie. Le calque du lecteur assure le rendu.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    cueTextRef.current = "";
    setCueText("");
    const element = selectedSubtitle ? document.createElement("track") : null;
    if (element && selectedSubtitle) {
      element.kind = "subtitles";
      element.label = selectedSubtitle.label;
      element.srclang = selectedSubtitle.language.slice(0, 3);
      element.src = selectedSubtitle.url;
      element.dataset.playerSubs = "1";
      const unavailable = () => {
        if (!element.isConnected) return;
        setNotice("Impossible de charger les sous-titres.");
      };
      element.onerror = unavailable;
      element.onload = () => { if (!element.track.cues?.length) unavailable(); };
      video.appendChild(element);
    }
    const apply = () => {
      for (const track of Array.from(video.textTracks)) {
        if (track.kind !== "subtitles" && track.kind !== "captions") continue;
        const mode = track === element?.track ? "hidden" : "disabled";
        if (track.mode !== mode) track.mode = mode;
      }
    };
    apply();
    video.textTracks.addEventListener("addtrack", apply);
    video.textTracks.addEventListener("change", apply);
    return () => {
      video.textTracks.removeEventListener("addtrack", apply);
      video.textTracks.removeEventListener("change", apply);
      element?.remove();
    };
  }, [selectedSubtitle, source?.proxyUrl, mediaEpoch]);

  // Lecture des répliques de la piste active → calque de sous-titres.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let frame = 0;
    /** Compteur de boucles : distingue « pas d'appel » de « rien à afficher ». */
    let ticks = 0;
    const read = () => {
      ticks += 1;
      const episodeNow = episodeTimeOf(video.currentTime);
      introLiveRef.current = episodeNow;
      syncIntroButton(episodeNow);
      const active = video.querySelector<HTMLTrackElement>("track[data-player-subs]")?.track;
      // En mode "hidden", le navigateur NE met PAS à jour `activeCues` :
      // on filtre nous-mêmes les cues selon le temps courant.
      // `cues` est `undefined` tant que le .vtt n'est pas chargé (et lève
      // une TypeError qui faisait tomber tout le lecteur).
      // Une piste `hidden` doit encore charger son fichier : `cues` peut être
      // vide alors que le VTT arrive. On le signale une fois, pour distinguer
      // « fichier vide » de « fichier jamais chargé ».
      const allCues = active && active.cues
        ? Array.from(active.cues) as Array<{ startTime: number; endTime: number; text?: string }>
        : [];
      const now = video.currentTime;
      const cues = allCues.filter((cue) => cue.startTime <= now && cue.endTime > now);
      const next = cues.map((cue) => (cue.text ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
      if (DEBUG_SUBS && (ticks % 40 === 0 || cues.length > 0)) console.log("[subs] lu", now.toFixed(1), "vidéo", video.currentTime.toFixed(1), "dans", cues.length, "ref", JSON.stringify(cueTextRef.current.slice(0, 12)));
      // Comparaison avec la RÉF, jamais avec l'état : la closure de l'intervalle
      // garde un état périmé, et `current === next` renvoyait toujours l'ancien
      // texte, c'est-à-dire rien.
      if (cueTextRef.current === next) return;
      cueTextRef.current = next;
      setCueText(next);
      if (DEBUG_SUBS) console.log("[subs] affiche", now.toFixed(1), JSON.stringify(next.slice(0, 30)));
      // Trace de diagnostic (`?debugSubs=1`) : sans elle, impossible de dire
      // depuis l'extérieur si le calque est vide parce qu'aucune réplique ne
      // couvre l'instant ou parce que la boucle ne tourne pas.
      if (DEBUG_SUBS) console.log("[subs] cue", now.toFixed(1), JSON.stringify(next.slice(0, 40)));
    };
    // Boucle d'affichage : `requestAnimationFrame` plutôt que `setTimeout`.
    // Mesuré dans Chrome : une boucle de `setTimeout` ne tourne pas (ou très
    // lentement) quand l'onglet est en arrière-plan ou en lecture sans focus,
    // et le calque restait vide alors que les répliques étaient chargées —
    // l'événement `timeupdate`, lui, n'arrive que 4 fois par seconde.
    let stopped = false;
    const loop = () => {
      if (stopped) return;
      // Un sous-titre mal formé ne doit pas arrêter la boucle : sans ce
      // garde-fou, une seule exception laissait le calque vide pour de bon.
      try {
        read();
      } catch (error) {
        if (DEBUG_SUBS) console.log("[subs] erreur", String(error));
      }
      frame = window.requestAnimationFrame(loop);
    };
    // Deux moteurs, pour ne dépendre d'aucun des deux : `requestAnimationFrame`
    // (fluide quand la page est visible) ET un intervalle de 100 ms (qui tourne
    // aussi en arrière-plan et en lecture sans focus). Mesuré : la seule boucle
    // d'animation laissait le calque vide quand la page n'était pas au premier
    // plan, ce qui est le cas d'un onglet de lecteur ouvert à côté.
    let interval = 0;
    if (DEBUG_SUBS) console.log("[subs] boucle", subtitlesOn ? "active" : "inactive", "pistes", video.textTracks.length);
    if (subtitlesOn) {
      read();
      loop();
      interval = window.setInterval(read, 100);
    } else setCueText("");
    video.addEventListener("timeupdate", read);
    video.addEventListener("seeked", read);
    return () => {
      stopped = true;
      window.clearInterval(interval);
      window.cancelAnimationFrame(frame);
      window.clearTimeout(frame);
      video.removeEventListener("timeupdate", read);
      video.removeEventListener("seeked", read);
    };
  }, [subtitlesOn, selectedSubtitle, source?.proxyUrl, mediaEpoch]);

  // Événements de la balise vidéo.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let finished = false;

    const incomplete = () => isIncompleteDuration(video.duration, source?.expectedDurationSeconds ?? runtimeSeconds, clipRef.current.start, clipRef.current.duration);
    /** Enregistre la position relative à l'épisode (et non au fichier groupé). */
    const saveCurrentPosition = () => {
      if (incomplete()) return;
      if (!Number.isFinite(video.currentTime)) return;
      const position = episodeTimeOf(video.currentTime);
      if (position >= 5) {
        saveWatchPosition(animeId, position, episodeDurationOf(video.duration), seasonSlug, episodeNumber, playedLanguage);
      }
    };

    const finishEpisode = () => {
      if (finished) return;
      finished = true;
      if (incomplete()) {
        failCurrent.current(false, [], episodeDurationOf(video.duration));
        return;
      }
      const duration = episodeDurationOf(video.duration || 0);
      if (Number.isFinite(duration) && duration > 0) {
        saveWatchPosition(animeId, duration, duration, seasonSlug, episodeNumber, playedLanguage);
      }
      // Fin de l'épisode : le bouton « Épisode suivant » reste à l'écran, et la
      // bascule automatique n'a lieu que si elle est activée.
      setShowNextEpisode(Boolean(nextHref));
      if (nextHref && autoNextRef.current) {
        const target = withLanguage(nextHref);
        if (party.room || !openLocalEpisode(target)) router.push(target);
      }
    };

    const onLoaded = () => {
      if (incomplete()) return;
      const clip = clipRef.current;
      const episodeDuration = episodeDurationOf(video.duration || 0);
      setDuration(episodeDuration);
      liveDuration.current = episodeDuration;
      setFinishing(true);
      if (video.readyState >= 3 || (video.paused && !autoplayRef.current)) setBuffering(false);
      // Une source qui recharge remet la vitesse à 1 : on la rétablit.
      if (Math.abs(video.playbackRate - speedRef.current) > 0.01) video.playbackRate = speedRef.current;
      if (preserveOutput.current && carryPosition.current !== null) {
        video.volume = outputRef.current.volume;
        video.muted = outputRef.current.muted;
      }
      const carried = carryPosition.current;
      const wanted = carried ?? (resumeApplied.current ? 0 : resumeAt);
      const needsStart = carried !== null || wanted > 0 || clip.start > 0;
      if ((!resumeApplied.current || carried !== null) && needsStart && video.duration > 0
          && (carried !== null || wanted < episodeDuration - 10 || clip.start > 0)) {
        const relative = Math.min(wanted, Math.max(0, episodeDuration - 0.4));
        const target = Math.min(clip.start + relative, Math.max(0, video.duration - 0.4));
        if (Math.abs(video.currentTime - target) > 0.02) video.currentTime = target;
        liveTime.current = Math.max(0, video.currentTime - clip.start);
        resumeApplied.current = true;
        carryPosition.current = null;
      }
    };
    const onTime = () => {
      if (!video.readyState || video.error || video.seeking || carryPosition.current !== null || incomplete()) return;
      const clip = clipRef.current;
      const position = episodeTimeOf(video.currentTime);
      const episodeDuration = episodeDurationOf(video.duration || 0);
      setCurrentTime(position);
      liveTime.current = position;
      liveDuration.current = episodeDuration;
      refreshMarkers();
      // Position mémorisée toutes les 15 s, jamais à chaque image, et seulement
      // une fois quelques secondes réellement lues.
      if (position >= 5 && Math.abs(position - lastSaved.current) >= 15) {
        lastSaved.current = position;
        // Langue et épisode explicites : la position est rangée par épisode,
        // jamais dans l'entrée de fiche que le changement de langue réécrit.
        saveWatchPosition(animeId, position, episodeDuration, seasonSlug, episodeNumber, playedLanguage);
      }
      // Fichier groupé : l'épisode se termine avant la fin réelle du média.
      if (clip.duration && position >= episodeDuration - 0.15 && !finished) {
        try { video.pause(); } catch { /* média déjà démonté */ }
        finishEpisode();
      }
    };
    const onPlay = () => { playingSourceRef.current = true; setPlaying(true); finished = false; };
    const onPause = () => {
      setPlaying(false);
      // Quitter en pause est le cas le plus fréquent : on enregistre la
      // position exacte ici, sans attendre le cycle des 15 s.
      if (carryPosition.current === null) saveCurrentPosition();
    };
    // Dernière chance : page fermée, onglet changé, application quittée.
    const onHistoryNavigation = () => { saveCurrentPosition(); };
    const onHide = () => {
      if (document.visibilityState === "hidden") saveCurrentPosition();
    };
    const onWaiting = () => { setFinishing(video.readyState >= 1); setBuffering(true); };
    const onCanPlay = () => setBuffering(false);
    const onPlaying = () => {
      setBuffering(false);
      performance.mark("cornflix:playing");
    };
    const onVolume = () => {
      // Ne pas mémoriser les valeurs temporaires d'un média en train d'être démonté.
      if (carryPosition.current !== null) return;
      outputRef.current = { volume: video.volume, muted: video.muted };
      setVolume(video.volume);
      setMuted(video.muted);
    };
    const onEnded = () => { finishEpisode(); };
    /**
     * Position dans l'épisode → quels boutons afficher.
     *
     * L'ouverture va de 5 s (on ne propose pas de sauter le tout début, souvent
     * un rappel) jusqu'au repère d'intro. Le bouton « Épisode suivant »
     * apparaît au début du générique de fin quand IntroDB le connaît ; sinon,
     * il apparaît une minute avant la fin de l'épisode. Il reste disponible
     * jusqu'à la fin.
     */
    const refreshMarkers = () => {
      const video = videoRef.current;
      const episodeDuration = video && Number.isFinite(video.duration) ? episodeDurationOf(video.duration) : 0;
      if (!video || !Number.isFinite(video.duration) || episodeDuration < 120) return;
      const endingAt = introOutroRef.current
        ? markers.ending
        : episodeDuration - NEXT_EPISODE_REMAINING_S;
      setShowNextEpisode(Boolean(nextHref) && episodeTimeOf(video.currentTime) >= endingAt);
    };
    refreshMarkersRef.current = refreshMarkers;

    const onDuration = () => { if (!resumeApplied.current && carryPosition.current !== null && video.readyState) onLoaded(); };
    video.addEventListener("durationchange", onDuration);
    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("timeupdate", onTime);
    // Un saut dans la barre de progression ne déclenche pas `timeupdate` assez
    // vite : sans `seeked`, les boutons n'apparaissaient qu'à la lecture suivante.
    video.addEventListener("seeked", refreshMarkers);
    video.addEventListener("durationchange", refreshMarkers);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("popstate", onHistoryNavigation);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("volumechange", onVolume);
    video.addEventListener("ended", onEnded);
    return () => {
      video.removeEventListener("durationchange", onDuration);
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("timeupdate", onTime);
    video.removeEventListener("seeked", refreshMarkers);
    video.removeEventListener("durationchange", refreshMarkers);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("waiting", onWaiting);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("popstate", onHistoryNavigation);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("volumechange", onVolume);
      video.removeEventListener("ended", onEnded);
    };
  }, [animeId, resumeAt, saveWatchPosition, nextHref, withLanguage, markers, refreshMarkersRef, seasonSlug, episodeNumber, playedLanguage, openLocalEpisode, router, party.room, runtimeSeconds, source?.expectedDurationSeconds]);

  /* ------------------------- intro et fin d'épisode ------------------------ */
  /**
   * Repères mémorisés pour cet épisode.
   *
   * `localStorage` et non le compte : ce sont des données de confort, un
   * utilisateur non connecté doit en profiter aussi, et rien ne casse si le
   * stockage est vide.
   */
  const markerKey = `av.markers.${animeId}.${seasonSlug}.${episodeNumber}`;
  useEffect(() => {
    introOutroRef.current = false;
    autoIntroSkippedRef.current = false;
    try {
      const raw = window.localStorage.getItem(markerKey);
      if (!raw) {
        setMarkers({ opening: 90, ending: 90 });
        return;
      }
      const parsed = JSON.parse(raw) as { opening?: number; ending?: number };
      setMarkers({
        opening: Number(parsed.opening) > 0 ? Number(parsed.opening) : 90,
        ending: Number(parsed.ending) > 0 ? Number(parsed.ending) : 90,
      });
    } catch {
      setMarkers({ opening: 90, ending: 90 });
    }
  }, [markerKey]);

  /* ----------------------------- commandes ----------------------------- */
  const togglePlay = useCallback(() => {
    if (partyFollowing) { syncParty(true); return; }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      resumeAudioGraph();
      video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }, [partyFollowing, syncParty, resumeAudioGraph]);

  /**
   * Lecture/pause depuis un clic DANS l'image (grand bouton central, clic sur
   * la vidéo) : si un panneau est ouvert, le clic sert d'abord à le refermer.
   * Le grand bouton central couvre tout le centre de l'écran ; sans ça,
   * cliquer à côté du panneau des paramètres mettait la lecture en pause.
   */
  const closePanels = useCallback(() => {
    if (!(menuOpenRef.current || episodePanelRef.current || volumeOpenRef.current)) return false;
    menuOpenRef.current = false;
    episodePanelRef.current = false;
    volumeOpenRef.current = false;
    setMenu(null);
    setEpisodePanel(false);
    return true;
  }, []);

  const togglePlayFromStage = useCallback(() => {
    // Au second tap d'un double tap tactile, on ignore le clic synthétique.
    if (suppressStageClickUntil.current > Date.now()) return;
    // Clic commencé hors de l'image (bouton du lecteur qui vient de disparaître
    // sous le curseur) : on ne fait rien.
    if (!stageClickRef.current) return;
    if (closePanels()) return;
    togglePlay();
  }, [closePanels, togglePlay]);

  /** Le grand bouton central : il a son propre clic, toujours lecture/pause. */
  const togglePlayFromCenter = useCallback(() => {
    if (closePanels()) return;
    togglePlay();
  }, [closePanels, togglePlay]);

  /** Va à une position précise (bouton « Passer l'intro »). */
  const seekTo = useCallback((position: number) => {
    if (partyFollowing) return;
    const video = videoRef.current;
    if (!video) return;
    const clip = clipRef.current;
    const duration = clip.duration ?? video.duration ?? position;
    const target = Math.max(0, Math.min(Math.max(0, duration - 0.4), position));
    video.currentTime = clip.start + target;
    setCurrentTime(target);
  }, [partyFollowing]);

  const seekBy = useCallback((delta: number) => {
    if (partyFollowing) return;
    const video = videoRef.current;
    if (!video) return;
    const clip = clipRef.current;
    const duration = clip.duration ?? video.duration ?? 0;
    const current = Math.max(0, video.currentTime - clip.start);
    const target = Math.max(0, Math.min(Math.max(0, duration - 0.4), current + delta));
    video.currentTime = clip.start + target;
    setCurrentTime(target);
  }, [partyFollowing]);

  const flashSeek = useCallback((side: "left" | "right", delta: number) => {
    setSeekFlash({ side, delta });
    if (seekFlashTimer.current !== null) window.clearTimeout(seekFlashTimer.current);
    seekFlashTimer.current = window.setTimeout(() => {
      seekFlashTimer.current = null;
      setSeekFlash(null);
    }, 700);
  }, []);

  /**
   * Double tap tactile sur l'image : à droite +10 s, à gauche −10 s.
   * Sur tactile, le simple tap est différé (lecture/pause) pour ne pas
   * déclencher pause + affichage des commandes avant de savoir si un second
   * tap arrive. Un double tap ne fait donc que se déplacer, sans toucher aux
   * commandes ni à la lecture.
   */
  const handleStagePointerUp = useCallback((event: ReactPointerEvent<HTMLVideoElement>) => {
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
    if (event.currentTarget !== event.target) return;
    const now = Date.now();
    lastTouchPointerAt.current = now;
    // Le simple tap est différé ci-dessous : on ignore le clic synthétique
    // émis juste après le pointerup tactile.
    suppressStageClickUntil.current = now + 600;
    if (partyFollowing) return;
    const side = event.clientX < window.innerWidth / 2 ? "left" : "right";
    const previous = lastStageTapRef.current;
    if (previous && previous.side === side && now - previous.at <= 320) {
      lastStageTapRef.current = null;
      if (stageTapTimerRef.current !== null) {
        window.clearTimeout(stageTapTimerRef.current);
        stageTapTimerRef.current = null;
      }
      suppressStageClickUntil.current = now + 450;
      const delta = side === "right" ? 10 : -10;
      seekBy(delta);
      flashSeek(side, delta);
      return;
    }
    if (stageTapTimerRef.current !== null) {
      window.clearTimeout(stageTapTimerRef.current);
      stageTapTimerRef.current = null;
    }
    lastStageTapRef.current = { at: now, side };
    stageTapTimerRef.current = window.setTimeout(() => {
      stageTapTimerRef.current = null;
      lastStageTapRef.current = null;
      if (closePanels()) return;
      togglePlay();
    }, 320);
  }, [closePanels, flashSeek, partyFollowing, seekBy, togglePlay]);

  useEffect(() => () => {
    if (seekFlashTimer.current !== null) window.clearTimeout(seekFlashTimer.current);
    if (stageTapTimerRef.current !== null) window.clearTimeout(stageTapTimerRef.current);
  }, []);

  /**
   * Enregistre un réglage du lecteur sur le compte (connecté seulement) et
   * l'applique tout de suite. Les visiteurs non connectés gardent le réglage
   * pour la session en cours, sans écriture.
   */
  const persistPreference = useCallback(async (patch: Partial<typeof playerPrefs>) => {
    if (!user) return;
    try {
      const next = { ...prefsRef.current, ...patch };
      prefsRef.current = next;
      await fetch("/api/compte/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: next }),
      });
    } catch {
      // Réglage non enregistré : le lecteur garde le choix pour cette session.
    }
  }, [user]);

  /**
   * Change l'amplification du volume et l'applique immédiatement. Le niveau est
   * mémorisé sur le compte (ou en local pour un visiteur non connecté).
   */
  const changeAudioBoost = useCallback((value: number) => {
    const next = PLAYER_AUDIO_BOOST_LEVELS.find((level) => Math.abs(level - value) < 0.01) ?? 1;
    audioBoostChanged.current = true;
    audioBoostRef.current = next;
    setAudioBoost(next);
    try {
      window.localStorage.setItem(AUDIO_BOOST_STORAGE_KEY, String(next));
    } catch {
      // Stockage indisponible : le boost reste actif pour cette lecture.
    }
    if (next > 1) ensureAudioGraph();
    applyAudioGain();
    void persistPreference({ playerAudioBoost: next });
  }, [applyAudioGain, ensureAudioGraph, persistPreference]);

  /**
   * Règle le volume (jauge) : 0 coupe le son, au-delà on le rétablit.
   * Arrondi au pourcent pour que la jauge et les flèches restent d'accord.
   */
  const changeVolume = useCallback((value: number) => {
    const video = videoRef.current;
    if (!video) return;
    resumeAudioGraph();
    const next = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
    video.volume = next;
    video.muted = next === 0;
    outputRef.current = { volume: next, muted: next === 0 };
    setVolume(next);
    setMuted(next === 0);
  }, [resumeAudioGraph]);

  /** Active ou coupe le son. */
  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    resumeAudioGraph();
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 1;
    outputRef.current = { volume: video.volume, muted: video.muted };
    setMuted(video.muted);
    setVolume(video.volume);
  }, [resumeAudioGraph]);

  const togglePictureInPicture = useCallback(async () => {
    const video = videoRef.current as (HTMLVideoElement & {
      webkitSetPresentationMode?: (mode: "picture-in-picture" | "inline") => void;
      webkitPresentationMode?: string;
    }) | null;
    if (!video) return;

    // Safari (macOS / iPadOS) : mode présentation.
    if (typeof video.webkitSetPresentationMode === "function") {
      try {
        video.webkitSetPresentationMode(video.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture");
      } catch {
        setNotice("Le mode image dans l'image n'est pas disponible sur cet appareil.");
      }
      return;
    }
    // iPhone : pas de PiP pour un <video> non natif. On masque le bouton.
    if (!("pictureInPictureEnabled" in document) || !document.pictureInPictureEnabled || typeof video.requestPictureInPicture !== "function") {
      setNotice("Le mode image dans l'image n'est pas disponible sur cet appareil.");
      return;
    }
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch {
      setNotice("Le mode image dans l'image n'est pas disponible sur ce navigateur.");
    }
  }, []);

  /**
   * Plein écran. Sur iPhone, l'API Fullscreen n'existe pas pour un élément :
   * on passe par la vidéo native (`webkitEnterFullscreen`), qui est la seule
   * voie supportée par Safari iOS.
   */
  // Tout message (notice ou erreur) s'efface de lui-même au bout de 3 s.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 3000);
    return () => clearTimeout(timer);
  }, [error]);

  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const video = videoRef.current as (HTMLVideoElement & {
      webkitDisplayingFullscreen?: boolean;
    }) | null;
    const doc = document as Document & {
      webkitFullscreenElement?: Element;
      msFullscreenElement?: Element;
    };
    const sync = () => setFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement || doc.msFullscreenElement || video?.webkitDisplayingFullscreen));
    const nativeBegin = () => setFullscreen(true);
    const nativeEnd = () => setFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement || doc.msFullscreenElement));
    const events = ["fullscreenchange", "webkitfullscreenchange", "MSFullscreenChange"];
    sync();
    events.forEach(event => document.addEventListener(event, sync));
    video?.addEventListener("webkitbeginfullscreen", nativeBegin);
    video?.addEventListener("webkitendfullscreen", nativeEnd);
    return () => {
      events.forEach(event => document.removeEventListener(event, sync));
      video?.removeEventListener("webkitbeginfullscreen", nativeBegin);
      video?.removeEventListener("webkitendfullscreen", nativeEnd);
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    const shell = shellRef.current;
    const video = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
      webkitExitFullscreen?: () => void;
      webkitDisplayingFullscreen?: boolean;
    }) | null;

    const doc = document as Document & {
      webkitFullscreenElement?: Element;
      webkitExitFullscreen?: () => void;
      msFullscreenElement?: Element;
      msExitFullscreen?: () => void;
    };
    const active = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.msFullscreenElement ?? null;
    if (active) {
      if (doc.fullscreenElement && document.exitFullscreen) void document.exitFullscreen().catch(() => undefined);
      else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
      else doc.msExitFullscreen?.();
      return;
    }
    if (video?.webkitDisplayingFullscreen) {
      video.webkitExitFullscreen?.();
      return;
    }

    const element = shell as (HTMLDivElement & {
      webkitRequestFullscreen?: () => void;
      msRequestFullscreen?: () => void;
    }) | null;

    if (element?.requestFullscreen) {
      void element.requestFullscreen().catch(() => video?.webkitEnterFullscreen?.());
      return;
    }
    if (element?.webkitRequestFullscreen) {
      element.webkitRequestFullscreen();
      return;
    }
    if (element?.msRequestFullscreen) {
      element.msRequestFullscreen();
      return;
    }
    // Dernier recours sur iPhone : plein écran natif de la vidéo.
    if (video?.webkitEnterFullscreen) {
      video.webkitEnterFullscreen();
      return;
    }
    setNotice("Le plein écran n'est pas disponible sur ce navigateur.");
  }, []);

  /** Boutons « Passer l'intro » et « Épisode suivant » : visibles au déclenchement puis masqués après 7 s sans interaction. */
  const [shortcutsVisible, setShortcutsVisible] = useState(true);
  const shortcutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealShortcuts = useCallback(() => {
    setShortcutsVisible(true);
    if (shortcutTimer.current) clearTimeout(shortcutTimer.current);
    shortcutTimer.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setShortcutsVisible(false);
    }, HIDE_SHORTCUTS_MS);
  }, []);
  const hasShortcut = !partyFollowing
    && Boolean((introVisible && introRange) || (showNextEpisode && nextHref));
  useEffect(() => {
    if (shortcutTimer.current) clearTimeout(shortcutTimer.current);
    if (!hasShortcut) return;
    if (!playing) {
      setShortcutsVisible(true);
      return;
    }
    revealShortcuts();
  }, [hasShortcut, playing, revealShortcuts]);
  useEffect(() => () => {
    if (shortcutTimer.current) clearTimeout(shortcutTimer.current);
  }, []);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    revealShortcuts();
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setControlsVisible(false);
    }, HIDE_CONTROLS_MS);
  }, [revealShortcuts]);

  useEffect(() => {
    if (!playing) setControlsVisible(true);
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [playing]);

  /**
   * Raccourcis clavier du lecteur.
   *  Espace / K : lecture ou pause · F : plein écran · M : son ·
   *  ↑ ↓ : volume (±5 %) · ← → / J L : reculer / avancer de 10 s (Maj : 30 s) ·
   *  E : panneau des épisodes · I : image dans l'image · Échap : fermer.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-watch-party]")) return;
      if (target && (/input|textarea|select/i.test(target.tagName) || target.isContentEditable)) return;
      // Une combinaison avec Ctrl/Alt/Meta reste au navigateur.
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      resumeAudioGraph();
      switch (event.key) {
        case " ":
        case "k":
        case "K":
          event.preventDefault();
          togglePlay();
          break;
        case "ArrowRight":
        case "l":
        case "L":
          event.preventDefault();
          seekBy(event.shiftKey ? 30 : 10);
          break;
        case "ArrowLeft":
        case "j":
        case "J":
          event.preventDefault();
          seekBy(event.shiftKey ? -30 : -10);
          break;
        case "ArrowUp":
          event.preventDefault();
          changeVolume((videoRef.current?.muted ? 0 : (videoRef.current?.volume ?? 0)) + 0.05);
          break;
        case "ArrowDown":
          event.preventDefault();
          changeVolume((videoRef.current?.muted ? 0 : (videoRef.current?.volume ?? 0)) - 0.05);
          break;
        case "m":
        case "M":
          event.preventDefault();
          toggleMute();
          break;
        case "f":
        case "F":
          event.preventDefault();
          toggleFullscreen();
          break;
        case "i":
        case "I":
          event.preventDefault();
          void togglePictureInPicture();
          break;
        case "e":
        case "E":
          // Ouvre ou referme le panneau des épisodes (sans effet sur un film,
          // qui n'a pas de liste d'épisodes).
          if (isMovie) break;
          event.preventDefault();
          menuOpenRef.current = false;
          setMenu(null);
          episodePanelRef.current = !episodePanelRef.current;
          setEpisodePanel(episodePanelRef.current);
          break;
        case "Escape":
          menuOpenRef.current = false;
          setMenu(null);
          episodePanelRef.current = false;
          setEpisodePanel(false);
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, seekBy, toggleFullscreen, togglePictureInPicture, changeVolume, toggleMute, isMovie]);

  /** Bascule VF ↔ VOSTFR sur le même épisode, sans recharger si la source est déjà là. */


  /**
   * Change de langue SANS toucher à l'URL : le choix est gardé dans l'état du
   * lecteur, enregistré dans les préférences du compte, et la liste des flux
   * est redemandée dans la langue voulue.
   */
  const pickLanguage = (next: AnimeLanguage) => {
    const ordered = orderStreams(streams.filter(item => item.language === next), { preferLanguage: next });
    const best = ordered[0];
    const hls = hlsRef.current;
    if (!best || !source || !hls || audioIndex(hls.audioTracks.map(track => audioCode(track.lang, track.name)), next, best.originalLanguage) < 0) return best;
    // Si la version de même qualité est déjà dans le lecteur, ne changer que l'audio.
    return ordered.find(item => item.proxyUrl === source.proxyUrl &&
      item.masterUrl === source.masterUrl && item.type === source.type &&
      bestQualityPixels(item) >= bestQualityPixels(best)) ?? best;
  };

  const previewSource = (target: StreamItem | undefined) => {
    if (!target || target === source || partyFollowing) return;
    if (source && target.proxyUrl === source.proxyUrl && target.masterUrl === source.masterUrl &&
        hlsRef.current && audioIndex(hlsRef.current.audioTracks.map(track => audioCode(track.lang, track.name)), target.language, target.originalLanguage) >= 0) return;
    const video = videoRef.current;
    const position = carryPosition.current
      ?? (video && Number.isFinite(video.currentTime) ? episodeTimeOf(video.currentTime) : liveTime.current);
    void prepareVideo(target, position + Math.max(0, Number(target.startAt) || 0), 4);
  };

  const selectSource = (target: number) => {
    const next = streams[target];
    if (!next || target === index) return;
    const video = videoRef.current;
    const sameMedia = source && source.proxyUrl === next.proxyUrl &&
      source.masterUrl === next.masterUrl && source.type === next.type;
    const hls = hlsRef.current;
    const track = hls ? audioIndex(hls.audioTracks.map(item => audioCode(item.lang, item.name)), next.language, next.originalLanguage) : -1;
    const inPlace = sameMedia && source.language !== next.language && hls && track >= 0 && video && video.readyState >= 2 && !buffering;
    recoveryLanguage.current = null;
    retryUsed.current = false;
    fallbackTried.current = false;
    setError(null);
    setNotice(null);
    if (inPlace) {
      // La même vidéo possède les deux pistes : changer seulement le son.
      // Le moteur HLS et le tampon restent en mémoire, à la seconde exacte.
      mediaLanguageRef.current = next.language;
      if (hls.audioTrack !== track) hls.audioTrack = track;
      const position = episodeTimeOf(video.currentTime);
      if (position >= 5) saveWatchPosition(animeId, position, episodeDurationOf(video.duration), seasonSlug, episodeNumber, playedLanguage);
      setIndex(target);
      return;
    }
    const pendingPlayState = carryPosition.current !== null ? resumePlaying.current : null;
    rememberPlayback();
    resumePlaying.current = pendingPlayState ?? (video && video.readyState >= 1 ? !video.paused : resumePlaying.current ?? playing);
    if (carryPosition.current !== null) {
      setCurrentTime(carryPosition.current);
      if (carryPosition.current >= 5) saveWatchPosition(animeId, carryPosition.current, liveDuration.current, seasonSlug, episodeNumber, playedLanguage);
    }
    if (sameMedia) setMediaReload(value => value + 1);
    setIndex(target);
  };

  const switchLanguage = (next: AnimeLanguage) => {
    const target = pickLanguage(next);
    if (target) {
      // La liste contient déjà les deux langues. Garder la recherche en cours
      // et changer directement le flux, même lorsque la préférence du compte change.
      setLanguageOverride(requestedLanguage);
      selectSource(streams.indexOf(target));
    } else {
      const pendingPlayState = carryPosition.current !== null ? resumePlaying.current : null;
      rememberPlayback();
      resumePlaying.current = pendingPlayState ?? (videoRef.current ? !videoRef.current.paused : playing);
      setLanguageOverride(next);
    }
    setActiveLanguage(next);
    menuOpenRef.current = false;
    setMenu(null);
    void updatePreferences({ preferredLanguage: next });
  };

  const sourceSettings = useMemo(() => {
    const sorted = orderStreams(streams.filter(item => item.language === displayLanguage), { preferLanguage: displayLanguage });
    const eligible = sorted.map(item => ({ item, streamIndex: streams.indexOf(item) }));
    return eligible.map(({ item, streamIndex }, rank) => {
      return {
        key: String(streamIndex),
        index: streamIndex,
        label: `Flux ${rank + 1}`,
        hint: streamQualityLabel(item),
        active: streamIndex === index,
      };
    });
  }, [streams, displayLanguage, index]);

  const languageChoices = useMemo(() => {
    const present = new Set(streams.map((item) => item.language));
    return (["vf", "vostfr", "vo"] as AnimeLanguage[]).filter(value => present.has(value));
  }, [streams]);

  /** Saison réellement jouée : celle de l'URL. Elle ne suit pas le sélecteur du volet. */
  const playingSeason = isMovie ? undefined : seasons.find((item) => item.slug === activeSeasonSlug)
    ?? seasons.find((item) => item.slug === seasonName)
    ?? seasons[0];
  /** Saison parcourue dans le volet des épisodes (choix local, sans effet sur la lecture). */
  const shownSeason = isMovie ? undefined : seasons.find((item) => item.slug === seasonSlugState) ?? playingSeason;

  // À chaque ouverture, retrouver la saison réellement en cours de lecture.
  const episodeListRef = useRef<HTMLDivElement>(null);
  const episodePanelElementRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (episodePanel) setSeasonSlugState(activeSeasonSlug);
  }, [episodePanel, activeSeasonSlug]);

  // Seule la liste défile : le carrousel des saisons reste visible.
  useLayoutEffect(() => {
    const list = episodeListRef.current;
    if (!episodePanel || !list) return;
    const row = list.querySelector<HTMLElement>('[aria-current="true"]');
    if (!row) {
      list.scrollTop = 0;
      return;
    }
    const top = list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop = top - Math.max(12, (list.clientHeight - row.offsetHeight) / 2);
  }, [episodePanel, shownSeason?.slug, activeSeasonSlug, seasonEpisodeNumber]);
  // Titre du panneau, comme dans la maquette : « One Piece · S01 - Arc East Blue ».
  // En-tête de la maquette : « One Piece · S01 - Arc East Blue ». Le nom de
  // saison du catalogue contient déjà « S01 - … » ; on retombe sur le numéro
  // quand il s'appelle simplement « Saison 1 ».
    // Les commandes ne se masquent qu'une fois la vidéo réellement en lecture :
  // pendant un chargement, une erreur ou une pause, elles restent affichées.
  const hide = Boolean(source)
    && playing
    && controlsVisible === false
    && playerPrefs.playerAutoHide
    && !menu
    && !episodePanel;

  /** Options d'affichage des épisodes (mêmes réglages que la fiche). */
  const showEpisodeDetails = playerPrefs.showEpisodeDetails;
  const hideEpisodeImages = playerPrefs.hideEpisodeImages;
  const loadingVideo = source ? buffering : status === "loading";

  return (
    <div
      ref={shellRef}
      className={cn("fixed inset-0 overflow-hidden bg-black", hide && "cursor-none")}
      onPointerMove={(event) => {
        // Les taps tactiles ne doivent pas réafficher les commandes.
        if (event.pointerType === "touch") return;
        revealControls();
      }}
      onPointerDown={resumeAudioGraph}
      onMouseLeave={() => {
        if (!playing) return;
        setControlsVisible(false);
        setShortcutsVisible(false);
        if (shortcutTimer.current) clearTimeout(shortcutTimer.current);
      }}
    >
      <WatchPartyPanel party={party} invited={openParty || Boolean(initialPartyId)} signedIn={Boolean(authUser)} nextHref={nextHref} videoRef={videoRef} glassFrameRef={glassFrameRef} />

      {/* Image */}
      <video
        ref={videoRef}
        // `captions` garde les sous-titres visibles en plein écran et en
        // lecture native, sans dépendre du menu du navigateur.
        controlsList="nodownload"
        playsInline
        preload="metadata"
        // La vidéo remplit TOUT l'écran : le `pb-[76px]` d'avant réservait une
        // bande noire sous l'image et décalait les sous-titres. Ce sont
        // maintenant les contrôles qui flottent par-dessus l'image.
        className="absolute inset-0 h-full w-full touch-manipulation bg-black"
        // Zoom : `contain` montre l'image entière (bandes noires), `fill` l'étire,
        // `cover` la fait remplir l'écran en rognant les bords.
        style={{ objectFit: fit }}
        onClick={togglePlayFromStage}
        onMouseDown={(event) => {
          // Un clic qui commence sur l'image se termine sur l'image : c'est un
          // clic de lecture. Un clic commencé ailleurs (bouton des paramètres,
          // de la liste des épisodes…) peut finir ici quand l'élément disparaît
          // sous le curseur ; il ne doit pas mettre la lecture en pause.
          stageClickRef.current = event.currentTarget === event.target;
        }}
        onPointerUp={handleStagePointerUp}
        onDoubleClick={(event) => {
          // Sur mobile, le double tap est réservé à ±10 s (pas de plein écran).
          if (Date.now() - lastTouchPointerAt.current < 600) {
            event.preventDefault();
            return;
          }
          toggleFullscreen();
        }}
      />

      {/* Voile de lisibilité des contrôles */}
      <div
        className={cn("pointer-events-none absolute inset-0 transition-opacity duration-200", hide ? "opacity-0" : "opacity-100")}
        style={{
          background:
            "linear-gradient(to bottom, rgba(0,0,0,.68) 0%, rgba(0,0,0,0) 19%, rgba(0,0,0,0) 78%, rgba(0,0,0,.78) 100%)",
        }}
      />

      {/* Raccourcis d'épisode : ils se masquent aussi après 7 s sans interaction. */}
      {!partyFollowing && introVisible && introRange && shortcutsVisible && (
        <button
          type="button"
          onClick={() => { autoIntroSkippedRef.current = true; seekTo(introRange.end + 0.5); }}
          className="player-episode-action absolute bottom-[112px] left-4 z-30 sm:bottom-[108px] sm:left-6"
        >
          <span>Passer l’introduction</span>
          <EpisodeSkipIcon className="size-5 shrink-0" />
        </button>
      )}

      {showNextEpisode && nextHref && !partyFollowing && shortcutsVisible && (
        <button
          type="button"
          onClick={() => changeEpisode(nextHref)}
          disabled={party.pending}
          className="player-episode-action player-episode-action-next absolute bottom-[112px] right-4 z-30 sm:bottom-[108px] sm:right-6"
        >
          <span>Épisode suivant</span>
          <EpisodeSkipIcon className="size-5 shrink-0" />
        </button>
      )}

      {!loadingVideo && subtitlesOn && cueText && (
        <div className="pointer-events-none absolute inset-x-4 bottom-[12%] z-10 text-center">
          <span className="box-decoration-clone whitespace-pre-line rounded bg-black/70 px-2 py-1 text-[clamp(16px,2.1vw,36px)] font-semibold leading-relaxed text-white">{cueText}</span>
        </div>
      )}
      {loadingVideo && (
        <div role="status" aria-live="polite" className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
          <span aria-hidden="true" className="size-11 animate-spin rounded-full border-[3px] border-white/25 border-t-brand" />
          <span className="absolute top-[calc(50%+2.5rem)] px-4 text-center text-sm font-medium text-white/90 drop-shadow-md">
            {!source ? "Récupération de la source…" : finishing ? "Tout est prêt, encore un instant…" : "Préparation de la vidéo…"}
          </span>
        </div>
      )}

      {/* Aucune source : un texte discret avec une petite icône, sans panneau */}
      {!source && (status === "error" || status === "empty") && (
        <div className="absolute inset-0 z-10 grid place-items-center px-6">
          <div className="flex flex-col items-center gap-2 text-center">
            <p className="flex items-center gap-2 text-[14px] font-medium text-white/85">
              <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-none stroke-current text-red-400" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7.5v5.5M12 16.4v.2" />
              </svg>
              {status === "error"
                ? canDecodeH264 === false
                  ? "Lecture impossible : ce navigateur ne décode pas le format H.264. Installe les codecs vidéo (ffmpeg) ou utilise Chrome."
                  : "Sources indisponibles"
                : isMovie ? "Aucune source pour ce film" : "Aucune source pour cet épisode"}
            </p>
            <button
              type="button"
              onClick={() => { retryUsed.current = false; resumePlaying.current = null; setAttempt(current => current + 1); }}
              className="text-[12px] font-semibold text-white/55 underline underline-offset-4 transition hover:text-white"
            >
              Réessayer
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------- barre haute : retour / titre centré */}
      <div
        className={cn(
          "absolute inset-x-0 top-0 z-30 pb-8 transition-opacity duration-200",
          hide ? "invisible pointer-events-none opacity-0" : "opacity-100",
        )}
      >
        <div className="relative flex items-center gap-2 px-4 pt-4 sm:gap-2.5 sm:px-6 sm:pt-5">
          <button
            type="button"
            onClick={() => { window.location.href = detailHref(animeId); }}
            aria-label="Retour"
            title="Retour"
            className="relative z-10 grid h-9 w-9 shrink-0 place-items-center text-white transition hover:text-white/70"
          >
            <ArrowLeftIcon className="size-6" />
          </button>

          {/* Titre et épisode centrés en haut, sans gêner le bouton retour. */}
          <div className="pointer-events-none absolute inset-x-0 top-4 px-14 text-center sm:top-5 sm:px-16">
            <p style={{ fontFamily: PLAYER_FONT }} className="truncate text-[16px] font-semibold leading-tight text-white sm:text-[22px]">
              {displayTitle}
              {!isMovie && playingSeason ? ` · ${playingSeason.name}` : ""}
            </p>
            {/* Un film n'a ni saison ni épisode : la ligne d'épisode disparaît. */}
            {!isMovie && (
              <p style={{ fontFamily: PLAYER_FONT }} className="mt-1 truncate text-[12px] font-normal leading-tight text-white/90 sm:text-[14px]">
                Ép. {String(episodeNumber).padStart(2, "0")}
                {showEpisodeDetails && episodeTitle ? ` · ${episodeTitle}` : ""}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Centre : reculer/avancer de 10 s et lecture/pause. */}
      {source && !loadingVideo && (
      <div className={cn("pointer-events-none absolute inset-0 grid place-items-center transition-opacity duration-200", hide ? "invisible opacity-0" : "opacity-100")}>
        <div className="pointer-events-auto flex items-center gap-3 sm:gap-8">
          <RoundButton label="Reculer de 10 secondes" onClick={() => seekBy(-10)} size="lg" disabled={partyFollowing}>
            <SeekTenIcon className="size-7" />
          </RoundButton>

          <button
            type="button"
            onClick={togglePlayFromCenter}
            aria-label={playing ? "Pause" : "Lecture"}
            title={playing ? "Pause" : "Lecture"}
            className="player-glass-button grid size-[65px] place-items-center rounded-full text-white sm:size-[86px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
          >
            {playing ? <PauseIcon className="size-9 sm:size-11" /> : <PlayIcon className="size-10 sm:size-12" />}
          </button>

          <RoundButton label="Avancer de 10 secondes" onClick={() => seekBy(10)} size="lg" disabled={partyFollowing}>
            <SeekTenIcon forward className="size-7" />
          </RoundButton>
        </div>
      </div>

      )}

      {/* Son vertical à gauche, avec une commande accessible au clavier. */}
      {source && (!loadingVideo || duration > 0) && (
        <div className={cn(
          "absolute left-2 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-1 rounded-full bg-black/85 px-1 py-1.5 text-white transition-opacity duration-200 sm:left-7 sm:gap-1.5 sm:px-1.5 sm:py-2",
          hide ? "invisible pointer-events-none opacity-0" : "opacity-100",
        )}>
          <button type="button" onClick={toggleMute}
            aria-label={muted ? "Activer le son" : "Couper le son"}
            title={muted ? "Activer le son" : "Couper le son"}
            className="grid size-5 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white sm:size-6">
            {muted || volume === 0 ? <VolumeOffIcon className="size-4 sm:size-[17px]" /> : <VolumeIcon className="size-4 sm:size-[17px]" />}
          </button>
          <input type="range" min={0} max={1} step={0.01}
            value={muted ? 0 : volume}
            onChange={event => changeVolume(Number(event.target.value))}
            aria-label="Volume" aria-orientation="vertical"
            style={{ ["--level" as string]: `${(muted ? 0 : volume) * 100}%` }}
            className="player-volume-vertical"
          />
        </div>
      )}

      {(notice || error) && (
        <div className="pointer-events-none absolute inset-x-0 top-20 z-40 flex justify-center px-4">
          <p className="max-w-[90vw] rounded-full bg-black/75 px-3.5 py-1.5 text-center text-[12px] font-medium text-white/85 backdrop-blur-sm">
            {notice ?? error}
          </p>
        </div>
      )}

      {/* -------------------------------------------------- barre de contrôle */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 z-30 pt-5 transition-opacity duration-200",
          hide || (loadingVideo && !duration) ? "invisible pointer-events-none opacity-0" : "opacity-100",
        )}
      >
        {/* Progression sur toute la largeur, temps dans la rangée de commandes. */}
        <div className="px-4 sm:px-6" style={{ fontFamily: PLAYER_FONT }}>
          <PlayerProgress
            videoRef={videoRef}
            playableUrl={source?.masterUrl ?? source?.proxyUrl ?? null}
            isHls={isHls}
            duration={duration}
            currentTime={currentTime}
            startAt={source?.startAt ?? 0}
            disabled={partyFollowing}
            formatTime={formatTime}
            segments={progressSegments}
            showTimeLabels
          />
        </div>

        {/* Deux zones : lecture à gauche, options à droite. */}
        <div className="player-control-row flex items-center justify-between gap-1 px-3 pb-[max(.5rem,env(safe-area-inset-bottom))] sm:gap-3 sm:px-6 sm:pb-[max(.8rem,env(safe-area-inset-bottom))]">
          <div className="flex min-w-0 items-center gap-0 sm:gap-3">
            {!isMovie && (
              <button
                type="button"
                onClick={() => previousHref && changeEpisode(previousHref)}
                disabled={!previousHref || partyFollowing || party.pending}
                aria-label="Épisode précédent"
                title="Épisode précédent"
                className="player-toolbar-button grid size-8 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white sm:size-9 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <EpisodeSkipIcon previous className="size-5 sm:size-6" />
              </button>
            )}

            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? "Pause" : "Lecture"}
              title={playing ? "Pause" : "Lecture"}
              className="player-toolbar-button grid size-8 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white sm:size-9"
            >
              {playing ? <PauseIcon className="size-5 sm:size-6" /> : <PlayIcon className="size-5 sm:size-6" />}
            </button>

            {!isMovie && (
              <button
                type="button"
                onClick={() => nextHref && changeEpisode(nextHref)}
                disabled={!nextHref || partyFollowing || party.pending}
                aria-label="Épisode suivant"
                title="Épisode suivant"
                className="player-toolbar-button grid size-8 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white sm:size-9 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <EpisodeSkipIcon className="size-5 sm:size-6" />
              </button>
            )}

          </div>

          <div className="flex min-w-0 items-center justify-end gap-0 sm:gap-3">
            {!isMovie && (
              <button
                type="button"
                onClick={() => {
                  const next = !episodePanelRef.current;
                  episodePanelRef.current = next;
                  if (next) {
                    menuOpenRef.current = false;
                    setMenu(null);
                  }
                  setEpisodePanel(next);
                }}
                aria-label="Liste des épisodes"
                title="Liste des épisodes (E)"
                className={cn("player-toolbar-button grid size-8 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white sm:size-9", episodePanel && "text-brand-2")}
              >
                <EpisodeListIcon className="size-5 sm:size-6" />
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !menuOpenRef.current;
                  menuOpenRef.current = next;
                  if (next) {
                    // Un seul panneau à la fois.
                    episodePanelRef.current = false;
                    volumeOpenRef.current = false;
                    setEpisodePanel(false);
                  }
                  setMenu(next ? "settings" : null);
                }}
                data-settings-trigger="true"
                aria-label="Paramètres"
                title="Paramètres"
                className="player-toolbar-button grid size-8 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white sm:size-9"
              >
                <PlayerSettingsIcon className="size-5 sm:size-6" />
              </button>
              {menu === "settings" && (
                <PlayerSettings
                  videoRef={videoRef}
                  glassFrameRef={glassFrameRef}
                  language={LANGUAGE_LABELS[displayLanguage]}
                  sourceLabel={sourceLabel}
                  languages={languageChoices.map((value) => ({
                    key: value,
                    label: LANGUAGE_LABELS[value],
                    active: displayLanguage === value,
                  }))}
                  sources={sourceSettings}
                  qualities={[]}
                  hasQualities={false}
                  onQuality={() => {}}
                  onSource={(key) => {
                    selectSource(Number(key));
                    menuOpenRef.current = false;
                    setMenu(null);
                  }}
                  onPreviewSource={(key) => previewSource(streams[Number(key)])}
                  onPreviewLanguage={(key) => previewSource(pickLanguage(key as AnimeLanguage))}
                  framings={[
                    { key: "contain", label: "Désactivé", hint: "L'image entière", active: fit === "contain" },
                    { key: "fill", label: "Remplir", hint: "Étirer jusqu'aux bords", active: fit === "fill" },
                    { key: "cover", label: "Couvrir", hint: "Rogner les bords", active: fit === "cover" },
                  ]}
                  boosts={PLAYER_AUDIO_BOOST_LEVELS.map((value) => ({
                    key: String(value),
                    label: audioBoostLabel(value),
                    hint: value === 1
                      ? "Volume d'origine"
                      : value === 3
                        ? "Amplification maximale · risque de saturation"
                        : `Son amplifié de ${Math.round((value - 1) * 100)} %`,
                    active: Math.abs(audioBoost - value) < 0.01,
                  }))}
                  speeds={SPEED_STEPS.map((value) => ({
                    key: String(value),
                    label: `${String(value).replace(".", ",")}×`,
                    hint: value === 1 ? "Vitesse normale" : undefined,
                    active: Math.abs(speed - value) < 0.01,
                  }))}
                  toggles={[
                    { key: "autoplay", label: "Démarrer la vidéo à l’ouverture", value: autoplayOn },
                    { key: "autonext", label: "Passer à l’épisode suivant", value: autoNextOn },
                    { key: "skipintro", label: "Passer le générique", value: autoSkipIntroOn },
                    { key: "muted", label: "Démarrer sans son", value: startMutedOn },
                  ]}
                  hasToggles={Boolean(user)}
                  onLanguage={(key) => {
                    const next = key as AnimeLanguage;
                    if (next !== displayLanguage) switchLanguage(next);
                  }}
                  onFraming={(key) => setFit(key as "contain" | "fill" | "cover")}
                  onBoost={(key) => changeAudioBoost(Number(key))}
                  onSpeed={(key) => changeSpeed(Number(key))}
                  onToggle={(key) => {
                    if (key === "autoplay") {
                      setAutoplayOn((value) => !value);
                      void persistPreference({ playerAutoplay: !autoplayOn });
                    } else if (key === "autonext") {
                      setAutoNextOn((value) => !value);
                      void persistPreference({ playerAutoNext: !autoNextOn });
                    } else if (key === "skipintro") {
                      setAutoSkipIntroOn((value) => !value);
                      void persistPreference({ playerAutoSkipIntro: !autoSkipIntroOn });
                    } else {
                      setStartMutedOn((value) => !value);
                      void persistPreference({ playerStartMuted: !startMutedOn });
                    }
                  }}
                  onClose={() => { menuOpenRef.current = false; setMenu(null); }}
                />
              )}

            </div>

            <button
              type="button"
              onClick={() => void togglePictureInPicture()}
              aria-label="Image dans l'image"
              title="Image dans l'image (I)"
              className="player-toolbar-button grid size-8 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white sm:size-9"
            >
              <PipIcon className="size-5 sm:size-6" />
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={fullscreen ? "Quitter le plein écran" : "Plein écran"}
              title={fullscreen ? "Quitter le plein écran" : "Plein écran"}
              aria-pressed={fullscreen}
              className="player-toolbar-button grid size-8 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white sm:size-9"
            >
              {fullscreen ? <ExitFullscreenIcon className="size-5 sm:size-6" /> : <FullscreenIcon className="size-5 sm:size-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Repère de double tap : −10 s à gauche, +10 s à droite. */}
      {seekFlash && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-0 z-20 flex w-1/2 items-center justify-center",
            seekFlash.side === "left" ? "left-0" : "right-0",
          )}
        >
          <span className="rounded-full bg-black/65 px-4 py-2 text-sm font-semibold text-white backdrop-blur-sm">
            {seekFlash.delta > 0 ? "+10 s" : "−10 s"}
          </span>
        </div>
      )}

      {/* ------------------------- volet latéral des épisodes */}
      {episodePanel && (
        <>
          {/* Fond assombri : un clic ferme le volet */}
          <button
            type="button"
            aria-label="Fermer la liste des épisodes"
            onClick={() => { episodePanelRef.current = false; setEpisodePanel(false); }}
            className="player-episode-backdrop absolute inset-0 z-[55] cursor-default bg-black/25"
          />
          <aside
            ref={episodePanelElementRef}
            style={{ fontFamily: PLAYER_FONT }}
            className="player-episode-panel player-panel-glass no-scrollbar absolute inset-y-0 right-0 z-[60] flex w-[min(420px,100%)] flex-col overflow-hidden border-l border-white/15 text-white shadow-[-24px_0_60px_rgba(0,0,0,0.45)]"
          >
            <PlayerGlass panelRef={episodePanelElementRef} videoRef={videoRef} glassFrameRef={glassFrameRef} />
            <div className="relative shrink-0 border-b border-white/15 px-5 pb-4 pt-5">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-bold tracking-tight text-ink">Épisodes</h2>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {shownSeason?.name ?? seasonName}
                    <span className="px-1.5 opacity-50">·</span>
                    {(shownSeason?.episodes ?? episodes).length} épisode{(shownSeason?.episodes ?? episodes).length > 1 ? "s" : ""}
                  </p>
                  <span className="mt-2 block h-0.5 w-11 rounded-full bg-brand" />
                </div>
                <button
                  type="button"
                  onClick={() => { episodePanelRef.current = false; setEpisodePanel(false); }}
                  aria-label="Fermer la liste des épisodes"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/15 bg-white/10 text-white transition hover:border-brand/60 hover:bg-brand/10 hover:text-brand-2"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-[18px] w-[18px]" aria-hidden="true">
                    <path d="m6 6 12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>

              {!isMovie && seasons.length > 1 && (
                <SeasonPosters
                  seasons={seasons}
                  focused={shownSeason?.slug}
                  onSelect={setSeasonSlugState}
                  compact
                />
              )}
            </div>

            <div ref={episodeListRef} className="relative no-scrollbar min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 pb-8 pt-5">
              {(shownSeason?.episodes ?? episodes).map((item) => {
                const slug = shownSeason?.slug ?? activeSeasonSlug;
                const active = slug === activeSeasonSlug && item.number === seasonEpisodeNumber;
                const entry = progress[animeId];
                const current = entry?.season === slug && entry.episode === item.number;
                const saved = positions[episodeKey(animeId, slug, item.number)] ?? (current ? entry : null);
                const card = (
                  <EpisodeCard
                    episode={{ ...item, titre: item.title ?? undefined }}
                    seasonName={shownSeason?.name ?? seasonName}
                    isCurrent={active || current}
                    saved={active && duration > 0 && currentTime > 0 ? { position: currentTime, duration } : saved}
                    showEpisodeDetails={showEpisodeDetails}
                    hideEpisodeImages={hideEpisodeImages}
                    playable={item.hasVo !== false || item.hasVf !== false}
                    showPlay
                  />
                );
                if (item.hasVo === false && item.hasVf === false) {
                  return <div key={item.number} aria-current={active ? "true" : undefined} className="opacity-70">{card}</div>;
                }
                return (
                  <Link
                    key={`${shownSeason?.slug}-${item.number}`}
                    href={withLanguage(item.href)}
                    aria-disabled={partyFollowing || party.pending}
                    onClick={(event) => {
                      if (!party.active && !party.pending) return;
                      event.preventDefault();
                      changeEpisode(item.href);
                    }}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "group/cw block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2",
                      active && "[&>div:first-child]:ring-2 [&>div:first-child]:ring-brand [&>div:first-child]:ring-offset-2 [&>div:first-child]:ring-offset-bg",
                    )}
                  >
                    {card}
                  </Link>
                );
              })}
              {(shownSeason?.episodes ?? episodes).length === 0 && (
                <p className="px-3 py-8 text-center text-[12px] text-muted">Aucun épisode dans cette saison.</p>
              )}
            </div>
          </aside>
        </>
      )}

    </div>
  );
}

/** Bouton rond translucide (façon lecteur Celix). */
const PLAYER_FONT = 'Poppins, "Helvetica Neue", Arial, sans-serif';

function PlayerSettingsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      <path d="M10 3h4l.6 2.5a7 7 0 0 1 1.7 1l2.5-.7 2 3.4-1.9 1.8a7 7 0 0 1 0 2l1.9 1.8-2 3.4-2.5-.7a7 7 0 0 1-1.7 1L14 21h-4l-.6-2.5a7 7 0 0 1-1.7-1l-2.5.7-2-3.4L5.1 13a7 7 0 0 1 0-2L3.2 9.2l2-3.4 2.5.7a7 7 0 0 1 1.7-1L10 3Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EpisodeListIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      <path d="M9 5h12M9 12h12M9 19h12" />
      {[5, 12, 19].map(y => <circle key={y} cx="4" cy={y} r="1.25" fill="currentColor" stroke="none" />)}
    </svg>
  );
}

function EpisodeSkipIcon({ previous = false, className }: { previous?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" className={cn(className, previous && "rotate-180")}>
      <path d="M5 4.5a1 1 0 0 1 1.55-.84l11 7.5a1 1 0 0 1 0 1.68l-11 7.5A1 1 0 0 1 5 19.5z" />
      <rect x="18.5" y="4.5" width="2.5" height="15" rx="1" />
    </svg>
  );
}

function SeekTenIcon({ forward = false, className }: { forward?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      <g transform={forward ? "translate(24 0) scale(-1 1)" : undefined}>
        <path d="M4.5 9.5A8.5 8.5 0 1 1 5 17M4 3.5v6h6" />
      </g>
      <text x="12" y="16" stroke="none" fill="currentColor" fontSize="8.5" fontWeight="700" textAnchor="middle">10</text>
    </svg>
  );
}

function RoundButton({
  label,
  onClick,
  children,
  size = "sm",
  disabled = false,
  active = false,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  active?: boolean;
}) {
  const dimensions = size === "lg" ? "size-11 sm:size-[58px]" : size === "md" ? "h-12 w-12" : "h-8 w-8";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        "player-glass-button grid shrink-0 place-items-center rounded-full text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-40",
        dimensions,
        active && "bg-black/70 text-white",
      )}
    >
      {children}
    </button>
  );
}
