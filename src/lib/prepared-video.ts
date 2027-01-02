"use client";

import type Hls from "hls.js";
import type { LoaderCallbacks, LoaderConfiguration, LoaderContext, LoaderResponse, LoaderStats } from "hls.js";
import { selectHlsAudio } from "./hls-audio-selection";
import { isIncompleteDuration } from "./stream-duration";
import type { StreamItem } from "./player-stream-cache";

const MAX_BYTES = 28 * 1024 * 1024;
const TTL = 100_000;
type BufferedResponse = { response: LoaderResponse; stats: LoaderStats; bytes: number; at: number };
const buffered = new Map<string, BufferedResponse>();
let bytes = 0;
let warming: Promise<void> | null = null;
let warmingTarget: { key: string; position: number } | null = null;
let warmingPriority = 0;
let cancelWarming: (() => void) | null = null;
const prepared = new Map<string, { position: number; at: number }>();
let queued: { source: StreamItem; position: number; priority: number } | null = null;

function keyFor(context: LoaderContext) {
  return JSON.stringify([context.url, context.rangeStart, context.rangeEnd, context.responseType]);
}
function remove(key: string) {
  const item = buffered.get(key);
  if (item) bytes -= item.bytes;
  buffered.delete(key);
}
function copy(response: LoaderResponse): LoaderResponse {
  return { ...response, data: response.data instanceof ArrayBuffer ? response.data.slice(0) : response.data };
}

/** Réutilise les playlists et fragments téléchargés pendant le générique. */
export function preparedHlsLoader(lib: typeof Hls, record = false): typeof Hls.DefaultConfig.loader {
  const Base = lib.DefaultConfig.loader;
  return class extends Base {
    load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>) {
      const key = keyFor(context);
      const entry = buffered.get(key);
      if (entry && Date.now() - entry.at < TTL) {
        this.context = context;
        Object.assign(this.stats, structuredClone(entry.stats), { aborted: false });
        const now = performance.now();
        const elapsed = Math.max(1, entry.stats.loading.end - entry.stats.loading.start);
        this.stats.loading = { ...this.stats.loading, start: now - elapsed, first: now, end: now };
        queueMicrotask(() => {
          if (this.context === context && !this.stats.aborted)
            callbacks.onSuccess(copy(entry.response), this.stats, context, null);
        });
        return;
      }
      if (entry) remove(key);
      super.load(context, config, {
        ...callbacks,
        onSuccess: (response, stats, ctx, details) => {
          const size = typeof response.data === "string" ? response.data.length * 2 : response.data instanceof ArrayBuffer ? response.data.byteLength : 0;
          // Inclure uniquement de petites playlists et les premiers fragments.
          if (record && size > 0 && size <= MAX_BYTES) {
            remove(key);
            while (bytes + size > MAX_BYTES && buffered.size) {
              remove(buffered.keys().next().value!);
              // Un tampon annoncé prêt peut avoir été évincé par cette limite.
              prepared.clear();
            }
            buffered.set(key, { response: copy(response), stats: structuredClone(stats), bytes: size, at: Date.now() });
            bytes += size;
          }
          callbacks.onSuccess(response, stats, ctx, details);
        },
      });
    }
  };
}

export function prepareVideo(source: StreamItem, resumePosition = 0, priority = 2): Promise<void> {
  const url = source.masterUrl ?? source.proxyUrl;
  const position = Number.isFinite(resumePosition) ? Math.max(0, Math.floor(resumePosition)) : 0;
  const key = JSON.stringify([url, source.language]);
  const now = Date.now();
  for (const [item, entry] of prepared) if (now - entry.at >= TTL) prepared.delete(item);
  const known = prepared.get(key);
  if ((known && position >= known.position && position <= known.position + 3) || source.type === "dash") return Promise.resolve();
  if (warming) {
    if (warmingTarget?.key === key && Math.abs(warmingTarget.position - position) <= 3) {
      warmingPriority = Math.max(warmingPriority, priority);
      return warming;
    }
    if (queued && queued.priority > priority) return warming;
    const next = { source, position, priority };
    queued = next;
    if (priority > warmingPriority || (priority >= 4 && priority === warmingPriority)) cancelWarming?.();
    return warming.then(() => {
      if (queued !== next) return;
      queued = null;
      return prepareVideo(source, position, priority);
    });
  }
  warmingTarget = { key, position };
  warmingPriority = priority;
  const task = (async () => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    let hls: Hls | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>(resolve => {
        let finished = false;
        const finish = (ready = false) => {
          if (finished) return;
          finished = true;
          if (ready) {
            prepared.set(key, { position, at: Date.now() });
            if (prepared.size > 6) prepared.delete(prepared.keys().next().value!);
          }
          resolve();
        };
        cancelWarming = () => finish();
        // Laisse aussi le temps au premier gros fragment 1080p d'arriver quand
        // le serveur est distant (Render) avant d'abandonner le préchargement.
        timer = setTimeout(() => finish(), 30_000);
        const checkBuffer = () => {
          if (isIncompleteDuration(video.duration, source.expectedDurationSeconds, source.startAt, source.clipDuration)) return finish();
          if (video.readyState < 2) return;
          for (let i = 0; i < video.buffered.length; i++) {
            if (video.buffered.start(i) <= position + 0.3 && video.buffered.end(i) >= position + 6) return finish(true);
          }
        };
        video.addEventListener("progress", checkBuffer);
        video.addEventListener("loadeddata", checkBuffer);
        // Pour une vidéo native, cibler d'abord la position de reprise.
        video.addEventListener("loadedmetadata", () => {
          if (isIncompleteDuration(video.duration, source.expectedDurationSeconds, source.startAt, source.clipDuration)) return finish();
          if (position > 0 && !hls && Number.isFinite(video.duration)) {
            video.currentTime = Math.min(position, Math.max(0, video.duration - 1));
          }
        });
        video.addEventListener("seeked", checkBuffer);
        video.addEventListener("error", () => finish(), { once: true });
        if (source.type !== "hls") {
          video.src = url;
          return;
        }
        void import("hls.js").then(({ default: Lib }) => {
          if (!timer) return;
          if (!Lib.isSupported()) {
            if (video.canPlayType("application/vnd.apple.mpegurl")) video.src = url;
            else finish();
            return;
          }
          hls = new Lib({
            loader: preparedHlsLoader(Lib, true),
            enableWorker: true,
            autoStartLoad: false,
            audioPreference: source.language === "vf" ? { lang: "fr" } : source.originalLanguage ? { lang: source.originalLanguage } : undefined,
            startPosition: position,
            maxBufferLength: 12,
            maxMaxBufferLength: 18,
            maxBufferSize: 12 * 1024 * 1024,
          });
          hls.on(Lib.Events.MANIFEST_PARSED, () => {
            if (!hls) return;
            if (selectHlsAudio(hls, source.language, source.originalLanguage, true).incompatible) return finish();
            hls.startLoad(position);
          });
          hls.on(Lib.Events.AUDIO_TRACKS_UPDATED, () => {
            if (hls && selectHlsAudio(hls, source.language, source.originalLanguage).incompatible) finish();
          });
          hls.on(Lib.Events.LEVEL_LOADED, (_event, data) => {
            if (!data.details.live && isIncompleteDuration(data.details.totalduration, source.expectedDurationSeconds, source.startAt, source.clipDuration)) finish();
          });
          hls.on(Lib.Events.FRAG_BUFFERED, checkBuffer);
          hls.on(Lib.Events.ERROR, (_event, data) => { if (data.fatal) finish(); });
          hls.attachMedia(video);
          hls.loadSource(url);
        }).catch(() => finish());
      });
    } finally {
      clearTimeout(timer);
      timer = undefined;
      cancelWarming = null;
      hls?.destroy();
      video.removeAttribute("src");
      video.load();
    }
  })().catch(() => undefined).finally(() => { if (warming === task) { warming = null; warmingTarget = null; warmingPriority = 0; } });
  warming = task;
  return task;
}
