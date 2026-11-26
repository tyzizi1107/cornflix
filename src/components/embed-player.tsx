"use client";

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

/** Nom affiché du provider d'origine, dans la liste des sources du lecteur. */
import { PROVIDER_LABELS } from "@/lib/providers/labels";
import { PlayerSettings, type SettingsChoice } from "@/components/player-settings";
import { useLibrary } from "@/lib/library";

import { CheckIcon, ChevronDownIcon } from "@/components/icons";
import { DEFAULT_PREFERENCES } from "@/lib/preferences";
import { useAuth } from "@/components/auth/auth-provider";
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
  language: "vf" | "vostfr";
  languageLabel: string;
  quality: string | null;
  qualities: string[];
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

type EpisodeItem = {
  number: number;
  title: string | null;
  href: string;
  still?: string | null;
  runtime?: number | null;
  /** Langues réellement proposées, et numéro absolu de la série (coche). */
  hasVf?: boolean;
  hasVo?: boolean;
  absolute?: number | null;
};
type SeasonItem = { slug: string; name: string; number: number; episodes: EpisodeItem[] };

type Props = {
  animeId: string;
  /** Identifiant TMDB : c'est lui qui retrouve les sous-titres français. */
  tmdbId?: number | null;
  /** Identifiant IMDb : repères d'ouverture et de générique (IntroDB). */
  imdbId?: string | null;
  title: string;
  seasonSlug: string;
  seasonName: string;
  episodeNumber: number;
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
  animeId,
  tmdbId,
  imdbId,
  title,
  seasonSlug,
  seasonName,
  episodeNumber,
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
  const { saveEpisode, savePosition, progress } = useLibrary();

  /* ------------------------------ sources ------------------------------ */
  const [streams, setStreams] = useState<StreamItem[]>([]);
  /**
   * Langue réellement lue. La langue de l'URL n'est qu'une préférence : si sa
   * source ne répond pas, le lecteur bascule sur l'autre langue et l'interface
   * doit suivre, sinon le panneau annonce une langue et joue l'autre.
   */
  const [activeLanguage, setActiveLanguage] = useState<AnimeLanguage>(language);
  /** Langue du flux réellement retenu : c'est elle qui décide audio + sous-titres. */
  const [playedLanguage, setPlayedLanguage] = useState<AnimeLanguage>(language);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  // Sous-titres : état courant et verrou de choix, lisibles depuis l'effet du
  // flux (l'état React d'origine est déclaré plus bas).
  const subtitlesOnRef = useRef(false);
  const subsLockedRef = useRef(false);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  // Préférence du compte lue au rendu : sans `lang` dans l'URL, elle décide de
  // l'ordre des sources (la VF d'abord si elle existe).
  const preferredLanguage = useAuth().user?.preferences?.preferredLanguage;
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
  // L'URL n'est qu'un point de départ ; le choix du lecteur prime ensuite.
  const requestedLanguage: AnimeLanguage = languageOverride
    ?? (language === "vf" || language === "vostfr"
      ? language
      : accountPrefersVf
        ? "vf"
        : "vostfr");

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    setStreams([]);
    setIndex(0);
    setNotice(null);
    setActiveLanguage(requestedLanguage);
    const params = new URLSearchParams({ id: animeId, season: String(seasonNumber), episode: String(episodeNumber) });
    // Après une première recherche vide, on redemande directement aux sources.
    if (attempt > 0) params.set("force", "1");
    // La langue voulue part avec la demande : l'ordre des flux en dépend.
    params.set("prefer", requestedLanguage);
    fetch(`/api/streams?${params.toString()}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json() as StreamsPayload;
        if (!response.ok && !payload.streams?.length) throw new Error(payload.error ?? "Erreur des sources.");
        return payload;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        const ordered = [...(payload.streams ?? [])].sort((a, b) => {
          // Le classement suit la langue DEMANDÉE (préférence du compte
          // comprise) : un fichier à deux pistes est annoncé « VF », et il doit
          // passer devant quand c'est la VF qui est voulue.
          const languageRank = (stream: StreamItem) => (stream.language === requestedLanguage ? 0 : 1);
          const qualityRank = (stream: StreamItem) => Number.parseInt(stream.quality ?? "0", 10) || 0;
          return languageRank(a) - languageRank(b) || qualityRank(b) - qualityRank(a);
        });
        setStreams(ordered);
        setStatus(ordered.length > 0 ? "ready" : "empty");
        // Changement de langue : la liste arrive classée, on démarre sur un
        // flux de la langue demandée (sinon la bascule resterait sans effet).
        const wanted = ordered.findIndex((item) => item.language === requestedLanguage);
        setIndex(wanted >= 0 ? wanted : 0);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
        setStatus("error");
      });
    return () => controller.abort();
  }, [animeId, seasonNumber, episodeNumber, requestedLanguage, attempt]);

  const source = streams[index] ?? streams[0] ?? null;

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
    if (url.searchParams.has("lang")) {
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
  autoplayRef.current = autoplayOn;
  autoNextRef.current = autoNextOn;
  startMutedRef.current = startMutedOn;
  const changeSpeed = (value: number) => {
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
  /**
   * Qualités réellement encodées dans le flux, de la meilleure à la moins
   * bonne. Elles ne viennent plus d'une « autre source » : un seul fichier Miaw
   * porte 360p, 480p, 720p… et le lecteur choisit la variante.
   */
  const [levels, setLevels] = useState<Array<{ index: number; height: number; label: string }>>([]);
  /** Qualité choisie : `-1` = automatique (le lecteur suit la bande passante). */
  const [levelChoice, setLevelChoice] = useState<number>(-1);
  /** Cadrage de l'image : le lecteur garde ses bandes noires, remplit ou couvre. */
  const [fit, setFit] = useState<"contain" | "fill" | "cover">("contain");
  /**
   * Réglage « sous-titres automatiques » du compte : `true` = toujours actifs,
   * `false` = jamais, `null` = suivre la langue lue (VOSTFR sous-titré, VF non).
   */
  const subtitlesAuto = useAuth().user?.preferences?.subtitlesAuto ?? null;
  const subtitlesAutoRef = useRef<boolean | null>(subtitlesAuto);
  subtitlesAutoRef.current = subtitlesAuto;

  /** Piste audio choisie (index), `null` = piste par défaut du flux. */
  const [audioTrack, setAudioTrack] = useState<number | null>(null);
  /**
   * Langue audio voulue (`fr`, `ja`…), retenue d'un épisode à l'autre : sur
   * Vidzy un même fichier porte plusieurs langues, la VF n'est pas un fichier
   * séparé. `null` = pas encore de choix.
   */
  const [audioLanguage, setAudioLanguage] = useState<string | null>(
    () => (requestedLanguage === "vf" ? "fr" : "ja"),
  );
  /** Faux tant que l'utilisateur n'a pas choisi lui-même la piste audio. */
  const [audioPinned, setAudioPinned] = useState(false);
  const [episodePanel, setEpisodePanel] = useState(false);
  const [seasonMenuOpen, setSeasonMenuOpen] = useState(false);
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
  // Progression de la série, comme sur la fiche : l'épisode en cours garde sa
  // barre, les précédents portent une coche, et le numéro affiché est le
  // numéro absolu de la série.
  const progressEntry = progress[animeId];
  const progressSeason = progressEntry?.season ?? null;
  const progressEpisode = progressEntry?.episode ?? null;
  const watchedPercent = (() => {
    if (!progressEntry?.duration || !progressEntry.position) return null;
    return Math.min(100, Math.max(1, (progressEntry.position / progressEntry.duration) * 100));
  })();
  const remainingMinutes = progressEntry?.duration && progressEntry.position
    ? Math.max(1, Math.round((progressEntry.duration - progressEntry.position) / 60))
    : null;

  const resumeAt = useMemo(() => {
    if (!user || !user.preferences.playerResume) return 0;
    const entry = progress[animeId];
    if (!entry || entry.season !== seasonSlug || entry.episode !== episodeNumber) return 0;
    // Reprise « à la minute près » : on revient à la seconde exacte où la
    // lecture s'est arrêtée (plus d'arrondi volontaire à la minute).
    const position = typeof entry.position === "number" ? entry.position : 0;
    return position >= 5 ? Math.floor(position) : 0;
  }, [progress, animeId, seasonSlug, episodeNumber, user]);

  const isHls = source ? source.type === "hls" || /\.m3u8(?:[?#]|$)/i.test(source.url) : false;

  /**
   * Sous-titres français d'une autre source.
   *
   * Miaw n'annonce aucune piste de sous-titres : ses flux sont nus, et le seul
   * VTT qu'il sert ne contient que le titre et les cartons de fin. Sans ce
   * repli, la VOSTFR se regardait sans rien à lire. On va donc chercher le
   * fichier français chez TheSubtitleDB, par tmdbId (voir
   * `/api/sous-titres/fr`), et on l'ajoute comme une piste ordinaire.
   */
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
  const [externalSubs, setExternalSubs] = useState<{ language: string; label: string; url: string } | null>(null);
  const externalRequestedRef = useRef<string | null>(null);
  /**
   * Décalage (en secondes) entre le temps de la vidéo et celui du fichier de
   * sous-titres : `tempsFichier = tempsVidéo - décalage`.
   */
  const subtitleShiftRef = useRef(0);
  /** Adresse du fichier de sous-titres externe (seul à recevoir un décalage). */
  const externalUrlRef = useRef<string | null>(null);
  /** Pistes de sous-titres déclarées, lues par la boucle d'images (sans état périmé). */
  const subtitleOptionsRef = useRef<Array<{ language: string; label: string; url: string }>>([]);
  /** Libellé de la piste externe (« Français »), pour reconnaître la bonne piste. */
  const externalLabelRef = useRef<string | null>(null);
  /** Durée de l'épisode en cours, lue hors des effets (décalage des sous-titres). */
  const videoDurationRef = useRef(0);
  /** Vraie plage d'ouverture (IntroDB), lue hors des effets. */
  const introRangeRef = useRef<{ start: number; end: number } | null>(null);
  introRangeRef.current = introRange;
  videoDurationRef.current = duration;
  /** Derniers repères connus, lus hors des effets (décalage des sous-titres). */
  const markersRef = useRef(markers);
  markersRef.current = markers;

  // Pistes proposées : celles du provider (Vidzy : VF et VOSTFR partagent le
  // même fichier, la version n'est qu'un choix de piste) plus celles du flux.
  const subtitleOptions = useMemo(() => {
    // Une seule entrée « Français » : si le provider publie deux pistes (dont
    // une version catalane/anglaise), c'est la française qui compte, et
    // `/api/sous-titres` la traduit au besoin.
    const raw = source?.tracks?.subtitles ?? [];
    const frenchOnly = raw.filter((track) => /^fr/i.test(track.language));
    const list = frenchOnly.length ? frenchOnly : raw;
    // Une clé par piste : Vidzy publie deux pistes françaises (« Français
    // complet » et « Français »), qu'il faut pouvoir choisir séparément.
    const seen = new Set<string>();
    const unique = list.filter((track) => {
      const key = `${track.language}|${track.label}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
    // Le lecteur n'affiche que le français : les pistes catalane, japonaise,
    // arabe… publiées par le provider n'ont pas leur place dans les réglages.
    const french = unique.filter((track) => /^fr/i.test(track.language));
    const chosen = french.length ? french : unique.slice(0, 1);
    // Aucune piste exploitable dans le flux : on met la piste externe à sa
    // place, pour que le reste du lecteur (calque, réglages, choix retenu) la
    // traite comme n'importe quelle autre.
    if (chosen.length === 0 && externalSubs) return [externalSubs];
    // Le flux publie une piste « décorative » (titre + cartons de fin) : la
    // piste française complète passe devant.
    if (externalSubs) {
      const alreadyThere = chosen.some((track) => track.url === externalSubs.url);
      return alreadyThere ? chosen : [externalSubs, ...chosen];
    }
    return chosen;
    // Dépendances volontairement réduites : la piste externe doit exister dès
    // le premier rendu. Chrome ne charge une piste que si la vidéo a déjà un
    // flux ; on la pose donc AVANT que `source` n'arrive, et l'effet des
    // `<track>` la rejoue quand la source est là.
  }, [externalSubs, source?.tracks?.subtitles]);
  subtitleOptionsRef.current = subtitleOptions;
  const audioOptions = hlsAudio.length ? hlsAudio.map((track) => track.name) : source?.tracks?.audio ?? [];
  const audioLanguageCodes = hlsAudio.length
    ? hlsAudio.map((track) => track.lang)
    : source?.tracks?.audioLanguages ?? [];
  // Piste réellement demandée : le choix explicite (index) sinon la langue
  // mémorisée (c'est elle qui fait la VF).
  const wantedAudioIndex = (() => {
    if (!audioLanguageCodes.length) {
      // Le manifeste n'a pas encore publié ses pistes : on garde la valeur
      // courante, sauf si c'est la piste par défaut (0) alors que la VF est
      // demandée — sinon `null` fait retomber l'interface sur la position 0,
      // c'est-à-dire le japonais.
      return requestedLanguage === "vf" && audioTrack === 0 ? null : audioTrack;
    }
    // La langue mémorisée prime : elle est réappliquée à chaque nouveau flux.
    // Seul un choix explicite s'impose : sinon on laisse la piste déclarée par
    // le fichier (VOSTFR = japonaise, même si la langue mémorisée est `fr`).
    if (audioPinned && audioLanguage) {
      const position = audioLanguageCodes.indexOf(audioLanguage);
      if (position >= 0) return position;
    }
    if (audioTrack !== null) return audioTrack;
    // Aucun choix : la langue du flux décide. VOSTFR = piste japonaise,
    // VF = piste française ; à défaut, la piste marquée par défaut.
    // La langue DEMANDÉE décide (préférence du compte comprise) : sinon on
    // suivait la langue annoncée par le fichier, souvent VOSTFR, et la VF
    // choisie dans le compte ne s'appliquait jamais.
    const wantedCode = requestedLanguage === "vf" ? "fr" : "ja";
    const position = audioLanguageCodes.findIndex((code) => code.slice(0, 2).toLowerCase() === wantedCode);
    return position >= 0 ? position : null;
  })();

  const handleStreamError = useCallback(() => {
    if (index < streams.length - 1) {
      // On garde la minute atteinte : la source suivante reprend au même endroit.
      carryPosition.current = liveTime.current;
      setIndex((current) => current + 1);
      setNotice("Cette source ne répond pas — passage à la suivante.");
      return;
    }
    setNotice("Aucun lecteur n'a démarré. Nouvelle recherche des sources…");
    if (attempt < 2) {
      // force=1 : on redemande aux sources au lieu de lire le cache.
      setAttempt((current) => current + 1);
      return;
    }
    setAttempt((current) => current + 1);
  }, [index, streams.length, attempt]);

  // Mise en place du flux (HLS via hls.js, sinon lecture native).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !source) return;
    let destroyed = false;
    setError(null);
    setBuffering(true);
    resumeApplied.current = false;
    // Nouvelle source : les pistes précédentes ne valent plus rien.
    setHlsAudio([]);
    setAudioTrack(null);
    setAudioPinned(false);
    // Sous-titres : réglage du compte (préférence « Sous-titres automatiques »).
    // Par défaut ils suivent la langue lue — VOSTFR = japonais sous-titré, VF =
    // audio seul — mais un choix explicite dans les paramètres du lecteur gagne.
    // Un choix déjà fait (clic dans le menu, ou sous-titres auto déjà allumés)
    // prime : Vidzy change de fichier en cours de lecture, et chaque changement
    // remettait les sous-titres à zéro.
    if (subsLockedRef.current || subtitlesOnRef.current) {
      // On garde l'état courant.
    } else {
      setSubtitlesOn(subtitlesAutoRef.current ?? playedLanguage === "vostfr");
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
            setError("Ce navigateur ne peut pas lire ce flux.");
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
          const playable = source.masterUrl
            ? `/api/proxy?url=${encodeURIComponent(source.masterUrl)}&user-agent=${encodeURIComponent(BROWSER_UA_CLIENT)}`
            : source.proxyUrl;
          hls.loadSource(playable);
          hls.attachMedia(video);
          // Pistes audio du manifeste (Vidzy en déclare parfois plusieurs).
          hls.on(HlsLib.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
            const tracks = (data.audioTracks ?? []).map((track, position) => ({
              name: track.name || track.lang || `Piste ${position + 1}`,
              lang: (track.lang || "").slice(0, 2).toLowerCase(),
            }));
            // Une seule piste : inutile d'encombrer les réglages.
            setHlsAudio(tracks.length > 1 ? tracks : []);
          });
          const publishLevels = () => {
            const raw = (hls.levels ?? []).map((level, position) => ({
              index: position,
              height: level.height || 0,
              label: level.height ? `${level.height}p` : `${Math.round((level.bitrate || 0) / 1000)} kb/s`,
            }));
            // Une seule variante = aucune qualité à choisir.
            setLevels(raw.length > 1 ? [...raw].sort((a, b) => b.height - a.height) : []);
          };
          hls.on(HlsLib.Events.MANIFEST_PARSED, publishLevels);
          hls.on(HlsLib.Events.LEVEL_SWITCHED, publishLevels);
          hls.on(HlsLib.Events.MANIFEST_PARSED, () => {
            // hls.js démarre sur la piste par défaut (souvent le japonais) :
            // on applique tout de suite la langue demandée, sans attendre
            // l'effet qui dépend du re-rendu.
            try {
              const codes = (hls.audioTracks ?? []).map((track) => (track.lang || "").slice(0, 2).toLowerCase());
              const want = requestedLanguage === "vf" ? "fr" : "ja";
              const found = codes.findIndex((code) => code === want);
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
            if (!autoplayRef.current) return;
            void video.play().then(() => {
              if (!quietStartDone.current) {
                quietStartDone.current = true;
                if (startMuted) video.muted = false;
              }
            }).catch(() => {
              // Autoplay refusé : le lecteur attend un clic, sans message d'erreur.
            });
          });
          // Une coupure réseau n'est pas une source morte : on recharge la même
          // source plusieurs fois avant d'envisager la suivante.
          let networkRetries = 0;
          // Un buffer bloqué n'est PAS une erreur fatale : hls.js réessaie de
          // charger le segment tout seul. On ne fait donc rien ici — c'est ce
          // qui évitait de repartir au début quand la roue tournait longtemps.
          hls.on("hlsBufferStalledError" as never, (() => undefined) as never);
          hls.on(HlsLib.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            // Jeton du CDN expiré (403, « play limit » de Vidzy) : recharger
            // le même manifeste ne sert à rien — il faut un embed NEUF, donc
            // une nouvelle recherche de source, pas un `startLoad()`.
            const details = String((data as { details?: string }).details ?? "");
            const expired = /403|manifestLoadError|levelLoadError|fragLoadError/i.test(details)
              || /HTTP 403/.test(String((data as { response?: { code?: number } }).response?.code ?? ""));
            if (expired && data.type === HlsLib.ErrorTypes.NETWORK_ERROR) {
              setNotice("Le flux a expiré — nouvelle source…");
              handleStreamError();
              return;
            }
            if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR) {
              networkRetries += 1;
              if (networkRetries <= 6) {
                // On reprend à la position atteinte, jamais au début.
                window.setTimeout(() => hls.startLoad(liveTime.current || undefined), 800 * networkRetries);
                return;
              }
              setError("Le flux s'est interrompu.");
              handleStreamError();
              return;
            }
            // Erreur de média : une seule tentative de reprise, puis on change.
            if (networkRetries < 1) {
              networkRetries += 1;
              hls.recoverMediaError();
              return;
            }
            setError("Le flux s'est interrompu.");
            handleStreamError();
          });
        })
        .catch(() => setError("Lecteur HLS indisponible."));
      return () => {
        destroyed = true;
        hlsRef.current?.destroy();
        hlsRef.current = null;
      };
    }

    video.src = source.proxyUrl;
    const startMuted = startMutedRef.current;
    video.muted = startMuted;
    video.playbackRate = speedRef.current;
    if (autoplayRef.current) {
      void video.play().then(() => {
        if (!quietStartDone.current) {
          quietStartDone.current = true;
          if (startMuted) video.muted = false;
        }
      }).catch(() => undefined);
    }
    return () => {
      video.removeAttribute("src");
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.proxyUrl, source?.masterUrl, isHls, playedLanguage]);

  // La préférence du compte peut arriver APRÈS la recherche des flux (le
  // profil se charge en asynchrone) : on relance alors la demande, sinon
  // l'ordre des flux restait celui de la langue par défaut.
  const accountPrefRef = useRef(requestedLanguage);
  useEffect(() => {
    if (accountPrefRef.current === requestedLanguage) return;
    accountPrefRef.current = requestedLanguage;
    setAttempt((value) => value + 1);
  }, [requestedLanguage]);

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

  /**
   * Demande le fichier français quand le flux n'en publie aucun.
   *
   * Une seule requête par épisode : `externalRequestedRef` garde la clé en
   * cours, sinon chaque rendu relançait le téléchargement. Un épisode sans
   * sous-titres disponibles ne bloque rien : le lecteur continue sans.
   */
  useEffect(() => {
    // Miaw ne publie jamais de piste de sous-titres, et le seul VTT qu'il sert
    // est décoratif : on demande donc le fichier français dès le montage, sans
    // attendre la source. Chrome ne charge un <track> que sur une vidéo qui a
    // déjà un flux : plus tôt la piste est posée, plus tôt elle est lue.
    if (!tmdbId) return;
    // Clé sans la durée : elle arrive avec les métadonnées et relançait la
    // requête, chaque réponse étant annulée par le nettoyage de l'effet.
    const key = `${tmdbId}-${isMovie ? "movie" : `${seasonNumber}-${episodeNumber}`}`;
    if (externalRequestedRef.current === key) return;
    externalRequestedRef.current = key;
    // Le nettoyage ne doit PAS annuler la requête : le composant se remonte au
    // fil des métadonnées et la réponse arrivait toujours après l'annulation.
    void fetch(`/api/sous-titres/fr?${new URLSearchParams({
      tmdb: String(tmdbId),
      type: isMovie ? "movie" : "tv",
      s: String(seasonNumber),
      e: String(episodeNumber),
      ...(duration > 60 ? { d: String(Math.round(duration)) } : {}),
      ...(title ? { title } : {}),
    }).toString()}`)
      .then(async (response) => {
        // 204 = ce service n'a pas ce fichier : on le sait et on n'insiste pas.
        if (response.status !== 200) return null;
        const body = await response.text();
        return body.includes("-->") ? body : null;
      })
      .then((body) => {
        if (!body) return;
        const params = new URLSearchParams({
          tmdb: String(tmdbId),
          type: isMovie ? "movie" : "tv",
          s: String(seasonNumber),
          e: String(episodeNumber),
          ...(duration > 60 ? { d: String(Math.round(duration)) } : {}),
          ...(title ? { title } : {}),
        });
        externalLabelRef.current = "Français";
        // Adresse connue AVANT le calage : c'est elle qui décide, dans la boucle
        // d'images, si la piste affichée est ce fichier externe.
        externalUrlRef.current = `/api/sous-titres/fr?${params.toString()}`;
        setExternalSubs({ language: "fr", label: "Français", url: `/api/sous-titres/fr?${params.toString()}` });
      })
      .catch(() => null);
  }, [tmdbId, isMovie, seasonNumber, episodeNumber, duration, title]);

  /**
   * Décalage des sous-titres externes, calculé en lisant le VTT.
   *
   * Le fichier n'est pas calé sur le flux : son générique de début manque, et
   * il commence à 00:00 là où l'épisode commence à 01:44. On estime le décalage
   * en comparant le PREMIER repère d'ouverture connu (IntroDB, pour ce flux) à
   * la première réplique du fichier :
   *   - sans repère : on ne touche à rien (`shift = 0`) ;
   *   - avec repère : `shift = duréeOuverture − premièreRéplique`, borné à
   *     ±10 min pour ne jamais sauter d'un coup au milieu d'un épisode.
   * Mesuré sur Monstre S1E2 : ouverture IntroDB ≈ 224 s, première réplique à
   * 0,8 s → décalage ≈ 223 s, ce qui remet les répliques sous les images.
   */
  useEffect(() => {
    const url = externalSubs?.url;
    if (!url) {
      subtitleShiftRef.current = 0;
      externalUrlRef.current = null;
      return;
    }
    let alive = true;
    // `no-store` : en `force-cache`, une réponse 204 (aucun sous-titre) est
    // gardée et le VTT réellement disponible ensuite n'était plus lu.
    fetch(url, { cache: "no-store" })
      .then((response) => (response.ok ? response.text() : null))
      .then((body) => {
        if (!alive || !body) return;
        const firstCue = /(\d{2}):(\d{2}):(\d{2})[.,](\d{3})\s*-->/.exec(body);
        // Ancre = FIN de l'ouverture (repère IntroDB). C'est là que le générique
        // de début se termine, et c'est aussi ce que fait un fichier de
        // sous-titres : sa première réplique arrive quand l'ouverture est finie.
        // ⚠️ `markers.opening` vaut 90 s par DÉFAUT quand IntroDB ne répond
        // pas : s'en servir décalait le fichier de 80 s. On n'utilise que le
        // repère RÉEL (introRange, rempli seulement par une vraie réponse).
        const opening = introRangeRef.current?.end ?? 0;
        if (!firstCue || !Number.isFinite(opening) || opening <= 5) {
          subtitleShiftRef.current = 0;
          return;
        }
        const [h, m, s2, ms] = firstCue.slice(1, 5).map((value) => Number.parseInt(value, 10));
        const firstTime = h * 3600 + m * 60 + s2 + (ms || 0) / 1000;
        // Dernier repère du fichier : le décalage ne peut pas pousser le fichier
        // au-delà de la fin de l'épisode. Mesuré sur One Piece S1E1 : ouverture
        // à 28,8 s et première réplique à 8,4 s donneraient −20 s, alors que le
        // fichier est déjà calé — le vrai test est la durée.
        const lastStamp = [...body.matchAll(/(\d{2}):(\d{2}):(\d{2})[.,]\d{3}\s*-->/g)].at(-1);
        const lastTime = lastStamp
          ? Number(lastStamp[1]) * 3600 + Number(lastStamp[2]) * 60 + Number(lastStamp[3])
          : 0;
        const episode = videoDurationRef.current;
        // Un fichier de sous-titres commence à la première réplique, donc à la
        // fin de l'ouverture. Écart = cette fin moins le début du fichier.
        // Fichier déjà calé (fin du fichier ≈ fin de l'épisode) : rien à faire.
        // La comparaison porte sur la LONGUEUR du fichier, pas sur sa dernière
        // position : un sous-titre s'arrête avec la dernière réplique, souvent
        // 5 à 10 minutes avant la fin de l'épisode (One Piece : dernière
        // réplique à 24:20 pour un épisode de 25:00).
        const aligned = episode > 60 && lastTime > 0 && lastTime <= episode && lastTime >= episode - Math.max(900, episode * 0.4);
        const shift = aligned || !(opening > 5) ? 0 : opening - firstTime;
        subtitleShiftRef.current = Math.max(-600, Math.min(600, shift));
        // Le calage ne vaut que pour le fichier qui a servi à le calculer : une
        // piste intégrée au flux (`<track>` de la vidéo) est déjà synchrone, et
        // le lecteur ne lui applique aucun décalage.
        externalUrlRef.current = url;
        if (DEBUG_SUBS) console.log("[subs] shift", subtitleShiftRef.current.toFixed(1), "opening", opening, "première", firstTime.toFixed(1), "dernière", lastTime, "durée", episode, "calé", aligned);
      })
      .catch(() => {
        subtitleShiftRef.current = 0;
      });
    return () => {
      alive = false;
    };
    // `duration` est dans les dépendances : au premier passage la vidéo n'a pas
    // encore de durée, et le garde-fou « fichier déjà calé » ne pouvait pas
    // s'appliquer (mesuré : décalage de −80 s sur One Piece S1E1).
  }, [externalSubs?.url, mediaEpoch, duration]);

  // Qualité choisie : hls.js bascule sur la variante demandée. `-1` laisse le
  // lecteur suivre la bande passante (le plus sûr en 3G).
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls) return;
    hls.currentLevel = levelChoice;
    // Un choix explicite reste jusqu'au prochain épisode ; l'automatique est la
    // valeur par défaut, jamais mémorisée.
  }, [levelChoice, source?.proxyUrl, levels.length]);

  // Le provider peut publier plusieurs pistes : on garde la française, dont le
  // code (`fre`) et le libellé (`Français`) changent d'un épisode à l'autre.
  useEffect(() => {
    if (preferredSubtitleLanguage !== "auto") return;
    const french = subtitleOptions.find((option) => /^fr/i.test(option.language));
    if (!french) return;
    setSubtitleLang(french.language);
    setSubtitleLabel((current) => current ?? french.label);
  }, [subtitleOptions, preferredSubtitleLanguage]);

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
      // Sous-titres servis par `/api/sous-titres` : il récupère le VTT chez le
      // provider et le traduit en français quand la piste est en anglais (Vidzy
      // ne publie qu'une langue par épisode).
      const page = (option as { pageUrl?: string }).pageUrl;
      // Une piste venue de notre propre API n'a rien à faire dans le proxy :
      // `/api/sous-titres` attend un fichier chez un provider et n'accepte
      // qu'une URL absolue — il rejetait l'adresse relative, d'où un 400 et une
      // piste qui ne se chargeait jamais.
      const isLocal = option.url.startsWith("/api/sous-titres/fr");
      element.src = isLocal
        ? option.url
        : `/api/sous-titres?url=${encodeURIComponent(option.url)}${page ? `&page=${encodeURIComponent(page)}` : ""}`;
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
      // DÉCALAGE : les fichiers TheSubtitleDB ne sont pas calés sur le flux.
      // Mesuré sur Monstre S1E2 : répliques à 50:38 dans le fichier, 46:54 à
      // l'image (3 min 44 s d'écart, un générique de début absent du fichier).
      // On applique le décalage calculé pour cette source (voir l'effet plus
      // haut) : sans lui, le texte affiché ne correspondait pas du tout à ce
      // que disent les personnages.
      // Le décalage ne s'applique QUE si la piste affichée est le fichier
      // externe : une piste publiée par le flux est déjà synchrone.
      // Le repère n'est PAS le libellé : le flux publie souvent une piste nommée
      // « Français » comme la nôtre, et le calage du fichier externe
      // s'appliquait alors à une piste déjà synchrone (décalage de plusieurs
      // secondes). On ne décale que si l'adresse de la piste est celle du
      // fichier externe.
      // `TextTrack` n'expose pas son adresse : on retrouve la piste par son
      // libellé parmi les pistes déclarées, et on compare l'URL de celle-là.
      const activeLabel = active?.label ?? "";
      const declared = subtitleOptionsRef.current.find((option) => option.label === activeLabel);
      const isExternal = Boolean(externalUrlRef.current) && declared?.url === externalUrlRef.current;
      const shift = isExternal ? subtitleShiftRef.current : 0;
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

  // VOSTFR = version originale sous-titrée : si le réglage du compte ne dit rien
  // (« automatiques »), les sous-titres s'activent dès que les pistes arrivent.
  // Sans cela, `subtitlesOn` restait faux au premier rendu (aucune piste encore)
  // et rien ne l'allumait ensuite : c'est pourquoi ils n'apparaissaient jamais.
  useEffect(() => {
    if (subtitlesAuto !== null) return;
    if (subtitleOptions.length === 0) return;
    // Le choix de l'utilisateur (menu du lecteur) ne se rejoue pas.
    if (subsLockedRef.current) return;
    const wanted = playedLanguage === "vostfr";
    subsLockedRef.current = wanted;
    setSubtitlesOn(wanted);
    if (process.env.NODE_ENV !== "production") console.log("[subs] auto →", wanted, "depuis played=", playedLanguage);
  }, [subtitleOptions.length, playedLanguage, subtitlesAuto, mediaEpoch]);

  // Événements de la balise vidéo.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onLoaded = () => {
      setDuration(video.duration || 0);
      liveDuration.current = video.duration || 0;
      setBuffering(false);
      // Une source qui recharge remet la vitesse à 1 : on la rétablit.
      if (Math.abs(video.playbackRate - speedRef.current) > 0.01) video.playbackRate = speedRef.current;
      const wanted = carryPosition.current > 0 ? carryPosition.current : resumeAt;
      if (wanted > 0 && Number.isFinite(video.duration) && wanted < video.duration - 10) {
        video.currentTime = wanted;
        resumeApplied.current = true;
      }
      carryPosition.current = 0;
    };
    const onTime = () => {
      setCurrentTime(video.currentTime);
      liveTime.current = video.currentTime;
      liveDuration.current = video.duration || 0;
      refreshMarkers();
      // Position mémorisée toutes les 15 s, jamais à chaque image, et seulement
      // une fois quelques secondes réellement lues.
      if (video.currentTime >= 5 && Math.abs(video.currentTime - lastSaved.current) >= 15) {
        lastSaved.current = video.currentTime;
        savePosition(animeId, video.currentTime, video.duration);
      }
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => setBuffering(false);
    const onVolume = () => {
      setVolume(video.volume);
      setMuted(video.muted);
    };
    const onErrorEvent = () => {
      // Coupure passagère (réseau, buffer) : on ne saute pas de source, on réessaie.
      const code = video.error?.code;
      if (code === MediaError.MEDIA_ERR_NETWORK || code === MediaError.MEDIA_ERR_ABORTED) {
        setBuffering(true);
        window.setTimeout(() => {
          if (videoRef.current) void videoRef.current.play().catch(() => undefined);
        }, 1200);
        return;
      }
      setError("Lecture impossible.");
      handleStreamError();
    };
    const onEnded = () => {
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

    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("timeupdate", onTime);
    // Un saut dans la barre de progression ne déclenche pas `timeupdate` assez
    // vite : sans `seeked`, les boutons n'apparaissaient qu'à la lecture suivante.
    video.addEventListener("seeked", refreshMarkers);
    video.addEventListener("durationchange", refreshMarkers);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("volumechange", onVolume);
    video.addEventListener("error", onErrorEvent);
    video.addEventListener("ended", onEnded);
    return () => {
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("timeupdate", onTime);
    video.removeEventListener("seeked", refreshMarkers);
    video.removeEventListener("durationchange", refreshMarkers);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("volumechange", onVolume);
      video.removeEventListener("error", onErrorEvent);
      video.removeEventListener("ended", onEnded);
    };
  }, [animeId, resumeAt, savePosition, handleStreamError, nextHref, withLanguage, markers, refreshMarkersRef]);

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
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => undefined);
    else video.pause();
  }, []);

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
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min((video.duration || position) - 0.4, position));
    setCurrentTime(video.currentTime);
  }, []);

  const seekBy = useCallback((delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min((video.duration || 0) - 0.4, video.currentTime + delta));
  }, []);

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
   * Bascule VF ↔ VOSTFR : l'URL suit immédiatement la langue choisie
   * (`?lang=vf` / `?lang=vo`) sans recharger, puis on joue la source correspondante.
   * Le choix est gardé pour la suite de la série : les liens « épisode
   * suivant / précédent » réécrivent `?lang=` avec la langue réellement
   * regardée, qui prime alors sur la préférence du compte.
   */
  /**
   * Une piste dans cette langue existe-t-elle ? On regarde TOUS les flux de la
   * réponse : chez Vidzy c'est souvent le fichier « VF » qui porte aussi la
   * piste japonaise, et le fichier courant peut n'en déclarer aucune.
   */
  const audioLanguageAvailable = (code: "fr" | "ja") =>
    audioLanguageCodes.includes(code)
    || streams.some((item) => (item.tracks?.audioLanguages ?? []).includes(code));

  /**
   * Change de langue SANS toucher à l'URL : le choix est gardé dans l'état du
   * lecteur, enregistré dans les préférences du compte, et la liste des flux
   * est redemandée dans la langue voulue.
   */
  const switchLanguage = (next: AnimeLanguage) => {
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

  const toggleLanguage = () => {
    const other: AnimeLanguage = displayLanguage === "vf" ? "vostfr" : "vf";
    // Aucune source dans cette langue : on ne bascule pas, on explique
    // pourquoi (une langue absente des sources ne doit jamais être simulée).
    const hasOther = streams.some((item) => item.language === (other === "vf" ? "vf" : "vostfr"));
    if (!hasOther && !languageHrefs[other]) {
      // Rien n'est encore chargé pour cette langue : on la demande quand même
      // (les sources sont interrogées à la volée), et le lecteur dira si elle
      // n'existe pas.
      switchLanguage(other);
      return;
    }
    // La langue reste un réglage du lecteur : rien à écrire dans l'URL.

    // Vidzy ne sépare pas toujours VF et VOSTFR : le même fichier peut porter
    // plusieurs pistes audio. Basculer la langue, c'est alors changer de piste
    // audio — et la mémoriser pour les épisodes suivants.
    const wanted = other === "vf" ? "fr" : "ja";
    if (audioLanguageAvailable(wanted)) {
      setAudioPinned(true);
      setAudioLanguage(wanted);
      setAudioTrack(audioLanguageCodes.indexOf(wanted));
      setActiveLanguage(other);
      setLanguageOverride(other);
      menuOpenRef.current = false;
    setMenu(null);
      setNotice(other === "vf" ? "Piste française activée." : "Piste originale (sous-titres) activée.");
      void updatePreferences({ preferredLanguage: other });
      return;
    }

    const target = streams.findIndex((item) => item.language === (other === "vf" ? "vf" : "vostfr"));
    if (target >= 0) {
      setIndex(target);
      setActiveLanguage(other);
      setLanguageOverride(other);
      menuOpenRef.current = false;
    setMenu(null);
      void updatePreferences({ preferredLanguage: other });
      return;
    }
    // Aucun flux de cette langue pour l'instant : on la demande aux sources.
    switchLanguage(other);
  };

  /** L'autre langue est-elle disponible (source déjà chargée ou lien de la fiche) ? */
  const otherLanguage: AnimeLanguage = displayLanguage === "vf" ? "vostfr" : "vf";
  // On ne propose jamais une langue que la fiche ne possède pas : les langues
  // connues du catalogue font foi, sinon on retombe sur les flux chargés.
  const declaredLanguages = languageHrefs;
  const canSwitchLanguage = declaredLanguages[otherLanguage]
    ? true
    : streams.some((item) => item.language === (otherLanguage === "vf" ? "vf" : "vostfr"))
      // Même fichier, autre piste audio (Vidzy) : la bascule est réelle.
      || audioLanguageAvailable(otherLanguage === "vf" ? "fr" : "ja");

  /**
   * Sources de la langue regardée uniquement : VOSTFR si l'URL est en VO, VF si
   * elle est en VF. Le panneau « Source » ne propose jamais l'autre langue.
   */
  const sameLanguage = useMemo(() => {
    const counters = { vf: 0, vostfr: 0 } as Record<string, number>;
    return streams
      .filter((item) => item.language === (displayLanguage === "vf" ? "vf" : "vostfr"))
      .map((item) => {
        counters[item.language] = (counters[item.language] ?? 0) + 1;
        // Le nom du provider (Vidzy, Coflix…) accompagne le numéro : on sait
        // d'où vient le flux qu'on regarde.
        const providerLabel = PROVIDER_LABELS[item.provider ?? ""] ?? null;
        const name = providerLabel
          ? `Source ${counters[item.language]} · ${providerLabel}`
          : `Source ${counters[item.language]}`;
        return { stream: item, rank: counters[item.language]!, name };
      });
  }, [streams, displayLanguage]);

  /**
   * Choix de la source : une entrée par flux de la langue regardée, plus les
   * langues qui ont des sources. Choisir une source coupe la bascule
   * automatique vers l'épisode suivant du même provider.
   */
  const sourceChoices = useMemo(() => {
    const all: Array<{ stream: StreamItem; name: string; key: string }> = [];
    const counters = { vf: 0, vostfr: 0 } as Record<string, number>;
    for (const item of streams) {
      counters[item.language] = (counters[item.language] ?? 0) + 1;
      const providerLabel = PROVIDER_LABELS[item.provider ?? ""] ?? item.source ?? "Source";
      all.push({
        stream: item,
        key: `${item.provider ?? "src"}-${counters[item.language]}`,
        name: `${LANGUAGE_LABELS[item.language]} · ${providerLabel}${counters[item.language] > 1 ? ` ${counters[item.language]}` : ""}`,
      });
    }
    return all;
  }, [streams]);

  /**
   * Meilleure qualité annoncée par un flux (1080p, 720p…), lue dans sa liste
   * de qualités puis dans son libellé. `null` si le flux n'en annonce aucune.
   */
  function bestQuality(item: StreamItem): string | null {
    const list = (item.qualities ?? []).filter((value) => /^\d+p$/i.test(String(value)));
    if (list.length > 0) {
      return [...list].sort((a, b) => parseInt(b, 10) - parseInt(a, 10))[0] ?? null;
    }
    return item.quality && /^\d+p$/i.test(item.quality) ? item.quality : null;
  }

  /**
   * Les sources PROPOSÉES : uniquement celles de la langue regardée.
   * En VOSTFR on ne montre que les flux VOSTFR, en VF que les VF — un flux de
   * l'autre langue ne correspondrait pas aux sous-titres affichés.
   */
  const sourceSettings = useMemo(() => {
    const counters = { vf: 0, vostfr: 0 } as Record<string, number>;
    const out: Array<SettingsChoice & { index: number }> = [];
    streams.forEach((item, streamIndex) => {
      counters[item.language] = (counters[item.language] ?? 0) + 1;
      if (item.language !== displayLanguage) return;
      const providerLabel = PROVIDER_LABELS[item.provider ?? ""] ?? "Source";
      const number = counters[item.language]!;
      // Le lecteur précis (« Uqload », « Ansembed »…) vient de `source`, qui
      // vaut « Miaw · Uqload » : on ne garde que la partie après le point.
      const reader = (item.source ?? "").split("·").pop()?.trim();
      out.push({
        key: String(streamIndex),
        index: streamIndex,
        label: `${providerLabel}${reader && reader !== providerLabel ? ` · ${reader}` : ""}${number > 1 ? ` ${number}` : ""}`,
        // La langue est déjà celle de toute la liste (le panneau n'affiche que
        // la langue regardée) : la précision donne la qualité du flux, la plus
        // haute que le master annonce (sinon rien, plutôt qu'une ligne inutile).
        hint: bestQuality(item) ? `Qualité ${bestQuality(item)}` : undefined,
        active: streamIndex === index,
      });
    });
    return out;
  }, [streams, displayLanguage, index]);

  const languageChoices = useMemo(() => {
    const present = new Set(streams.map((item) => item.language));
    return (["vf", "vostfr"] as AnimeLanguage[]).map((value) => ({ value, present: present.has(value) }));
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
    setSeasonMenuOpen(false);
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

  return (
    <div
      ref={shellRef}
      className={cn("fixed inset-0 overflow-hidden bg-black", hide && "cursor-none")}
      onMouseMove={revealControls}
      onMouseLeave={() => playing && setControlsVisible(false)}
    >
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
      {introVisible && introRange && (
        <button
          type="button"
          onClick={() => seekTo(introRange.end + 0.5)}
          className="absolute bottom-[168px] left-4 z-30 flex items-center gap-2 rounded-md bg-white px-4 py-2.5 text-[12.5px] font-bold text-[#41009A] border border-[#41009A] shadow-lg transition hover:bg-[#41009A] hover:text-white"
        >
          Passer l'intro
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><path d="M4 4.5 13 12l-9 7.5Zm11.5 0H18V19.5h-2.5Z" /></svg>
        </button>
      )}

      {/* Épisode suivant : apparaît sur la fin de l'épisode, AVANT le
          générique de fin, pour ne pas attendre la fin du flux.
          Fond blanc, texte violet de marque. */}
      {showNextEpisode && nextHref && (
        <button
          type="button"
          onClick={() => { window.location.href = withLanguage(nextHref); }}
          className="absolute bottom-[168px] right-4 z-30 flex items-center gap-2 rounded-md bg-white px-4 py-2.5 text-[12.5px] font-bold text-[#41009A] border border-[#41009A] shadow-lg transition hover:bg-[#41009A] hover:text-white"
        >
          Épisode suivant
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><path d="M6 4.5 15 12l-9 7.5ZM16.5 4.5H19V19.5h-2.5Z" /></svg>
        </button>
      )}

      {/* Sous-titres : calque maison, texte blanc contouré noir, lisible sur
          n'importe quelle image, au-dessus de la barre de lecture. */}
      {subtitlesOn && cueText && (
        <div
          data-subtitle-overlay="1"
          className="pointer-events-none absolute inset-x-0 bottom-[86px] z-20 flex justify-center px-10"
        >
          <span
            data-subtitle-line="1"
            className="max-w-[85%] whitespace-pre-line text-center text-[clamp(18px,2.2vw,32px)] font-bold leading-snug text-white"
            style={{
              // Liseré noir de 2 px : le texte reste lisible sur une image
              // claire comme sur une image sombre. Une simple ombre portée
              // devient invisible sur les cartons de titre clairs.
              WebkitTextStroke: "2px #000",
              paintOrder: "stroke fill",
              textShadow: "0 3px 12px rgba(0,0,0,.85)",
            }}
          >
            {cueText}
          </span>
        </div>
      )}

      {buffering && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="h-12 w-12 animate-spin rounded-full border-2 border-white/25 border-t-white" />
        </div>
      )}

      {/* Chargement / absence de sources */}
      {/* Recherche des sources : une simple roue, centrée, sans texte */}
      {!source && status === "loading" && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
          <span
            role="status"
            aria-label="Recherche des sources"
            className="h-11 w-11 animate-spin rounded-full border-[3px] border-white/25 border-t-white/90"
          />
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
              onClick={() => setAttempt((current) => current + 1)}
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
      {source && (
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
          hide ? "pointer-events-none opacity-0" : "opacity-100",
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
              onClick={() => { if (previousHref) window.location.href = withLanguage(previousHref); }}
              disabled={!previousHref}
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
              onClick={() => { if (nextHref) window.location.href = withLanguage(nextHref); }}
              disabled={!nextHref}
              aria-label="Épisode suivant"
              title="Épisode suivant"
              className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <img src="/player-icons/suivant.svg" alt="" draggable={false} className="h-6 w-6" />
            </button>

            {/* Son : un clic coupe ou rétablit, la jauge s'ouvre au survol, à côté. */}
            <div
              className="group/son relative flex items-center gap-2"
              onMouseEnter={() => setVolumeOpen(true)}
              onMouseLeave={() => setVolumeOpen(false)}
            >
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
              {/* Jauge de volume : panneau sombre arrondi qui glisse au-dessus
                  de l'icône du son, jauge pleine largeur, pourcentage à droite.
                  Même dessin que la maquette (fond #1b1b1f, bord fin, ombre). */}
              <div
                className={cn(
                  "absolute bottom-[calc(100%+14px)] left-1/2 z-40 flex w-[260px] -translate-x-1/2 items-center gap-3 rounded-[14px] border border-white/10 bg-[#1b1b1f] px-4 py-3 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.9)] transition-all duration-150",
                  volumeOpen ? "pointer-events-auto translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0",
                )}
              >
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round((muted ? 0 : volume) * 100)}
                  onChange={(event) => changeVolume(Number(event.target.value) / 100)}
                  aria-label="Volume"
                  style={{ ["--level" as string]: `${Math.round((muted ? 0 : volume) * 100)}%` }}
                  className="player-volume h-[10px] flex-1"
                />
                <span className="w-9 shrink-0 text-right text-[11px] font-semibold tabular-nums text-white/85">
                  {Math.round((muted ? 0 : volume) * 100)} %
                </span>
              </div>
            </div>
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
                aria-label="Paramètres"
                title="Paramètres"
                className="grid h-6 w-6 place-items-center text-white transition hover:text-white/70"
              >
                <img src="/player-icons/parametres.svg" alt="" draggable={false} className="h-6 w-6" />
              </button>
              {menu === "settings" && (
                <PlayerSettings
                  language={LANGUAGE_LABELS[displayLanguage]}
                  sourceLabel={source?.source ?? "Chargement…"}
                  languages={languageChoices.map((entry) => ({
                    key: entry.value,
                    label: LANGUAGE_LABELS[entry.value],
                    hint: entry.present ? undefined : "Aucun flux chargé pour cette langue",
                    active: displayLanguage === entry.value,
                  }))}
                  sources={sourceSettings}
                  onSource={(key) => {
                    const target = Number(key);
                    if (Number.isFinite(target) && target >= 0) setIndex(target);
                    menuOpenRef.current = false;
    setMenu(null);
                  }}
                  qualities={[
                    { key: "-1", label: "Automatique", hint: "Suit la connexion", active: levelChoice === -1 },
                    ...levels.map((level) => ({
                      key: String(level.index),
                      label: level.label,
                      active: levelChoice === level.index,
                    })),
                  ]}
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
                  // Une seule qualité annoncée : le choix « Automatique » n'apporte
                  // rien, la section est masquée (la qualité réelle du flux est
                  // déjà affichée sous « Lecteur source »).
                  hasQualities={levels.length > 1}
                  hasSubtitles={subtitleOptions.length > 0}
                  hasToggles={Boolean(user)}
                  onLanguage={(key) => {
                    const next = key as AnimeLanguage;
                    if (next !== displayLanguage) switchLanguage(next);
                  }}
                  onQuality={(key) => setLevelChoice(Number(key))}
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
            className="absolute inset-0 z-[55] cursor-default bg-black/[0.62]"
          />
          {/* Colonne de la maquette Figma (167:328) : aucun fond propre, le
              décor est la vidéo assombrie. Elle s'arrête au-dessus de la barre
              de contrôle (bottom-[150px]) pour ne jamais la recouvrir. */}
          <aside
            ref={episodeListRef}
            style={{ fontFamily: PLAYER_FONT }}
            className="no-scrollbar absolute right-0 top-0 z-[60] flex w-[min(365px,100%)] flex-col overflow-y-auto bottom-[150px]"
          >
            {/* En-tête : sélecteur de saison 316×42, croix de fermeture à droite */}
            <div className="relative mt-[28px] shrink-0">
              <button
                type="button"
                onClick={() => { episodePanelRef.current = false; setEpisodePanel(false); }}
                aria-label="Fermer la liste des épisodes"
                className="absolute right-[10px] top-[5px] grid h-8 w-8 place-items-center text-white transition hover:text-white/70"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-7 w-7" aria-hidden="true">
                  <path d="m6 6 12 12M18 6 6 18" />
                </svg>
              </button>

              {!isMovie && seasons.length > 1 && (
                <div className="relative mt-0 w-[316px] max-w-[calc(100%-48px)]">
                  <button
                    type="button"
                    aria-label="Choisir une saison"
                    aria-haspopup="listbox"
                    aria-expanded={seasonMenuOpen}
                    onClick={() => setSeasonMenuOpen((open) => !open)}
                    className="relative flex h-[42px] w-full items-center justify-center rounded-lg border border-[#36303f] bg-[#221d30] px-11 text-[14px] font-semibold text-white transition hover:border-white/30"
                  >
                    <span className="truncate">{shownSeason?.name ?? seasonName}</span>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={cn("absolute right-3 top-1/2 h-6 w-6 -translate-y-1/2 transition-transform", seasonMenuOpen && "rotate-180")} aria-hidden="true">
                      <path d="m7 10 5 5 5-5" />
                    </svg>
                  </button>
                  {seasonMenuOpen && (
                    <div role="listbox" aria-label="Saisons" className="no-scrollbar absolute inset-x-0 top-full z-30 mt-2 max-h-64 overflow-y-auto rounded-lg border border-[#36303f] bg-[#221d30] p-1.5 shadow-[0_18px_45px_-15px_rgba(0,0,0,.9)]">
                      {seasons.map((item) => {
                        const selected = item.slug === (shownSeason?.slug ?? seasonSlugState);
                        return (
                          <button
                            key={item.slug}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => {
                              setSeasonSlugState(item.slug);
                              setSeasonMenuOpen(false);
                            }}
                            className={cn(
                              "flex min-h-10 w-full items-center justify-between gap-3 rounded-md px-3 text-left text-[13.5px] font-medium transition",
                              selected ? "bg-white/[0.10] text-white" : "text-white/70 hover:bg-white/[0.06] hover:text-white",
                            )}
                          >
                            <span className="truncate">{item.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Liste : une ligne par épisode, 150 px de haut */}
            <div className="mt-3 pb-6">
              {(shownSeason?.episodes ?? episodes).map((item) => {
                const active = shownSeason?.slug === activeSeasonSlug && item.number === episodeNumber;
                const number = item.absolute ?? item.number;
                const seen =
                  progressSeason !== null &&
                  progressEpisode !== null &&
                  shownSeason?.slug === progressSeason &&
                  item.number < progressEpisode;
                const started =
                  progressSeason === shownSeason?.slug && progressEpisode === item.number;
                const percent = started ? watchedPercent ?? 100 : seen ? 100 : null;
                const remaining = started ? remainingMinutes : null;
                return (
                  <Link
                    key={`${shownSeason?.slug}-${item.number}`}
                    href={withLanguage(item.href)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "group mb-[12px] block w-[277px] max-w-[calc(100%-23px)] pl-0 ml-[23px] transition",
                      active && "[&>span:first-child]:ring-2 [&>span:first-child]:ring-brand",
                    )}
                  >
                    {/* Vignette 277×116 avec fondu vers le bas */}
                    <span className="relative block h-[116px] w-full overflow-hidden rounded-lg bg-white/[0.05]">
                      {item.still ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.still}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className={cn(
                            "h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]",
                            hideEpisodeImages && "scale-110 blur-xl",
                          )}
                        />
                      ) : (
                        <span className="grid h-full w-full place-items-center text-[28px] font-semibold text-white/20">
                          {String(number).padStart(2, "0")}
                        </span>
                      )}
                      <span className="pointer-events-none absolute inset-0 rounded-lg bg-[linear-gradient(180deg,rgba(9,5,17,0)_0%,rgba(9,5,17,0.05)_50%,rgba(9,5,17,0.95)_100%)]" />

                      {/* Bouton lecture 30 px, ou coche sur un épisode vu */}
                      <span
                        className={cn(
                          "absolute bottom-[17px] left-[8px] grid h-[30px] w-[30px] place-items-center rounded-full shadow-[0_0_4px_0_rgba(0,0,0,0.4)]",
                          seen ? "bg-brand text-white" : "bg-white text-brand",
                        )}
                      >
                        {seen ? (
                          <CheckIcon className="h-4 w-4" />
                        ) : (
                          <svg viewBox="0 0 24 24" className="h-[13px] w-[13px] fill-current" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
                        )}
                      </span>

                      {/* « Il reste X min » à droite du bouton */}
                      {remaining !== null && (
                        <span className="absolute bottom-[24px] left-[45px] text-[12px] font-medium leading-[14.5px] text-white">
                          Il reste {remaining} min
                        </span>
                      )}

                      {/* Piste de progression 3 px */}
                      {percent !== null && (
                        <span className="absolute inset-x-[8px] bottom-[11px] h-[3px] rounded-sm bg-[#544d60]">
                          <span className="block h-full rounded-sm bg-brand" style={{ width: `${percent}%` }} />
                        </span>
                      )}
                    </span>

                    {/* Libellé sous la vignette */}
                    <span className="mt-[8px] block truncate text-[16px] font-semibold leading-[19.4px] text-white [text-shadow:-1px_0_#000,1px_0_#000,0_-1px_#000,0_1px_#000]">
                      Ép. {number}
                      {showEpisodeDetails && item.title ? ` · ${item.title}` : ""}
                    </span>
                  </Link>
                );
              })}
              {(shownSeason?.episodes ?? episodes).length === 0 && (
                <p className="px-3 py-8 text-center text-[12px] text-white/40">Aucun épisode dans cette saison.</p>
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
