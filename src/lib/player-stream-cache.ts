"use client";

export type StreamItem = {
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
  language: "vf" | "vostfr" | "vo";
  languageLabel: string;
  originalLanguage?: string;
  expectedDurationSeconds?: number | null;
  durationSeconds?: number;
  quality?: string | null;
  qualities?: string[];
  type: "hls" | "mp4" | "dash";
  title: string;
  /** Master HLS du provider (déclare les pistes audio) au lieu des segments. */
  masterUrl?: string | null;
  /** Fichier groupé : secondes à sauter avant le début de cet épisode. */
  startAt?: number | null;
  /** Durée de l'épisode dans le fichier, quand il en contient plusieurs. */
  clipDuration?: number | null;
  /** Pistes du provider : VF/VOSTFR ne sont souvent qu'un choix de piste. */
  tracks?: {
    videoCodec?: string;
    directWebVtt?: boolean;
    subtitles?: Array<{ language: string; label: string; url: string }>;
    audio?: string[];
    /** Code de langue de chaque piste audio (`fr`, `ja`…). */
    audioLanguages?: string[];
  };
};

export type StreamsPayload = {
  streams: StreamItem[];
  error?: string;
};

export const recentStreams = new Map<string, { at: number; streams: StreamItem[]; partial: boolean; startup: StreamItem[] }>();

export async function readStreams(url: string, signal: AbortSignal, receive: (data: StreamsPayload & { partial?: boolean }) => void) {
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

type Preview = StreamsPayload & { partial?: boolean };
type StreamListener = (payload: Preview) => void;
type InFlightStreams = {
  latest?: Preview;
  listeners: Set<StreamListener>;
  task: Promise<void>;
};

// Le clic rejoint la demande d'anticipation au lieu de télécharger un second
// NDJSON. L'ordre des langues est appliqué par chaque consommateur.
const inFlightStreams = new Map<string, InFlightStreams>();

export function readSharedStreams(
  key: string, url: string, signal: AbortSignal, receive: StreamListener, force = false,
): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (force) return readStreams(url, signal, receive);
  let entry = inFlightStreams.get(key);
  if (!entry) {
    const listeners = new Set<StreamListener>();
    const current: InFlightStreams = { listeners, task: Promise.resolve() };
    current.task = readStreams(url, AbortSignal.timeout(100_000), payload => {
      current.latest = payload;
      for (const listener of listeners) listener(payload);
    }).finally(() => {
      if (inFlightStreams.get(key) === current) inFlightStreams.delete(key);
    });
    inFlightStreams.set(key, current);
    entry = current;
  }
  const active = entry;
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      active.listeners.delete(receive);
      signal.removeEventListener("abort", abort);
    };
    const abort = () => { cleanup(); reject(signal.reason); };
    active.listeners.add(receive);
    signal.addEventListener("abort", abort, { once: true });
    if (active.latest) receive(active.latest);
    active.task.then(() => { cleanup(); resolve(); }, error => { cleanup(); reject(error); });
  });
}

export function streamCacheKey(id: string, season: number | string, episode: number | string) {
  return JSON.stringify([id, String(season), String(episode)]);
}
export function rememberStreams(key: string, payload: StreamsPayload & { partial?: boolean }) {
  if (!payload.streams?.length || payload.error) return;
  const previous = recentStreams.get(key);
  if (payload.partial && previous && !previous.partial && Date.now() - previous.at < 60_000) return;
  const startup = new Map<string, StreamItem>();
  if (previous && Date.now() - previous.at < 60_000) {
    for (const item of previous.startup) {
      const current = payload.streams.find(candidate => candidate.language === item.language && candidate.proxyUrl === item.proxyUrl);
      if (current) startup.set(item.language, current);
    }
  }
  for (const item of payload.streams) {
    if (!startup.has(item.language)) startup.set(item.language, item);
  }
  recentStreams.set(key, {
    at: Date.now(), streams: payload.streams, partial: !!payload.partial, startup: [...startup.values()],
  });
  if (recentStreams.size > 12) recentStreams.delete(recentStreams.keys().next().value!);
}
