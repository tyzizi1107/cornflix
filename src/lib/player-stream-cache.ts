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

export const recentStreams = new Map<string, { at: number; streams: StreamItem[]; partial: boolean }>();

export async function readStreams(url: string, signal: AbortSignal, receive: (data: StreamsPayload & { partial?: boolean }) => void) {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`API sources : HTTP ${response.status}`);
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

export function streamCacheKey(id: string, season: number | string, episode: number | string) {
  return JSON.stringify([id, String(season), String(episode)]);
}
export function rememberStreams(key: string, payload: StreamsPayload & { partial?: boolean }) {
  if (!payload.streams?.length || payload.error) return;
  const previous = recentStreams.get(key);
  if (payload.partial && previous && !previous.partial && Date.now() - previous.at < 60_000) return;
  recentStreams.set(key, { at: Date.now(), streams: payload.streams, partial: !!payload.partial });
  if (recentStreams.size > 12) recentStreams.delete(recentStreams.keys().next().value!);
}
