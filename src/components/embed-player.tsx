"use client";

import { EpisodeCard } from "./episode-card";
import { audioCode, audioIndex, contradictsFrenchAudio, singleVersion } from "@/lib/audio-language";

/**
 * Lecteur plein écran, sans habillage de page : dès l'arrivée, la vidéo occupe
 * tout l'écran, avec ses contrôles superposés (titre + sous-titre en bas à
 * gauche, barre de progression, rangée d'icônes) et un panneau d'épisodes qui
 * s'ouvre par-dessus l'image.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type Hls from "hls.js";
import { LANGUAGE_LABELS, type AnimeLanguage, detailHref } from "@/lib/anime-types";
import { bestQualityPixels, orderStreams } from "@/lib/providers/stream-order";
import { episodeKey, resumeTarget } from "@/lib/resume";

/** Nom affiché du provider d'origine, dans la liste des sources du lecteur. */
import { PlayerSettings, type SettingsChoice } from "@/components/player-settings";
import { useLibrary } from "@/lib/library";

import { SearchSelect } from "@/components/search-select";
import { DEFAULT_PREFERENCES } from "@/lib/preferences";
import { useAuth } from "@/components/auth/auth-provider";
import { partyItemFromHref } from "@/lib/watch-party";
import { useWatchParty } from "@/components/use-watch-party";
import { WatchPartyPanel } from "@/components/watch-party-panel";
import { cn } from "@/lib/utils";
import { BROWSER_UA as BROWSER_UA_CLIENT } from "@/lib/providers/types";

type StreamItem = {
  url: string;
  proxyUrl: string;
  embedUrl: string;
  host: string;
  source: string;
  /** Provider d'origine (`vidzy`, `franime`…), s'il est connu. */
  provider?: string;
  providerName?: string;
  providerSite?: string;
  readerName?: string;
  readerHost?: string;
  language: "vf" | "vostfr";
  languageLabel: string;
  quality?: string | null;
  qualities?: string[];
  type: "hls" | "mp4" | "dash";
  title: string;
  /** Master HLS du provider (déclare les pistes audio) au lieu des segments. */
  masterUrl?: string | null;
  /** Pistes du provider : VF/VOSTFR ne sont souvent qu'un choix de piste. */
  tracks?: {
    subtitles?: Array<{ language: string; label: string; url: string }>;
    audio?: string[];
    /** Code de langue de chaque piste audio (`fr`, `ja`…). */
    audioLanguages?: string[];
  };
};

type StreamsPayload = {
  streams: StreamItem[];
  error?: string;
};

const recentStreams = new Map<string, { at: number; streams: StreamItem[] }>();

async function readStreams(url: string, signal: AbortSignal, receive: (data: StreamsPayload & { partial?: boolean }) => void) {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Sources indisponibles");
  if (!response.body || !response.headers.get("content-type")?.includes("ndjson")) {
    receive(await response.json());
    return;
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  while (true) {
    const { done, value } = await reader.read();
    pending += value ?? "";
    const lines = pending.split("\n");
    pending = done ? "" : lines.pop()!;
    for (const line of lines) if (line.trim()) receive(JSON.parse(line));
    if (done) return;
  }
}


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
type SeasonItem = { slug: string; name: string; number: number; episodes: EpisodeItem[] };

type Props = {
  initialPartyId?: string;
  openParty?: boolean;
  animeId: string;
  /** Identifiant TMDB : c'est lui qui retrouve les sous-titres français. */
  tmdbId?: number | null;
  /** Identifiant IMDb : repères d'ouverture et de générique (IntroDB). */
  imdbId?: string | null;
  title: string;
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

const HIDE_CONTROLS_MS = 3_000;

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

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  // Toujours HH:MM:SS, comme la maquette (01:02:23 · 01:42:44).
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function EmbedPlayer({
  initialPartyId,
  openParty = false,
  animeId,
  tmdbId,
  imdbId,
  title,
  seasonSlug,
  seasonName,
  episodeNumber,
  seasonEpisodeNumber = episodeNumber,
  episodeRuntimeMinutes,
  seasonNumber,
  episodeTitle,
  language,
  languageHrefs,
  previousHref,
  nextHref,
  coverImage,
  poster,
  seasons,
  activeSeasonSlug,
  episodes,
  isMovie = false,
}: Props) {
  const { saveEpisode, savePosition, progress, positions } = useLibrary();

  /* ------------------------------ sources ------------------------------ */
  const [streams, setStreams] = useState<StreamItem[]>([]);
  /**
   * Langue réellement lue. La langue de l'URL n'est qu'une préférence : si sa
   * source ne répond pas, le lecteur bascule sur l'autre langue et l'interface
   * doit suivre, sinon le panneau annonce une langue et joue l'autre.
   */
  // Le sélecteur du lecteur doit afficher la langue de la PRÉFÉRENCE dès
  // l'ouverture : elle n'était déduite que plus bas, donc l'état partait du
  // « vostfr » par défaut de l'URL et la liste paraissait figée sur VOSTFR.
  const accountLanguage = useAuth().user?.preferences?.preferredLanguage;
  const initialLanguage: AnimeLanguage = initialPartyId ? language : accountLanguage === "vf"
    ? "vf"
    : accountLanguage === "vostfr"
      ? "vostfr"
      // « auto » (ou aucun compte) : la langue de l'URL, VOSTFR par défaut.
      : language;
  const [activeLanguage, setActiveLanguage] = useState<AnimeLanguage>(initialLanguage);
  /** Langue du flux réellement retenu : c'est elle qui décide audio + sous-titres. */
  const [playedLanguage, setPlayedLanguage] = useState<AnimeLanguage>(initialLanguage);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  // Sous-titres : état courant et verrou de choix, lisibles depuis l'effet du
  // flux (l'état React d'origine est déclaré plus bas).
  const subtitlesOnRef = useRef(false);
  const subsLockedRef = useRef(false);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  // Préférence du compte lue au rendu : sans `lang` dans l'URL, elle décide de
  // l'ordre des sources (la VF d'abord si elle existe) ET de la langue que le
  // sélecteur du lecteur affiche comme active.
  const authUser = useAuth().user;
  const preferredLanguage = initialPartyId ? language : authUser?.preferences?.preferredLanguage;
  const accountPrefersVf = preferredLanguage === "vf";
  // `auto` (ou aucune préférence) = VO sous-titrée d'abord, VF en repli.
  const wantedLanguage = language === "vf" || (language !== "vostfr" && accountPrefersVf) ? "vf" : "vostfr";
  /**
   * Langue choisie DANS LE LECTEUR (`null` tant que l'utilisateur n'a pas
   * tranché). Elle remplace le paramètre `lang` de l'URL : la bascule
   * fonctionne sans rien écrire dans l'adresse, et elle est retenue d'un
   * épisode à l'autre par les préférences du compte.
   */
  const [languageOverride, setLanguageOverride] = useState<AnimeLanguage | null>(null);
  // L'URL n'est qu'un point de départ ; le choix du lecteur prime ensuite, puis
  // la préférence du compte, puis la langue de l'URL.
  //
  // Ordre corrigé : `language` vaut toujours `vostfr` par défaut (la page de
  // lecture n'écrit jamais `?lang=`), il passait donc AVANT la préférence et un
  // compte réglé sur VF se retrouvait en VOSTFR. Désormais « VF » enregistré
  // dans les préférences donne la VF, sauf si l'adresse demande explicitement
  // l'autre langue (`?lang=vostfr`).
  const requestedLanguage: AnimeLanguage = languageOverride
    ?? (accountPrefersVf ? "vf" : language);

  const recoveryLanguage = useRef<AnimeLanguage | null>(null);
  const retryUsed = useRef(false);
  const resumePlaying = useRef<boolean | null>(null);
  useEffect(() => {
    recoveryLanguage.current = null;
    retryUsed.current = false;
  }, [animeId, seasonNumber, episodeNumber, requestedLanguage]);

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    setBuffering(false);
    setStreams([]);
    setIndex(0);
    setNotice(null);
    const required = recoveryLanguage.current;
    setActiveLanguage(required ?? requestedLanguage);
    const params = new URLSearchParams({ id: animeId, season: String(seasonNumber), episode: String(seasonEpisodeNumber), absoluteEpisode: String(episodeNumber) });
    // Après une première recherche vide, on redemande directement aux sources.
    if (attempt > 0) params.set("force", "1");
    // La langue voulue part avec la demande : l'ordre des flux en dépend.
    const key = params.toString();
    params.set("prefer", required ?? requestedLanguage);
    let started = false;
    let cachedHit = false;
    const accept = (payload: StreamsPayload & { partial?: boolean }) => {
      if (controller.signal.aborted) return;
      if (payload.error) {
        if (!started) setStatus("error");
        return;
      }
      const ordered = orderStreams(payload.streams ?? [], { preferLanguage: required ?? requestedLanguage });
      if (ordered.length && !attempt && !cachedHit) {
        recentStreams.set(key, { at: Date.now(), streams: ordered });
        if (recentStreams.size > 12) recentStreams.delete(recentStreams.keys().next().value!);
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
      const wanted = ordered.findIndex(item => item.language === (required ?? requestedLanguage));
      if (required && wanted < 0) { setStatus("error"); return; }
      started = ordered.length > 0;
      setStreams(ordered);
      setStatus(started ? "ready" : "empty");
      setIndex(wanted >= 0 ? wanted : 0);
    };
    const cached = recentStreams.get(key);
    if (!attempt && cached && Date.now() - cached.at < 60_000 && cached.streams.some(item => item.language === requestedLanguage)) {
      cachedHit = true;
      accept({ streams: cached.streams });
    } else {
      void readStreams(`/api/streams?${params.toString()}&progressive=1`, controller.signal, accept)
        .catch(() => { if (!controller.signal.aborted && !started) setStatus("error"); });
    }
    return () => controller.abort();
  }, [animeId, seasonNumber, seasonEpisodeNumber, episodeNumber, requestedLanguage, attempt]);

  const source = streams[index] ?? streams[0] ?? null;

  /** Numéro de la source dans l'ordre de qualité de la langue sélectionnée. */
  const sourceLabel = useMemo(() => {
    if (!source) return "Chargement…";
    const sameLanguage = streams.filter((item) => item.language === source.language);
    const rank = sameLanguage.findIndex((item) => item.proxyUrl === source.proxyUrl && item.url === source.url);
    return `Source ${rank >= 0 ? rank + 1 : 1}`;
  }, [source, streams]);

  // Repère de génération : quand un nouveau flux remplace la balise <video>,
  // les effets ne se relancent pas (mêmes dépendances) et les sous-titres
  // restaient éteints sur l'épisode suivant. On incrémente à chaque source.
  const [mediaEpoch, setMediaEpoch] = useState(0);
  useEffect(() => {
    setMediaEpoch((value) => value + 1);
  }, [source?.proxyUrl, source?.masterUrl, source?.url]);

  // « Reprendre la lecture » ne s'enregistre que si une source existe vraiment :
  // ouvrir un épisode sans flux ne doit pas laisser une fiche en attente à 0:00.
  // On enregistre la langue RÉELLEMENT jouée au passage, sinon la reprise
  // repartait sur la langue de l'URL (VOSTFR) après un épisode vu en VF.
  const playedForSave = useRef(source?.language ?? null);
  playedForSave.current = source?.language ?? playedForSave.current;
  useEffect(() => {
    if (!source) return;
    const played = playedForSave.current === "vf" ? "vf" : playedForSave.current === "vostfr" ? "vostfr" : language;
    saveEpisode(animeId, seasonSlug, seasonName, episodeNumber, played);
  }, [animeId, seasonSlug, seasonName, episodeNumber, language, saveEpisode, source]);

  // La langue affichée suit le flux réellement en lecture, et l'URL suit la
  // langue jouée : recharger ou partager le lien doit ouvrir le même flux.
  useEffect(() => {
    if (!source?.language) return;
    const played: AnimeLanguage = source.language === "vf" ? "vf" : "vostfr";
    setActiveLanguage(played);
    setPlayedLanguage(played);
    // La langue n'est plus dans l'URL (les adresses sont celles de Vidzy) :
    // on nettoie seulement un ancien `?lang=` pour que le partage ne réimpose
    // pas une langue à quelqu'un d'autre.
    const url = new URL(window.location.href);
    if (!url.searchParams.has("party") && url.searchParams.has("lang")) {
      url.searchParams.delete("lang");
      window.history.replaceState(window.history.state, "", url.toString());
    }
    // Préférence VF demandée mais aucune VF servie : on le dit clairement,
    // au lieu de laisser croire que l'épisode est en VF.
    if (requestedLanguage === "vf" && played !== "vf") {
      setNotice("Bascule en VOSTFR : aucun lien disponible en VF");
    } else if (requestedLanguage !== "vf" && played === "vf") {
      setNotice("Bascule en VF : aucun lien disponible en VOSTFR");
    }
  }, [source, requestedLanguage]);

  /** Langue réellement lue (VF ou VOSTFR), indépendante de l'URL. */
  const displayLanguage: AnimeLanguage = activeLanguage === "vf" ? "vf" : "vostfr";

  /**
   * Lien d'épisode qui conserve la langue regardée : la langue affichée prime
   * sur la préférence du compte. Elle est écrite dans l'URL, qui reste donc la
   * seule référence d'un épisode à l'autre.
   */
  const withLanguage = useCallback((href: string) => {
    const url = new URL(href, "http://local");
    url.searchParams.set("lang", displayLanguage);
    return `${url.pathname}${url.search}`;
  }, [displayLanguage]);


  /* ------------------------------ lecteur ------------------------------ */
  const videoRef = useRef<HTMLVideoElement>(null);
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
  const syncParty = party.sync;
  const changeEpisode = (href: string) => {
    if (partyFollowing || party.pending) return;
    if (!party.room) {
      window.location.href = withLanguage(href);
      return;
    }
    const label = href.split("?")[0].split("/").at(-1);
    const next = partyItemFromHref(withLanguage(href), `${title} · Épisode ${label}`, playedLanguage);
    if (!next || next.media === party.room.media) return;
    void party.action({ action: "switch", from: party.room.media, ...next });
  };
  const hlsRef = useRef<Hls | null>(null);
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
  const carryPosition = useRef(0);
  useEffect(() => {
    liveTime.current = 0;
    carryPosition.current = 0;
    resumePlaying.current = null;
  }, [animeId, seasonNumber, episodeNumber]);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  /** Panneau de volume : ouvert au survol de l'icône du son. */
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  /** Vitesse de lecture : part de la préférence du compte, modifiable ici. */
  const [speed, setSpeed] = useState(1);
  /** Réglages modifiables directement dans le menu du lecteur. */
  const [autoplayOn, setAutoplayOn] = useState(true);
  const [autoNextOn, setAutoNextOn] = useState(true);
  const [startMutedOn, setStartMutedOn] = useState(true);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const speedRef = useRef(1);
  /** Réglages du menu, lus par les événements du <video> (sans re-render). */
  const autoplayRef = useRef(true);
  const autoNextRef = useRef(true);
  const startMutedRef = useRef(true);
  autoplayRef.current = autoplayOn && !partyFollowing && !initialPartyId && !openParty;
  autoNextRef.current = autoNextOn && !party.active && !partyFollowing;
  startMutedRef.current = startMutedOn;
  const changeSpeed = (value: number) => {
    if (partyFollowing) return;
    speedRef.current = value;
    setSpeed(value);
    const video = videoRef.current;
    if (video) video.playbackRate = value;
  };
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
  /** Langue de sous-titres choisie (`off` = aucun). */
  /** Langue des sous-titres retenue (`fre` par défaut). */
  // Langue des sous-titres : réglage du compte (« Celle du flux » par défaut),
  // sinon celle du flux publiée par le provider.
  const preferredSubtitleLanguage = useAuth().user?.preferences?.subtitleLanguage ?? "auto";
  const [subtitleLang, setSubtitleLang] = useState<string>(
    preferredSubtitleLanguage === "auto" ? "fre" : preferredSubtitleLanguage,
  );
  // Libellé de la piste retenue : le provider peut publier deux pistes de la
  // même langue (« Français complet » et « Français »).
  const [subtitleLabel, setSubtitleLabel] = useState<string | null>(null);
  /** Sous-titres affichés ou non — indépendant de la langue choisie. */
  const [subtitlesOn, setSubtitlesOn] = useState(false);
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
  /**
   * Réglage « sous-titres automatiques » du compte : `true` = toujours actifs,
   * `false` = jamais, `null` = suivre la langue lue (VOSTFR sous-titré, VF non).
   */
  const subtitlesAuto = useAuth().user?.preferences?.subtitlesAuto ?? null;
  const subtitlesAutoRef = useRef<boolean | null>(subtitlesAuto);
  subtitlesAutoRef.current = subtitlesAuto;

  const [episodePanel, setEpisodePanel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seasonSlugState, setSeasonSlugState] = useState(activeSeasonSlug);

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
    setSpeed(preferredSpeed);
  }, [preferredSpeed]);
  useEffect(() => {
    setAutoplayOn(playerPrefs.playerAutoplay);
    setAutoNextOn(playerPrefs.playerAutoNext);
    setStartMutedOn(playerPrefs.playerStartMuted);
  }, [playerPrefs.playerAutoplay, playerPrefs.playerAutoNext, playerPrefs.playerStartMuted]);
  // Langue demandée : l'URL prime, sinon la préférence du compte.
  const languageToAsk: AnimeLanguage = requestedLanguage === "vostfr" && accountPrefersVf && language !== "vostfr" ? "vf" : requestedLanguage;
  const prefsRef = useRef(playerPrefs);
  prefsRef.current = playerPrefs;
  const resumeAt = useMemo(() => {
    if (initialPartyId || !user || !user.preferences.playerResume) return 0;
    // Position lue dans la table PAR ÉPISODE : la fiche garde une seule
    // progression, que `saveEpisode` réécrit à chaque changement de langue ou
    // de source — d'où la reprise qui repartait de zéro.
    const known = positions[episodeKey(animeId, seasonSlug, episodeNumber)];
    return resumeTarget(known, known?.duration);
  }, [positions, animeId, seasonSlug, episodeNumber, user, initialPartyId]);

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
   * Vrais repères, demandés à IntroDB (`/api/introdb?imdb=…`) : l'ouverture
   * (quand le générique est fini) et le générique de fin, épisode par épisode.
   * Vérifié : One Piece S1E1 → ouverture 28,8 s → 118,8 s, générique 1382 s.
   */
  useEffect(() => {
    if (!imdbId) return;
    let alive = true;
    const query = new URLSearchParams({ imdb: imdbId });
    if (!seasonSlug || seasonSlug === "film") query.set("movie", "1");
    else {
      query.set("season", String(seasonNumber));
      query.set("episode", String(episodeNumber));
    }
    fetch(`/api/introdb?${query.toString()}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { intro?: { start: number; end: number } | null; outro?: { start: number } | null } | null) => {
        if (!alive || !data) return;
        const opening = Number(data.intro?.end);
        const introStart = Number(data.intro?.start);
        const outro = Number(data.outro?.start);
        // « Passer l'intro » n'a de sens qu'avec une VRAIE ouverture : sans
        // repère IntroDB, on n'affiche rien plutôt qu'un bouton au hasard.
        if (Number.isFinite(introStart) && Number.isFinite(opening) && opening > introStart + 5) {
          setIntroRange({ start: introStart, end: opening });
        } else {
          setIntroRange(null);
        }
        if (Number.isFinite(outro) && outro > 0) introOutroRef.current = true;
        setMarkers((current) => ({
          opening: Number.isFinite(opening) && opening > 5 ? Math.round(opening) : current.opening,
          // `ending` = la position où le générique de fin COMMENCE.
          ending: Number.isFinite(outro) && outro > 0 ? Math.round(outro) : current.ending,
        }));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [imdbId, seasonNumber, episodeNumber, seasonSlug]);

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
  const [introVisible, setIntroVisible] = useState(false);
  const introRangeLiveRef = useRef<{ start: number; end: number } | null>(null);
  introRangeLiveRef.current = introRange;
  const syncIntroButton = (time: number) => {
    introLiveRef.current = time;
    const range = introRangeLiveRef.current;
    const visible = Boolean(range && time >= range.start && time < range.end);
    if (visible === introVisibleRef.current) return;
    introVisibleRef.current = visible;
    setIntroVisible(visible);
  };
  /**
   * `refreshMarkers` vit dans l'effet des événements vidéo : la ref permet aux
   * boutons de le déclencher sans recâbler tous les écouteurs.
   */
  const refreshMarkersRef = useRef<() => void>(() => undefined);
  /** `true` dès qu'IntroDB a donné la vraie position du générique de fin. */
  const introOutroRef = useRef(false);
  const [subtitleOffset, setSubtitleOffset] = useState(0);

  /**
   * Décalage (en secondes) entre le temps de la vidéo et celui du fichier de
   * sous-titres : `tempsFichier = tempsVidéo - décalage`.
   */
  const subtitleShiftRef = useRef(0);
  /** Durée de l'épisode en cours, lue hors des effets (décalage des sous-titres). */
  subtitleShiftRef.current = subtitleOffset;
  /** Derniers repères connus, lus hors des effets (décalage des sous-titres). */
  const markersRef = useRef(markers);
  markersRef.current = markers;

  const subtitleOptions = useMemo(() => source?.tracks?.subtitles?.filter(
    option => audioCode(option.language, option.label) === "fr"
  ) ?? [], [source?.tracks?.subtitles]);
  const [finishing, setFinishing] = useState(false);
  const audioOptions = hlsAudio.length ? hlsAudio.map((track) => track.name) : source?.tracks?.audio ?? [];
  const audioLanguageCodes = hlsAudio.length
    ? hlsAudio.map((track) => track.lang)
    : source?.tracks?.audioLanguages ?? [];
  const selectedAudio = audioIndex(audioLanguageCodes, source?.language ?? requestedLanguage);
  const wantedAudioIndex = selectedAudio < 0 ? null : selectedAudio;

  const rememberPlayback = useCallback(() => {
    const video = videoRef.current;
    const position = video?.currentTime || liveTime.current;
    if (Number.isFinite(position) && position > 0) carryPosition.current = position;
  }, []);

  const handleStreamError = useCallback((wrongAudio = false) => {
    if (!source) return;
    rememberPlayback();
    const language = source.language;
    const next = streams.findIndex((item, i) => i > index && item.language === language);
    if (next >= 0) {
      if (wrongAudio) setStreams(list => list.filter((_, i) => i !== index));
      setIndex(wrongAudio ? next - 1 : next);
      setNotice("Source indisponible, passage à la suivante…");
      return;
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
  }, [index, streams, source, rememberPlayback]);
  const failCurrent = useRef(handleStreamError);
  useEffect(() => { failCurrent.current = handleStreamError; }, [handleStreamError]);

  // Mise en place du flux (HLS via hls.js, sinon lecture native).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !source) return;
    let destroyed = false;
    let failed = false;
    let lastProgress = Date.now();
    let position = video.currentTime;
    let wantsPlay = resumePlaying.current ?? autoplayRef.current;
    const shouldPlay = wantsPlay;
    const fail = (wrongAudio = false) => {
      if (destroyed || failed || video.ended) return;
      failed = true;
      resumePlaying.current = wantsPlay;
      failCurrent.current(wrongAudio);
    };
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
      } else if (Date.now() - lastProgress >= 15000) fail();
    }, 1000);
    const cleanup = () => {
      destroyed = true;
      window.clearInterval(watchdog);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("error", onError);
    };
    const play = () => {
      if (!shouldPlay || destroyed || failed) return;
      void video.play().then(() => {
        if (destroyed || failed) return;
        if (!quietStartDone.current) {
          quietStartDone.current = true;
          if (startMutedRef.current) video.muted = false;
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
    subsLockedRef.current = false;
    const french = subtitleOptions[0];
    setSubtitlesOn(source.language === "vostfr" && !!french);
    if (french) {
      setSubtitleLang(french.language);
      setSubtitleLabel(french.label);
    }

    // Un master multi-pistes (VF + japonais dans le même fichier) doit passer
    // par hls.js : la lecture native du manifeste ne permet pas de choisir la
    // piste audio, la VF resterait donc inaudible.
    // Toujours hls.js : lui seul expose les pistes audio (VF et japonais dans
    // un même fichier), y compris quand le manifeste est une playlist simple.
    const nativeHls = false;

    if (isHls && !nativeHls) {
      import("hls.js")
        .then(({ default: HlsLib }) => {
          if (destroyed) return;
          if (!HlsLib.isSupported()) {
            fail();
            return;
          }
          const hls = new HlsLib({
            enableWorker: true,
            backBufferLength: 90,
            // Évite de recharger depuis le début sur un simple ralentissement réseau
            maxBufferLength: 60,
            maxMaxBufferLength: 120,
            maxBufferSize: 60 * 1000 * 1000,
            maxBufferHole: 0.5,
            // Tolérance avant de considérer l'erreur comme fatale
            fragLoadingTimeOut: 30000,
            manifestLoadingTimeOut: 15000,
            levelLoadingTimeOut: 15000,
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
          hls.loadSource(playable);
          hls.attachMedia(video);
          // Pistes audio du manifeste (Vidzy en déclare parfois plusieurs).
          hls.on(HlsLib.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
            const tracks = (data.audioTracks ?? []).map((track, position) => ({
              name: track.name || track.lang || `Piste ${position + 1}`,
              lang: audioCode(track.lang, track.name),
            }));
            if (destroyed || failed || hlsRef.current !== hls) return;
            const actual = singleVersion(tracks.map(track => track.lang));
            if (source.language === "vf" && contradictsFrenchAudio(tracks.map(track => track.lang))) {
              // Une piste originale seule ne garantit ni doublage ni sous-titres.
              fail(true);
              return;
            }
            if (actual && hlsRef.current === hls && (actual !== source.language ||
                audioIndex(source.tracks?.audioLanguages ?? [], actual) < 0)) {
              setStreams(list => list.map(item => item === source ? {
                ...item, language: actual, languageLabel: LANGUAGE_LABELS[actual],
                tracks: { ...item.tracks, audioLanguages: tracks.map(track => track.lang) },
              } : item));
            }
            setHlsAudio(tracks.length > 1 ? tracks : []);
          });
          hls.on(HlsLib.Events.MANIFEST_PARSED, () => {
            if (destroyed || failed) return;
            // hls.js démarre sur la piste par défaut (souvent le japonais) :
            // on applique tout de suite la langue demandée, sans attendre
            // l'effet qui dépend du re-rendu.
            try {
              const codes = (hls.audioTracks ?? []).map(track => audioCode(track.lang, track.name));
              if (source.language === "vf" && contradictsFrenchAudio(codes)) return fail(true);
              const found = audioIndex(codes, source.language);
              if (found >= 0 && hls.audioTrack !== found) hls.audioTrack = found;
            } catch {
              // Pas de pistes multiples : rien à faire.
            }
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
            const startMuted = startMutedRef.current;
            video.muted = startMuted;
            video.playbackRate = speedRef.current;
            play();
          });
          hls.on(HlsLib.Events.ERROR, (_event, data) => {
            if (data.fatal) fail();
          });
        })
        .catch(() => fail());
      return () => {
        cleanup();
        hlsRef.current?.destroy();
        hlsRef.current = null;
      };
    }

    video.src = source.proxyUrl;
    const startMuted = startMutedRef.current;
    video.muted = startMuted;
    video.playbackRate = speedRef.current;
    play();
    return () => {
      cleanup();
      video.removeAttribute("src");
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.proxyUrl, source?.masterUrl, isHls, playedLanguage]);

  // Piste audio choisie : on la réapplique dès qu'elle change, qu'un nouveau
  // manifeste arrive (hls.js repart sur la piste par défaut sinon) ou que le
  // choix est fait après le chargement du flux.
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls || wantedAudioIndex === null) return;
    const select = () => {
      try {
        if (hls.audioTrack !== wantedAudioIndex) hls.audioTrack = wantedAudioIndex;
      } catch {
        // Piste absente du flux courant : on garde la piste par défaut.
      }
    };
    select();
    hls.on("hlsAudioTracksUpdated" as never, select as never);
    // hls.js revient à la piste par défaut (le japonais) quand on entre en
    // plein écran ou après un saut : on réapplique à chaque fois, sinon la VF
    // choisie dans le compte repassait en japonais en cours de lecture.
    const enforce = () => {
      if (hls.audioTrack !== wantedAudioIndex) select();
    };
    hls.on("hlsAudioTrackSwitched" as never, enforce as never);
    videoRef.current?.addEventListener("enterpictureinpicture", enforce);
    return () => {
      hls.off("hlsAudioTracksUpdated" as never, select as never);
      hls.off("hlsAudioTrackSwitched" as never, enforce as never);
      videoRef.current?.removeEventListener("enterpictureinpicture", enforce);
    };
  }, [wantedAudioIndex, source?.proxyUrl, hlsAudio.length]);

  // Sous-titres : un <track> par langue publiée par le provider, servie par le
  // proxy (l'URL `srtproxy` renvoie vers le CDN, qu'il faut relayer). Une seule
  // piste est active à la fois, et le choix est retenu d'un épisode à l'autre.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const existing = video.querySelectorAll("track[data-player-subs]");
    existing.forEach((track) => track.remove());
    for (const option of subtitleOptions) {
      const element = document.createElement("track");
      element.kind = "subtitles";
      element.label = option.label;
      element.srclang = option.language.slice(0, 3);
      element.src = option.url;
      const unavailable = () => {
        if (element.isConnected && source?.language === "vostfr" && element.track.mode !== "disabled") {
          failCurrent.current(true);
        }
      };
      element.onerror = unavailable;
      element.onload = () => { if (!element.track.cues?.length) unavailable(); };
      element.dataset.playerSubs = "1";
      video.appendChild(element);
    }
    const apply = (..._args: unknown[]) => {
      const textTracks = Array.from(video.textTracks).filter((track) => track.kind === "subtitles" || track.kind === "captions");
      // Aucune correspondance de libellé/code (le provider renomme ses pistes
      // d'un épisode à l'autre) : on affiche la première piste plutôt que rien.
      const fallback = textTracks[0];
      let matched = false;
      for (const track of Array.from(video.textTracks)) {
        if (track.kind !== "subtitles" && track.kind !== "captions") continue;
        // `track.language` vaut le code du fichier (`fr`, `en`…) alors que
        // `subtitleLang` est le code du provider (`fre`) : on compare les trois
        // premières lettres, sinon la piste choisie restait désactivée.
        const sameLanguage = subtitleOptions.filter((option) => option.language === subtitleLang);
        const selected = sameLanguage.find((option) => option.label === subtitleLabel)
          ?? (sameLanguage.length === 1 ? sameLanguage[0] : undefined);
        // La piste visée est désignée par son libellé, sinon par le code de
        // langue ; les deux peuvent différer d'un épisode à l'autre.
        const wanted = subtitlesOn
          && (selected
            ? track.label === selected.label
            : track.language.slice(0, 2) === subtitleLang.slice(0, 2));
        if (wanted) matched = true;
        // `hidden` : le navigateur charge le .vtt et remplit `activeCues`, mais
        // ne peint rien — c'est notre calque qui dessine le texte. En `showing`
        // le rendu natif se superposait au nôtre (deux textes décalés).
        track.mode = wanted ? "hidden" : "disabled";
      }
      if (!matched && fallback && subtitlesOn) fallback.mode = "hidden";
    };
    // Les VTT du provider enveloppent chaque réplique dans <b><i> : le style
    // des balises internes n'est pas appliqué par le navigateur, d'où un texte
    // plus petit. On force donc la même taille et la même graisse sur les
    // balises (voir globals.css) au lieu de réécrire les cues.
    apply();
    // Les pistes arrivent en asynchrone : on réapplique dès qu'une d'elles est
    // réellement chargée (sinon un épisode gardait le mode `disabled`).
    video.textTracks.addEventListener?.("addtrack", apply);
    video.textTracks.addEventListener?.("change", apply);
    return () => {
      video.textTracks.removeEventListener?.("addtrack", apply);
      video.textTracks.removeEventListener?.("change", apply);
    };
  }, [subtitleOptions, subtitleLang, subtitleLabel, subtitlesOn, source?.proxyUrl, mediaEpoch]);

  // Lecture des répliques de la piste active → calque de sous-titres.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let frame = 0;
    /** Compteur de boucles : distingue « pas d'appel » de « rien à afficher ». */
    let ticks = 0;
    const read = () => {
      ticks += 1;
      introLiveRef.current = video.currentTime;
      syncIntroButton(video.currentTime);
      // La piste à lire est celle que l'effet des <track> a mise en `hidden` :
      // c'est le seul mode qui garde les répliques sans que le navigateur les
      // peigne. Filtrer en plus par libellé écartait la piste quand celui du
      // provider (`Français`) ne correspondait pas exactement au choix — le
      // calque restait alors vide alors que les répliques étaient chargées.
      const active = Array.from(video.textTracks).find((track) => track.mode === "hidden")
        ?? Array.from(video.textTracks).find((track) => track.mode === "showing");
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
      // Le décalage est nul par défaut et ne change que sur action explicite
      // dans les réglages. Il s'applique à la piste actuellement choisie.
      const shift = subtitleShiftRef.current;
      const now = video.currentTime - shift;
      const cues = allCues.filter((cue) => cue.startTime <= now && cue.endTime > now);
      const next = cues.map((cue) => (cue.text ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
      if (DEBUG_SUBS && (ticks % 40 === 0 || cues.length > 0)) console.log("[subs] lu", now.toFixed(1), "vidéo", video.currentTime.toFixed(1), "shift", shift, "dans", cues.length, "ref", JSON.stringify(cueTextRef.current.slice(0, 12)));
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
  }, [subtitlesOn, subtitleOptions, subtitleLabel, source?.proxyUrl, mediaEpoch]);

  // Ce que le lecteur décide LUI-MÊME (automatique ou clic dans le menu) ne doit
  // pas être écrasé par la règle « automatique » ci-dessous, qui se rejoue à
  // chaque nouveau flux. Vidzy change de fichier en cours de lecture : sans ce
  // verrou, les sous-titres se coupaient tout seuls.
  subtitlesOnRef.current = subtitlesOn;
  useEffect(() => {
    if (!subsLockedRef.current) return;
    if (!subtitlesOn) subsLockedRef.current = false;
  }, [subtitlesOn]);

  // Événements de la balise vidéo.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onLoaded = () => {
      setDuration(video.duration || 0);
      liveDuration.current = video.duration || 0;
      setFinishing(true);
      if (video.readyState >= 3 || (video.paused && !autoplayRef.current)) setBuffering(false);
      // Une source qui recharge remet la vitesse à 1 : on la rétablit.
      if (Math.abs(video.playbackRate - speedRef.current) > 0.01) video.playbackRate = speedRef.current;
      const carried = carryPosition.current;
      const wanted = carried || (resumeApplied.current ? 0 : resumeAt);
      if (wanted > 0 && video.duration > 0 && (carried || wanted < video.duration - 10)) {
        video.currentTime = Math.min(wanted, Math.max(0, video.duration - 0.4));
        liveTime.current = video.currentTime;
        resumeApplied.current = true;
        carryPosition.current = 0;
      }
    };
    const onTime = () => {
      if (!video.readyState || video.error || carryPosition.current > 0) return;
      setCurrentTime(video.currentTime);
      liveTime.current = video.currentTime;
      liveDuration.current = video.duration || 0;
      refreshMarkers();
      // Position mémorisée toutes les 15 s, jamais à chaque image, et seulement
      // une fois quelques secondes réellement lues.
      if (video.currentTime >= 5 && Math.abs(video.currentTime - lastSaved.current) >= 15) {
        lastSaved.current = video.currentTime;
        // Langue et épisode explicites : la position est rangée par épisode,
        // jamais dans l'entrée de fiche que le changement de langue réécrit.
        savePosition(animeId, video.currentTime, video.duration, seasonSlug, episodeNumber, playedLanguage);
      }
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      // Quitter en pause est le cas le plus fréquent : on enregistre la
      // position exacte ici, sans attendre le cycle des 15 s.
      if (Number.isFinite(video.currentTime) && video.currentTime >= 5) {
        savePosition(animeId, video.currentTime, video.duration, seasonSlug, episodeNumber, playedLanguage);
      }
    };
    // Dernière chance : page fermée, onglet changé, application quittée.
    const onHide = () => {
      if (document.visibilityState === "hidden" && Number.isFinite(video.currentTime) && video.currentTime >= 5) {
        savePosition(animeId, video.currentTime, video.duration, seasonSlug, episodeNumber, playedLanguage);
      }
    };
    const onWaiting = () => { setFinishing(video.readyState >= 1); setBuffering(true); };
    const onPlaying = () => setBuffering(false);
    const onVolume = () => {
      setVolume(video.volume);
      setMuted(video.muted);
    };
    const onEnded = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        savePosition(animeId, video.duration, video.duration, seasonSlug, episodeNumber, playedLanguage);
      }
      // Fin de l'épisode : le bouton « Épisode suivant » reste à l'écran, et la
      // bascule automatique n'a lieu que si elle est activée.
      setShowNextEpisode(Boolean(nextHref));
      if (nextHref && autoNextRef.current) window.location.href = withLanguage(nextHref);
    };
    /**
     * Position dans l'épisode → quels boutons afficher.
     *
     * L'ouverture va de 5 s (on ne propose pas de sauter le tout début, souvent
     * un rappel) jusqu'au repère d'intro. La fin commence au repère de
     * générique, et couvre aussi les dix dernières secondes : certains épisodes
     * enchaînent sur un aperçu sans générique.
     */
    const refreshMarkers = () => {
      const video = videoRef.current;
      if (!video || !Number.isFinite(video.duration) || video.duration < 120) return;
      const time = video.currentTime;
      // `ending` vaut 90 (repère par défaut) tant qu'IntroDB n'a rien donné :
      // dans ce cas c'est une durée avant la fin, pas une position.
      // Un repère IntroDB (position réelle du générique) est toujours très
      // inférieur à la durée ; les 90 s par défaut, elles, valent « 90 s avant
      // la fin ». Comparer les deux à la durée était ambigu (épisode court) :
      // c'est le drapeau ci-dessous qui tranche.
      const endingAt = introOutroRef.current
        ? markers.ending
        : video.duration - 90;
      setShowNextEpisode(
        Boolean(nextHref) && (time >= endingAt || time >= video.duration - 10),
      );
    };
    refreshMarkersRef.current = refreshMarkers;

    const onDuration = () => { if (!resumeApplied.current && carryPosition.current > 0 && video.readyState) onLoaded(); };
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
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("canplay", onPlaying);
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
      video.removeEventListener("canplay", onPlaying);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("volumechange", onVolume);
      video.removeEventListener("ended", onEnded);
    };
  }, [animeId, resumeAt, savePosition, nextHref, withLanguage, markers, refreshMarkersRef, seasonSlug, episodeNumber, playedLanguage]);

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

  const saveMarkers = useCallback((next: { opening: number; ending: number }) => {
    setMarkers(next);
    try {
      window.localStorage.setItem(markerKey, JSON.stringify(next));
    } catch {
      // Stockage plein ou bloqué : le repère vaut pour la séance en cours.
    }
  }, [markerKey]);

  /* ----------------------------- commandes ----------------------------- */
  const togglePlay = useCallback(() => {
    if (partyFollowing) { syncParty(true); return; }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => undefined);
    else video.pause();
  }, [partyFollowing, syncParty]);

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
    setVolumeOpen(false);
    return true;
  }, []);

  const togglePlayFromStage = useCallback(() => {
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
    video.currentTime = Math.max(0, Math.min((video.duration || position) - 0.4, position));
    setCurrentTime(video.currentTime);
  }, [partyFollowing]);

  const seekBy = useCallback((delta: number) => {
    if (partyFollowing) return;
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min((video.duration || 0) - 0.4, video.currentTime + delta));
  }, [partyFollowing]);

  /**
   * Enregistre un réglage du lecteur sur le compte (connecté seulement) et
   * l'applique tout de suite. Les visiteurs non connectés gardent le réglage
   * pour la session en cours, sans écriture.
   */
  const persistPreference = useCallback(async (patch: Partial<typeof playerPrefs>) => {
    if (!user) return;
    setSaveState("saving");
    try {
      const next = { ...prefsRef.current, ...patch };
      prefsRef.current = next;
      const response = await fetch("/api/compte/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: next }),
      });
      setSaveState(response.ok ? "saved" : "idle");
      if (response.ok) window.setTimeout(() => setSaveState("idle"), 1500);
    } catch {
      setSaveState("idle");
    }
  }, [user]);

  /**
   * Règle le volume (jauge) : 0 coupe le son, au-delà on le rétablit.
   * Arrondi au pourcent pour que la jauge et les flèches restent d'accord.
   */
  const changeVolume = useCallback((value: number) => {
    const video = videoRef.current;
    if (!video) return;
    const next = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
    video.volume = next;
    video.muted = next === 0;
    setVolume(next);
    setMuted(next === 0);
  }, []);

  /** Active ou coupe le son. */
  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 1;
    setMuted(video.muted);
    setVolume(video.volume);
  }, []);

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
  /**
   * Diffusion (cast). Deux chemins, car le `<video>` joue du HLS via hls.js et
   * non en natif : l'API Remote Playback du navigateur d'abord (Chrome/Edge,
   * avec le sélecteur d'appareils), sinon on signale pourquoi.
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

  const toggleFullscreen = useCallback(() => {
    const shell = shellRef.current;
    const video = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
      webkitDisplayingFullscreen?: boolean;
    }) | null;

    const doc = document as Document & {
      webkitFullscreenElement?: Element;
      webkitExitFullscreen?: () => void;
    };
    const active = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (active) {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => undefined);
      else doc.webkitExitFullscreen?.();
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
    // Dernier recours (iPhone) : plein écran natif de la balise vidéo.
    if (video?.webkitEnterFullscreen) {
      video.webkitEnterFullscreen();
      return;
    }
    setNotice("Le plein écran n'est pas disponible sur ce navigateur.");
  }, []);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setControlsVisible(false);
    }, HIDE_CONTROLS_MS);
  }, []);

  useEffect(() => {
    if (!playing) setControlsVisible(true);
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [playing]);

  /**
   * Raccourcis clavier du lecteur.
   *  Espace / K : lecture ou pause · F : plein écran · M : son ·
   *  ↑ ↓ : volume (±5 %) · ← → : reculer / avancer de 10 s (Maj : 30 s) ·
   *  E : panneau des épisodes · I : image dans l'image · Échap : fermer.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-watch-party]")) return;
      if (target && (/input|textarea|select/i.test(target.tagName) || target.isContentEditable)) return;
      // Une combinaison avec Ctrl/Alt/Meta reste au navigateur.
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      switch (event.key) {
        case " ":
        case "k":
          event.preventDefault();
          togglePlay();
          break;
        case "ArrowRight":
          event.preventDefault();
          seekBy(event.shiftKey ? 30 : 10);
          break;
        case "ArrowLeft":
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
          toggleFullscreen();
          break;
        case "i":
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
          episodePanelRef.current = true;
          setEpisodePanel((open) => !open);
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
  const switchLanguage = (next: AnimeLanguage) => {
    // La langue change, PAS l'endroit où l'on en est : on mémorise la seconde
    // courante pour que la nouvelle source reprenne au même point. Sans elle,
    // le changement de langue rechargeait la liste et repartait de zéro.
    const video = videoRef.current;
    if (video && Number.isFinite(video.currentTime) && video.currentTime > 0) {
      carryPosition.current = video.currentTime;
      savePosition(animeId, video.currentTime, video.duration, seasonSlug, episodeNumber, playedLanguage);
    }
    resumePlaying.current = null;
    setLanguageOverride(next);
    setActiveLanguage(next);
    setPlayedLanguage(next);
    setNotice(null);
    menuOpenRef.current = false;
    setMenu(null);
    // Nouvelle recherche : `requestedLanguage` fait partie des dépendances de
    // l'effet de chargement, il suffit de relancer pour cette langue.
    void updatePreferences({ preferredLanguage: next });
  };

  const sourceSettings = useMemo(() => {
    const eligible = streams.flatMap((item, streamIndex) => item.language === displayLanguage ? [{ item, streamIndex }] : []);
    return eligible.map(({ item, streamIndex }, rank) => {
      return {
        key: String(streamIndex),
        index: streamIndex,
        label: `Source ${rank + 1}`,
        hint: streamQualityLabel(item),
        active: streamIndex === index,
      };
    });
  }, [streams, displayLanguage, index]);

  const languageChoices = useMemo(() => {
    const present = new Set(streams.map((item) => item.language));
    return Array.from(present);
  }, [streams]);

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  /** Saison réellement jouée : celle de l'URL. Elle ne suit pas le sélecteur du volet. */
  const playingSeason = isMovie ? undefined : seasons.find((item) => item.slug === activeSeasonSlug)
    ?? seasons.find((item) => item.slug === seasonName)
    ?? seasons[0];
  /** Saison parcourue dans le volet des épisodes (choix local, sans effet sur la lecture). */
  const shownSeason = isMovie ? undefined : seasons.find((item) => item.slug === seasonSlugState) ?? playingSeason;

  // À l'ouverture du volet : on affiche la saison en cours de lecture, puis la
  // liste glisse en douceur jusqu'à l'épisode regardé.
  const episodeListRef = useRef<HTMLElement>(null);
  const openedPanelRef = useRef(false);
  useEffect(() => {
    if (!episodePanel) {
      openedPanelRef.current = false;
      return;
    }
    if (openedPanelRef.current) return;
    openedPanelRef.current = true;
    setSeasonSlugState(activeSeasonSlug);
  }, [episodePanel, activeSeasonSlug]);
  useEffect(() => {
    if (!episodePanel || shownSeason?.slug !== activeSeasonSlug) return;
    const timer = window.setTimeout(() => {
      const list = episodeListRef.current;
      const row = list?.querySelector<HTMLElement>('[aria-current="true"]');
      if (!list || !row) return;
      const top = row.offsetTop - list.offsetTop - 90;
      list.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [episodePanel, shownSeason?.slug, activeSeasonSlug, episodeNumber]);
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

  /** Taille des commandes choisie dans les préférences. */
  const controlsSize = playerPrefs.playerControlsSize;

  /** Options d'affichage des épisodes (mêmes réglages que la fiche). */
  const showEpisodeDetails = playerPrefs.showEpisodeDetails;
  const hideEpisodeImages = playerPrefs.hideEpisodeImages;
  const loadingVideo = source ? buffering : status === "loading";

  return (
    <div
      ref={shellRef}
      className={cn("fixed inset-0 overflow-hidden bg-black", hide && "cursor-none")}
      onMouseMove={revealControls}
      onMouseLeave={() => playing && setControlsVisible(false)}
    >
      <WatchPartyPanel party={party} invited={openParty || Boolean(initialPartyId)} signedIn={Boolean(authUser)} nextHref={nextHref} />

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
        className="absolute inset-0 h-full w-full bg-black"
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
        onDoubleClick={toggleFullscreen}
      />

      {/* Voile de lisibilité des contrôles */}
      <div
        className={cn("pointer-events-none absolute inset-0 transition-opacity duration-200", hide ? "opacity-0" : "opacity-100")}
        style={{
          background:
            "linear-gradient(to bottom, rgba(10,10,12,.75) 0%, rgba(10,10,12,.35) 10%, rgba(10,10,12,0) 22%, rgba(10,10,12,0) 62%, rgba(10,10,12,.72) 86%, rgba(10,10,12,.95) 100%)",
        }}
      />

      {/* Passer l'intro : visible pendant l'ouverture réelle de l'épisode
          (repères IntroDB), fond blanc, texte violet de marque. */}
      {/* Le bouton se cale sur la position de la PISTE, pas sur la dernière
          position rendue : `currentTime` n'est mis à jour que 4 fois par
          seconde (`timeupdate`), le bouton apparaissait donc en retard ou
          manquait sa fenêtre quand la lecture avançait vite. `introOutRef` est
          écrit à chaque image de la boucle de sous-titres. */}
      {!partyFollowing && introVisible && introRange && (
        <button
          type="button"
          onClick={() => seekTo(introRange.end + 0.5)}
          className="absolute bottom-[168px] left-4 z-30 flex items-center gap-2 rounded-md bg-brand px-4 py-2.5 text-[12.5px] font-bold text-white border border-brand shadow-lg transition"
        >
          Passer l'intro
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><path d="M4 4.5 13 12l-9 7.5Zm11.5 0H18V19.5h-2.5Z" /></svg>
        </button>
      )}

      {/* Épisode suivant : apparaît sur la fin de l'épisode, AVANT le
          générique de fin, pour ne pas attendre la fin du flux.
          Fond blanc, texte violet de marque. */}
      {showNextEpisode && nextHref && !partyFollowing && (
        <button
          type="button"
          onClick={() => changeEpisode(nextHref)} disabled={party.pending}
          className="absolute bottom-[168px] right-4 z-30 flex items-center gap-2 rounded-md bg-brand px-4 py-2.5 text-[12.5px] font-bold text-white border border-brand shadow-lg transition"
        >
          Épisode suivant
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><path d="M6 4.5 15 12l-9 7.5ZM16.5 4.5H19V19.5h-2.5Z" /></svg>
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
              {status === "error" ? "Sources indisponibles" : isMovie ? "Aucune source pour ce film" : "Aucune source pour cet épisode"}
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
          "absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/80 to-transparent pb-12 transition-opacity duration-200",
          hide ? "pointer-events-none opacity-0" : "opacity-100",
        )}
      >
        <div className="relative flex items-start justify-between px-3 pt-3 sm:px-4 sm:pt-4">
          <button
            type="button"
            onClick={() => { window.location.href = detailHref(animeId); }}
            aria-label="Retour"
            title="Retour"
            className="grid h-9 w-9 place-items-center text-white transition hover:text-white/70"
          >
            <img src="/player-icons/retour.svg" alt="" draggable={false} className="h-10 w-10" />
          </button>

          {/* Titre centré sur la largeur, indépendant des boutons. */}
          <div className="pointer-events-none absolute inset-x-14 top-2.5 text-center sm:inset-x-24 sm:top-3.5">
            <p style={{ fontFamily: PLAYER_FONT }} className="truncate text-[16px] font-semibold leading-[1.5] text-white sm:text-[21px]">
              {title}
              {!isMovie && playingSeason ? ` · ${playingSeason.name}` : ""}
            </p>
            {/* Un film n'a ni saison ni épisode : la ligne d'épisode disparaît. */}
            {!isMovie && (
              <p style={{ fontFamily: PLAYER_FONT }} className="truncate text-[12px] font-light leading-[1.5] text-white sm:text-[16px]">
                Ép. {episodeNumber}
                {showEpisodeDetails && episodeTitle ? ` · ${episodeTitle}` : ""}
              </p>
            )}
          </div>

        </div>
      </div>

      {/* ------------------------------------- centre : −10 s / lecture / +10 s */}
      {source && !loadingVideo && (
      <div className={cn("pointer-events-none absolute inset-0 grid place-items-center transition-opacity duration-200", hide ? "opacity-0" : "opacity-100")}>
        <div className="pointer-events-auto flex items-center gap-8 sm:gap-[60px]">
          <RoundButton label="Reculer de 10 secondes" onClick={() => seekBy(-10)} size="lg">
            <img src="/player-icons/reculer-10.svg" alt="" draggable={false} className="h-8 w-8" />
          </RoundButton>

          <button
            type="button"
            onClick={togglePlayFromCenter}
            aria-label={playing ? "Pause" : "Lecture"}
            title={playing ? "Pause" : "Lecture"}
            className="grid h-16 w-16 place-items-center rounded-full bg-black/50 text-white shadow-[0_0_4px_rgba(0,0,0,0.4)] transition hover:bg-black/60 active:scale-95 sm:h-20 sm:w-20"
          >
            {playing
              ? <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current"><path d="M7 5h3.6v14H7zm6.4 0H17v14h-3.6z" /></svg>
              : <img src="/player-icons/lecture-grand.svg" alt="" draggable={false} className="h-8 w-8" />}
          </button>

          <RoundButton label="Avancer de 10 secondes" onClick={() => seekBy(10)} size="lg">
            <img src="/player-icons/avancer-10.svg" alt="" draggable={false} className="h-8 w-8" />
          </RoundButton>
        </div>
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
          "absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/85 via-black/45 to-transparent pt-10 transition-opacity duration-200",
          hide || (loadingVideo && !duration) ? "invisible pointer-events-none opacity-0" : "opacity-100",
        )}
      >
        {/* progression (Figma) : temps au-dessus, piste 8 px pleine largeur */}
        <div className="px-5" style={{ fontFamily: PLAYER_FONT }}>
          <div className="flex items-center justify-between text-[13px] font-normal text-white sm:text-[16px]">
            <span className="tabular-nums">{formatTime(currentTime)}</span>
            <span className="tabular-nums">{formatTime(duration)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.1}
            value={currentTime}
            aria-label="Progression"
            disabled={partyFollowing}
            onChange={(event) => {
              const video = videoRef.current;
              if (video) video.currentTime = Number(event.target.value);
            }}
            style={{ ["--played" as string]: `${progressPercent}%` }}
            className="player-progress mt-0.5"
          />
        </div>

        {/* rangée de commandes : plus aérée sur mobile (cibles tactiles) */}
        <div className="mt-1 flex items-center justify-between px-5 pb-[max(1.1rem,env(safe-area-inset-bottom))] pt-3">
          <div className="flex items-center gap-4 sm:gap-6">
            <button
              type="button"
              onClick={() => { if (previousHref) changeEpisode(previousHref); }}
              disabled={!previousHref || partyFollowing || party.pending}
              aria-label="Épisode précédent"
              title="Épisode précédent"
              className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <img src="/player-icons/precedent.svg" alt="" draggable={false} className="h-6 w-6" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? "Pause" : "Lecture"}
              title={playing ? "Pause" : "Lecture"}
              className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70"
            >
              {playing
                ? <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current"><path d="M7 5h3.4v14H7zm6.6 0H17v14h-3.4z" /></svg>
                : <img src="/player-icons/lecture.svg" alt="" draggable={false} className="h-6 w-6" />}
            </button>

            <button
              type="button"
              onClick={() => { if (nextHref) changeEpisode(nextHref); }}
              disabled={!nextHref || partyFollowing || party.pending}
              aria-label="Épisode suivant"
              title="Épisode suivant"
              className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <img src="/player-icons/suivant.svg" alt="" draggable={false} className="h-6 w-6" />
            </button>

            {/* Son : icône seule, un clic coupe ou rétablit. Le panneau de
                volume (jauge + pourcentage) a été retiré pour l'instant. */}
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? "Activer le son" : "Couper le son"}
              title={muted ? "Activer le son" : "Couper le son"}
              className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70"
            >
              {muted || volume === 0
                ? <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current"><path d="M3 9v6h4l5 5V4L7 9H3zm13.6 3 2.7 2.7-1.4 1.4L15.2 13l-2.7 2.7-1.4-1.4L13.8 12l-2.7-2.7 1.4-1.4L15.2 10.6l2.7-2.7 1.4 1.4z" /></svg>
                : <img src="/player-icons/son.svg" alt="" draggable={false} className="h-6 w-6" />}
            </button>
          </div>

          <div className="flex items-center gap-4 sm:gap-6">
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
                title="Liste des épisodes"
                className={cn("grid h-6 w-6 place-items-center text-white transition hover:text-white/70", episodePanel && "text-brand-2")}
              >
                <img src="/player-icons/episodes.svg" alt="" draggable={false} className="h-6 w-6" />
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
                    setVolumeOpen(false);
                  }
                  setMenu(next ? "settings" : null);
                }}
                data-settings-trigger="true"
                aria-label="Paramètres"
                title="Paramètres"
                className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70"
              >
                <img src="/player-icons/parametres.svg" alt="" draggable={false} className="h-6 w-6" />
              </button>
              {menu === "settings" && (
                <PlayerSettings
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
                    const target = Number(key);
                    if (streams[target] && target !== index) {
                      rememberPlayback();
                      resumePlaying.current = !videoRef.current?.paused;
                      setIndex(target);
                    }
                    menuOpenRef.current = false;
                    setMenu(null);
                  }}
                  framings={[
                    { key: "contain", label: "Désactivé", hint: "L'image entière", active: fit === "contain" },
                    { key: "fill", label: "Remplir", hint: "Étirer jusqu'aux bords", active: fit === "fill" },
                    { key: "cover", label: "Couvrir", hint: "Rogner les bords", active: fit === "cover" },
                  ]}
                  subtitles={[{ key: "off", label: "Désactivés", active: !subtitlesOn }, ...subtitleOptions.map((option) => ({
                    key: `${option.language}-${option.label}`,
                    label: option.label,
                    active: subtitlesOn && subtitleLang === option.language && subtitleLabel === option.label,
                  }))]}
                  subtitleOffset={subtitleOffset}
                  speeds={SPEED_STEPS.map((value) => ({
                    key: String(value),
                    label: `${String(value).replace(".", ",")}×`,
                    hint: value === 1 ? "Vitesse normale" : undefined,
                    active: Math.abs(speed - value) < 0.01,
                  }))}
                  toggles={[
                    { key: "autoplay", label: "Démarrer la vidéo à l’ouverture", value: autoplayOn },
                    { key: "autonext", label: "Passer à l’épisode suivant", value: autoNextOn },
                    { key: "muted", label: "Démarrer sans son", value: startMutedOn },
                  ]}
                  hasSubtitles={subtitleOptions.length > 0}
                  hasToggles={Boolean(user)}
                  onLanguage={(key) => {
                    const next = key as AnimeLanguage;
                    if (next !== displayLanguage) switchLanguage(next);
                  }}
                  onFraming={(key) => setFit(key as "contain" | "fill" | "cover")}
                  onSubtitle={(key) => {
                    if (key === "off") {
                      subsLockedRef.current = true;
                      setSubtitlesOn(false);
                      void updatePreferences({ subtitlesAuto: false });
                      return;
                    }
                    const option = subtitleOptions.find((item) => `${item.language}-${item.label}` === key);
                    if (!option) return;
                    setSubtitleLang(option.language);
                    setSubtitleLabel(option.label);
                    subsLockedRef.current = true;
                    setSubtitlesOn(true);
                    void updatePreferences({ subtitlesAuto: true, subtitleLanguage: option.language });
                  }}
                  onSubtitleOffset={setSubtitleOffset}
                  onSpeed={(key) => changeSpeed(Number(key))}
                  onToggle={(key) => {
                    if (key === "autoplay") {
                      setAutoplayOn((value) => !value);
                      void persistPreference({ playerAutoplay: !autoplayOn });
                    } else if (key === "autonext") {
                      setAutoNextOn((value) => !value);
                      void persistPreference({ playerAutoNext: !autoNextOn });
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
              title="Image dans l'image"
              className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70"
            >
              <img src="/player-icons/pip.svg" alt="" draggable={false} className="h-6 w-6" />
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label="Plein écran"
              title="Plein écran"
              className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70"
            >
              <img src="/player-icons/plein-ecran.svg" alt="" draggable={false} className="h-6 w-6" />
            </button>
          </div>
        </div>
      </div>

      {/* ------------------------- volet latéral des épisodes */}
      {episodePanel && (
        <>
          {/* Fond assombri : un clic ferme le volet */}
          <button
            type="button"
            aria-label="Fermer la liste des épisodes"
            onClick={() => { episodePanelRef.current = false; setEpisodePanel(false); }}
            className="player-episode-backdrop absolute inset-0 z-[55] cursor-default bg-black/[0.62]"
          />
          <aside
            ref={episodeListRef}
            style={{ fontFamily: PLAYER_FONT }}
            className="player-episode-panel no-scrollbar absolute inset-y-0 right-0 z-[60] flex w-[min(420px,100%)] flex-col overflow-y-auto border-l border-line bg-bg shadow-[-24px_0_60px_rgba(0,0,0,0.45)]"
          >
            <div className="sticky top-0 z-30 shrink-0 border-b border-line bg-bg/90 px-5 pb-4 pt-5 backdrop-blur-xl">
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
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-panel text-ink transition hover:border-brand/60 hover:bg-brand/10 hover:text-brand-2"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-[18px] w-[18px]" aria-hidden="true">
                    <path d="m6 6 12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>

              {!isMovie && seasons.length > 1 && (
                <SearchSelect
                  label="Choisir une saison"
                  icon={null}
                  value={shownSeason?.slug ?? seasonSlugState}
                  options={seasons.map((item) => ({ value: item.slug, label: item.name }))}
                  onChange={(slug) => {
                    setSeasonSlugState(slug);
                    episodeListRef.current?.scrollTo({ top: 0 });
                  }}
                />
              )}
            </div>

            <div className="space-y-5 px-5 pb-8 pt-5">
              {(shownSeason?.episodes ?? episodes).map((item) => {
                const slug = shownSeason?.slug ?? activeSeasonSlug;
                const active = slug === activeSeasonSlug && item.number === episodeNumber;
                const entry = progress[animeId];
                const current = entry?.season === slug && entry.episode === item.number;
                const saved = positions[episodeKey(animeId, slug, item.number)] ?? (current ? entry : null);
                const card = (
                  <EpisodeCard
                    episode={{ ...item, titre: item.title ?? undefined }}
                    seasonName={shownSeason?.name ?? seasonName}
                    isCurrent={current}
                    saved={active && duration > 0 && currentTime > 0 ? { position: currentTime, duration } : saved}
                    showEpisodeDetails={showEpisodeDetails}
                    hideEpisodeImages={hideEpisodeImages}
                  />
                );
                if (item.hasVo === false && item.hasVf === false) {
                  return <div key={item.number} className="opacity-70">{card}</div>;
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
  const dimensions = size === "lg" ? "h-12 w-12 sm:h-[60px] sm:w-[60px]" : size === "md" ? "h-12 w-12" : "h-8 w-8";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-black/50 text-white shadow-[0_0_4px_rgba(0,0,0,0.4)] transition hover:bg-black/60 hover:text-white active:scale-95 disabled:cursor-not-allowed disabled:opacity-30",
        dimensions,
        active && "bg-black/70 text-white",
      )}
    >
      {children}
    </button>
  );
}

function IconButton({
  label,
  onClick,
  children,
  disabled = false,
  active = false,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        "grid h-9 w-9 place-items-center rounded-md text-white/85 transition hover:bg-white/15 hover:text-white disabled:cursor-not-allowed disabled:opacity-35",
        active && "bg-white/15 text-white",
      )}
    >
      {children}
    </button>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("rounded-md px-2 py-1 font-bold transition", active ? "bg-brand text-white" : "bg-white/10 text-white/75 hover:bg-white/20")}
    >
      {children}
    </button>
  );
}
