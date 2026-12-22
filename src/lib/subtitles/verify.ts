import { audioCode } from "../audio-language";
import type { ProviderTracks } from "../providers/types";
import { fetchFrenchSubtitles } from "./thesubtitledb";
import { fetchVtt, parseVtt, resolveSubtitleUrl } from "./translate";

type Track = NonNullable<ProviderTracks["subtitles"]>[number];

// Plusieurs passages éloignés plutôt qu'un carton d'introduction en français.
export function frenchDialogue(body: string) {
  const cues = parseVtt(body).cues;
  if (cues.length < 12) return false;
  let french = 0;
  for (let i = 0; i < 3; i++) {
    const sample = cues.slice(Math.floor(i * cues.length / 3), Math.floor((i + 1) * cues.length / 3))
      .map(cue => cue.lines.slice(1).join(" ")).join(" ").replace(/<[^>]*>/g, " ").toLowerCase();
    const words = sample.match(/\b(je|vous|nous|tu|elle|avec|dans|pour|qui|est|pas|mais|cette|suis|sont|rien|tout|bien|faire|quoi|que|les|des|une|mon|sur|quand|comment|votre|notre|peut|veux|faut|alors)\b/g) ?? [];
    if (new Set(words).size >= 3 && words.length >= sample.split(/\s+/).length * 0.035) french++;
  }
  return french >= 2;
}

export function subtitleLookup(lookup: Parameters<typeof fetchFrenchSubtitles>[0]) {
  const checks = new Map<string, Promise<Track | null>>();
  const external = lookup.tmdbId > 0 ? fetchFrenchSubtitles(lookup).then(body => {
    if (!body || !frenchDialogue(body)) return null;
    const params = new URLSearchParams({ tmdb: String(lookup.tmdbId), type: lookup.mediaType,
      s: String(lookup.season ?? 1), e: String(lookup.episode ?? 1), title: lookup.title ?? "" });
    return { language: "fr", label: "Français", url: "/api/sous-titres/fr?" + params };
  }).catch(() => null) : Promise.resolve(null);

  async function check(track: Track): Promise<Track | null> {
    try {
      const url = await resolveSubtitleUrl(track.url, track.pageUrl);
      const body = await fetchVtt(url);
      if (!frenchDialogue(body)) return null;
      const vtt = "WEBVTT\n\n" + parseVtt(body).cues.map(cue =>
        [cue.lines[0].replace(/,(\d{3})/g, ".$1"), ...cue.lines.slice(1)].join("\n")).join("\n\n");
      return { language: "fr", label: "Français", url: "data:text/vtt;base64," + Buffer.from(vtt).toString("base64") };
    } catch { return null; }
  }

  return async (tracks?: ProviderTracks): Promise<Track | null> => {
    const candidates = (tracks?.subtitles ?? []).filter(t => audioCode(t.language, t.label) === "fr" && /^https?:/.test(t.url)).slice(0, 3);
    const matches = await Promise.all(candidates.map(track => {
      if (!checks.has(track.url)) checks.set(track.url, check(track));
      return checks.get(track.url)!;
    }));
    return matches.find(Boolean) ?? external;
  };
}
