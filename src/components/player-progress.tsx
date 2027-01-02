"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type Hls from "hls.js";

import { cn } from "@/lib/utils";

type Props = {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** URL déjà proxifiée du flux (master HLS ou média direct). */
  playableUrl: string | null;
  isHls: boolean;
  duration: number;
  currentTime: number;
  /** Décalage du média quand le flux contient plusieurs épisodes. */
  startAt?: number;
  disabled?: boolean;
  formatTime: (seconds: number, showHours?: boolean) => string;
  /** Affiche le temps écoulé à gauche et la durée totale à droite, au-dessus de la barre. */
  showTimeLabels?: boolean;
  /** Plages colorées sur la barre : générique d'ouverture et de fin. */
  segments?: Array<{ start: number; end: number; color: string }>;
};

/** Largeur de la vignette (w-44 = 176 px) : demi-largeur pour le bornage. */
const PREVIEW_HALF_WIDTH = 88;
/** Intervalle minimal entre deux déplacements réels de la tête de lecture. */
const SEEK_INTERVAL_MS = 90;
/** Délai avant de charger l'aperçu, pour ne pas démarrer sur un simple survol. */
const PREVIEW_HOVER_DELAY_MS = 140;

function clampTime(value: number, duration: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(0, value), Math.max(0, duration - 0.05));
}

export function PlayerProgress({
  videoRef,
  playableUrl,
  isHls,
  duration,
  currentTime,
  startAt = 0,
  disabled = false,
  formatTime,
  showTimeLabels = false,
  segments = [],
}: Props) {
  const clipStart = Math.max(0, Number(startAt) || 0);
  const trackRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const previewHlsRef = useRef<Hls | null>(null);

  const scrubbingRef = useRef(false);
  const scrubTimeRef = useRef<number | null>(null);
  const resumeAfterScrubRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const seekTimerRef = useRef<number | null>(null);
  const lastSeekAtRef = useRef(0);

  const previewActiveRef = useRef(false);
  const previewReadyRef = useRef(false);
  const previewBrokenRef = useRef(false);
  const previewTargetRef = useRef<number | null>(null);
  const previewSeekTimerRef = useRef<number | null>(null);
  const previewStartTimerRef = useRef<number | null>(null);

  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [hover, setHover] = useState<{ time: number; percent: number } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  const displayTime = scrubTime ?? currentTime;
  const displayPercent = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;
  const showPreview = hover !== null && duration > 0;

  // Piste de la barre : partie lue en rouge, puis les plages colorées
  // (intro/outro) sur le reste, comme sur un lecteur de streaming.
  const trackBackground = useMemo(() => {
    if (!duration || duration <= 0 || !segments.length) return undefined;
    const clamp = (value: number) => Math.min(100, Math.max(0, (value / duration) * 100));
    const ranges = segments
      .map((segment) => ({ ...segment, from: clamp(segment.start), to: clamp(segment.end) }))
      .filter((segment) => segment.to > segment.from)
      .sort((a, b) => a.from - b.from);
    if (!ranges.length) return undefined;
    const base = "rgba(255,255,255,.32)";
    const parts: string[] = [];
    let cursor = 0;
    for (const range of ranges) {
      const from = Math.max(cursor, range.from);
      if (range.to <= from) continue;
      if (from > cursor) parts.push(`${base} ${cursor}%, ${base} ${from}%`);
      parts.push(`${range.color} ${from}%, ${range.color} ${range.to}%`);
      cursor = range.to;
    }
    if (cursor < 100) parts.push(`${base} ${cursor}%, ${base} 100%`);
    if (!parts.length) return undefined;
    const played = `var(--player-accent) ${displayPercent}%`;
    return (
      `linear-gradient(to right, ${played}, transparent ${displayPercent}%, transparent 100%), ` +
      `linear-gradient(to right, ${parts.join(", ")})`
    );
  }, [duration, segments, displayPercent]);

  /* ----------------------------- flux vidéo ----------------------------- */
  const flushSeek = useCallback(() => {
    if (seekTimerRef.current !== null) {
      window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
    }
    const target = pendingSeekRef.current;
    const video = videoRef.current;
    if (target === null || !video) return;
    lastSeekAtRef.current = performance.now();
    try {
      video.currentTime = clipStart + target;
    } catch {
      // Média pas encore prêt : la prochaine interaction réessaiera.
    }
  }, [videoRef, clipStart]);

  /** Déplace la vidéo pendant le glissement, sans la bombarder de seeks. */
  const scheduleSeek = useCallback((time: number, immediate = false) => {
    pendingSeekRef.current = time;
    if (immediate) {
      flushSeek();
      return;
    }
    if (seekTimerRef.current !== null) return;
    const wait = Math.max(0, SEEK_INTERVAL_MS - (performance.now() - lastSeekAtRef.current));
    seekTimerRef.current = window.setTimeout(() => {
      seekTimerRef.current = null;
      flushSeek();
    }, wait);
  }, [flushSeek]);

  useEffect(() => () => {
    if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
    if (previewSeekTimerRef.current !== null) window.clearTimeout(previewSeekTimerRef.current);
    if (previewStartTimerRef.current !== null) window.clearTimeout(previewStartTimerRef.current);
  }, []);

  /* ------------------------------ aperçu ------------------------------- */
  const applyPreviewTargetNow = useCallback(() => {
    const video = previewVideoRef.current;
    const target = previewTargetRef.current;
    if (!video || target === null || !previewReadyRef.current || video.readyState < 1) return;
    try {
      video.currentTime = clipStart + target;
    } catch {
      // Le média d'aperçu n'est pas encore prêt à se déplacer.
    }
  }, [clipStart]);

  const seekPreview = useCallback((time: number) => {
    previewTargetRef.current = time;
    if (!previewReadyRef.current || previewSeekTimerRef.current !== null) return;
    previewSeekTimerRef.current = window.setTimeout(() => {
      previewSeekTimerRef.current = null;
      applyPreviewTargetNow();
    }, 100);
  }, [applyPreviewTargetNow]);

  const startPreview = useCallback((target: number) => {
    const video = previewVideoRef.current;
    if (!video || !playableUrl || previewActiveRef.current || previewBrokenRef.current) return;
    previewActiveRef.current = true;
    previewReadyRef.current = false;
    previewTargetRef.current = target;
    setPreviewLoading(true);
    setPreviewFailed(false);
    video.muted = true;
    video.preload = "auto";

    const markReady = () => {
      if (!previewActiveRef.current || !previewVideoRef.current) return;
      previewReadyRef.current = true;
      applyPreviewTargetNow();
    };

    if (isHls) {
      void import("hls.js")
        .then(({ default: HlsLib }) => {
          if (!previewActiveRef.current || !previewVideoRef.current) return;
          if (!HlsLib.isSupported()) {
            if (previewVideoRef.current.canPlayType("application/vnd.apple.mpegurl")) {
              previewVideoRef.current.addEventListener("loadedmetadata", markReady, { once: true });
              previewVideoRef.current.src = playableUrl;
              previewVideoRef.current.load();
              return;
            }
            previewActiveRef.current = false;
            previewBrokenRef.current = true;
            setPreviewLoading(false);
            setPreviewFailed(true);
            return;
          }
          const hls = new HlsLib({
            enableWorker: true,
            autoStartLoad: false,
            startPosition: clipStart + target,
            maxBufferLength: 8,
            maxMaxBufferLength: 16,
            maxBufferSize: 8 * 1024 * 1024,
            capLevelToPlayerSize: true,
            testBandwidth: false,
          });
          previewHlsRef.current = hls;
          let started = false;
          hls.on(HlsLib.Events.MANIFEST_PARSED, () => {
            if (!previewActiveRef.current || previewHlsRef.current !== hls) return;
            previewReadyRef.current = true;
            const pending = previewTargetRef.current ?? target;
            if (!started) {
              started = true;
              try {
                hls.startLoad(Math.max(0, clipStart + pending));
              } catch {
                // hls.js relancera au prochain déplacement.
              }
            }
            applyPreviewTargetNow();
          });
          hls.on(HlsLib.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            hls.destroy();
            if (previewHlsRef.current === hls) previewHlsRef.current = null;
            if (!previewActiveRef.current) return;
            previewActiveRef.current = false;
            previewReadyRef.current = false;
            previewBrokenRef.current = true;
            setPreviewLoading(false);
            setPreviewFailed(true);
          });
          hls.attachMedia(previewVideoRef.current);
          hls.loadSource(playableUrl);
        })
        .catch(() => {
          if (!previewActiveRef.current) return;
          previewActiveRef.current = false;
          previewBrokenRef.current = true;
          setPreviewLoading(false);
          setPreviewFailed(true);
        });
    } else {
      video.addEventListener("loadedmetadata", markReady, { once: true });
      video.src = playableUrl;
      video.load();
    }
  }, [applyPreviewTargetNow, clipStart, isHls, playableUrl]);

  const requestPreview = useCallback((time: number, immediate = false) => {
    if (!playableUrl || previewBrokenRef.current) return;
    previewTargetRef.current = time;
    if (previewActiveRef.current) {
      if (previewReadyRef.current) seekPreview(time);
      return;
    }
    if (immediate) {
      if (previewStartTimerRef.current !== null) {
        window.clearTimeout(previewStartTimerRef.current);
        previewStartTimerRef.current = null;
      }
      startPreview(time);
      return;
    }
    if (previewStartTimerRef.current !== null) return;
    previewStartTimerRef.current = window.setTimeout(() => {
      previewStartTimerRef.current = null;
      const target = previewTargetRef.current;
      if (target !== null) startPreview(target);
    }, PREVIEW_HOVER_DELAY_MS);
  }, [playableUrl, seekPreview, startPreview]);

  // Nouvelle source : l'aperçu précédent ne vaut plus rien.
  useEffect(() => {
    setHover(null);
    setScrubTime(null);
    setPreviewLoading(false);
    setPreviewFailed(false);
    previewActiveRef.current = false;
    previewReadyRef.current = false;
    previewBrokenRef.current = false;
    previewTargetRef.current = null;
    if (previewStartTimerRef.current !== null) {
      window.clearTimeout(previewStartTimerRef.current);
      previewStartTimerRef.current = null;
    }
    if (previewSeekTimerRef.current !== null) {
      window.clearTimeout(previewSeekTimerRef.current);
      previewSeekTimerRef.current = null;
    }
    previewHlsRef.current?.destroy();
    previewHlsRef.current = null;
    const video = previewVideoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
    return () => {
      previewActiveRef.current = false;
      previewReadyRef.current = false;
      if (previewStartTimerRef.current !== null) {
        window.clearTimeout(previewStartTimerRef.current);
        previewStartTimerRef.current = null;
      }
      if (previewSeekTimerRef.current !== null) {
        window.clearTimeout(previewSeekTimerRef.current);
        previewSeekTimerRef.current = null;
      }
      previewHlsRef.current?.destroy();
      previewHlsRef.current = null;
      const current = previewVideoRef.current;
      if (current) {
        current.pause();
        current.removeAttribute("src");
        current.load();
      }
    };
  }, [playableUrl, isHls]);

  // Événements du média d'aperçu : on n'affiche la vignette qu'une fois
  // l'image demandée réellement disponible.
  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video) return;
    const onMeta = () => {
      if (previewReadyRef.current) applyPreviewTargetNow();
    };
    const onLoaded = () => {
      const target = previewTargetRef.current;
      if (!previewActiveRef.current || target === null) return;
      if (Math.abs(video.currentTime - (clipStart + target)) < 1.5) {
        setPreviewLoading(false);
        setPreviewFailed(false);
      }
    };
    const onSeeked = () => {
      if (!previewActiveRef.current) return;
      setPreviewLoading(false);
      setPreviewFailed(false);
    };
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("loadeddata", onLoaded);
    video.addEventListener("seeked", onSeeked);
    return () => {
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("seeked", onSeeked);
    };
  }, [applyPreviewTargetNow, clipStart]);

  // Une fois le seek terminé, le temps courant rattrape la position glissée.
  useEffect(() => {
    if (scrubbingRef.current || scrubTime === null) return;
    if (Math.abs(currentTime - scrubTime) < 0.6) setScrubTime(null);
  }, [currentTime, scrubTime]);

  /* ---------------------------- interactions --------------------------- */
  const timeFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || duration <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * duration;
  };

  const hoverAt = (time: number, immediate = false) => {
    const clamped = clampTime(time, duration);
    setHover({
      time: clamped,
      percent: duration > 0 ? (clamped / duration) * 100 : 0,
    });
    requestPreview(clamped, immediate);
  };

  const updateScrub = (time: number, immediate = false) => {
    const clamped = clampTime(time, duration);
    scrubTimeRef.current = clamped;
    pendingSeekRef.current = clamped;
    setScrubTime(clamped);
    setHover({
      time: clamped,
      percent: duration > 0 ? (clamped / duration) * 100 : 0,
    });
    scheduleSeek(clamped, immediate);
    requestPreview(clamped, true);
  };

  /** Le pointeur est-il sur la barre elle-même (et pas sur sa marge ou les temps) ? */
  const isOnTrack = (clientY: number) => {
    const rect = inputRef.current?.getBoundingClientRect();
    if (!rect) return false;
    return clientY >= rect.top && clientY <= rect.bottom;
  };

  const clearHoverPreview = () => {
    setHover(null);
    if (!previewActiveRef.current) {
      if (previewStartTimerRef.current !== null) {
        window.clearTimeout(previewStartTimerRef.current);
        previewStartTimerRef.current = null;
      }
      previewTargetRef.current = null;
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || duration <= 0) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // Un clic sur les temps ou dans la marge ne doit pas déplacer la lecture.
    if (!isOnTrack(event.clientY)) return;
    event.preventDefault();
    inputRef.current?.focus({ preventScroll: true });
    scrubbingRef.current = true;
    const time = timeFromClientX(event.clientX);
    const video = videoRef.current;
    resumeAfterScrubRef.current = Boolean(video && !video.paused);
    if (resumeAfterScrubRef.current) video?.pause();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture indisponible : les événements continuent sur la barre.
    }
    updateScrub(time, true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || duration <= 0) return;
    if (event.pointerType === "touch" && !scrubbingRef.current) return;
    if (scrubbingRef.current) {
      updateScrub(timeFromClientX(event.clientX));
      return;
    }
    // L'aperçu ne se déploie que lorsque le pointeur est réellement sur la barre.
    if (!isOnTrack(event.clientY)) {
      clearHoverPreview();
      return;
    }
    hoverAt(timeFromClientX(event.clientX));
  };

  const finishScrub = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    const time = cancelled ? (scrubTimeRef.current ?? 0) : timeFromClientX(event.clientX);
    const clamped = clampTime(time, duration);
    scrubTimeRef.current = clamped;
    pendingSeekRef.current = clamped;
    setScrubTime(clamped);
    setHover({
      time: clamped,
      percent: duration > 0 ? (clamped / duration) * 100 : 0,
    });
    flushSeek();
    requestPreview(clamped, true);
    if (resumeAfterScrubRef.current) {
      resumeAfterScrubRef.current = false;
      const video = videoRef.current;
      if (video) void video.play().catch(() => undefined);
    }
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Déjà relâchée par le navigateur.
    }
    const rect = trackRef.current?.getBoundingClientRect();
    const inside = Boolean(rect
      && event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom);
    if (cancelled || event.pointerType === "touch" || !inside) setHover(null);
    window.setTimeout(() => {
      if (!scrubbingRef.current) setScrubTime((current) => (current === clamped ? null : current));
    }, 3000);
  };

  const handlePointerLeave = (event: React.PointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current || event.pointerType === "touch") return;
    clearHoverPreview();
  };

  const handleRangeChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled || scrubbingRef.current) return;
    const time = clampTime(Number(event.target.value), duration);
    scrubTimeRef.current = time;
    pendingSeekRef.current = time;
    setScrubTime(time);
    setHover(null);
    flushSeek();
    if (!previewActiveRef.current) {
      if (previewStartTimerRef.current !== null) {
        window.clearTimeout(previewStartTimerRef.current);
        previewStartTimerRef.current = null;
      }
      previewTargetRef.current = null;
    }
  };

  return (
    <div
      ref={trackRef}
      className={cn("relative -mt-5 touch-none select-none pt-5", disabled && "pointer-events-none opacity-60")}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishScrub(event, false)}
      onPointerCancel={(event) => finishScrub(event, true)}
      onPointerLeave={handlePointerLeave}
    >
      {showTimeLabels && (
        <div className="pointer-events-none mb-1 flex items-end justify-between gap-2">
          <span className="text-[14px] font-semibold leading-none tabular-nums tracking-wide text-white [text-shadow:0_2px_8px_rgba(0,0,0,.9)] sm:text-[16px]">
            {formatTime(displayTime, duration >= 3600)}
          </span>
          <span className="text-[14px] font-medium leading-none tabular-nums tracking-wide text-white/75 [text-shadow:0_2px_8px_rgba(0,0,0,.9)] sm:text-[16px]">
            {formatTime(duration, duration >= 3600)}
          </span>
        </div>
      )}
      <input
        ref={inputRef}
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={Math.min(duration || 0, Math.max(0, displayTime))}
        aria-label="Progression"
        aria-valuetext={formatTime(displayTime, duration >= 3600)}
        disabled={disabled}
        onChange={handleRangeChange}
        style={{
          ["--played" as string]: `${displayPercent}%`,
          ...(trackBackground ? { ["--track-bg" as string]: trackBackground } : {}),
        }}
        className="player-progress relative z-10 block"
      />

      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute bottom-[18px] z-50 w-44 -translate-x-1/2 overflow-hidden rounded-xl border border-white/20 bg-black/90 shadow-[0_12px_32px_rgba(0,0,0,.65)] transition-opacity duration-100",
          showPreview ? "opacity-100" : "opacity-0",
        )}
        style={{
          left: `clamp(${PREVIEW_HALF_WIDTH}px, ${showPreview ? hover!.percent : 0}%, calc(100% - ${PREVIEW_HALF_WIDTH}px))`,
        }}
      >
        <div className="relative aspect-video w-full bg-black">
          <video
            ref={previewVideoRef}
            muted
            playsInline
            preload="metadata"
            tabIndex={-1}
            className="pointer-events-none h-full w-full object-cover"
          />
          {showPreview && previewLoading && !previewFailed && (
            <span className="absolute inset-0 grid place-items-center bg-black/40">
              <span className="size-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            </span>
          )}
          {showPreview && previewFailed && (
            <span className="absolute inset-0 grid place-items-center bg-black/60 px-2 text-center text-[10px] font-medium text-white/75">
              Aperçu indisponible
            </span>
          )}
        </div>
        <div className="flex items-center justify-center px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white">
          {showPreview ? formatTime(hover!.time, duration >= 3600) : "00:00"}
        </div>
      </div>
    </div>
  );
}
