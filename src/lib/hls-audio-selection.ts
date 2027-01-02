import type Hls from "hls.js";
import type { AnimeLanguage } from "./anime-types";
import { audioCode, audioIndex, audioContradictsVersion } from "./audio-language";

/** Les pistes disponibles dans le manifeste COMPLET, même si le niveau actif
 * ne possède pas encore de groupe audio (MANIFEST_PARSED). */
export function hlsAudioCodes(hls: Hls) {
  const tracks = hls.allAudioTracks?.length ? hls.allAudioTracks : hls.audioTracks;
  return tracks.map(track => audioCode(track.lang, track.name));
}

/** Évite de laisser HLS choisir la piste DEFAULT (par ex. espagnol). */
export function selectHlsAudio(hls: Hls, version: AnimeLanguage, originalLanguage?: string, initial = false) {
  const active = hls.audioTracks ?? [];
  const all = hls.allAudioTracks?.length ? hls.allAudioTracks : active;
  const codes = hlsAudioCodes(hls);
  const localIndex = audioIndex(active.map(track => audioCode(track.lang, track.name)), version, originalLanguage);
  const globalIndex = audioIndex(codes, version, originalLanguage);
  const track = localIndex >= 0 ? active[localIndex] : all[globalIndex];
  if (!track) return { codes, incompatible: audioContradictsVersion(codes, version, originalLanguage) };

  // Préférence conservée au prochain changement de qualité/groupe audio.
  const rawLanguage = track.lang;
  const option = rawLanguage && audioCode(rawLanguage) ? { lang: rawLanguage } : { name: track.name };
  hls.config.audioPreference = option;

  if (localIndex >= 0) {
    // AUDIO_TRACKS_UPDATED est émis avant la sélection du DEFAULT par hls.js.
    // Choisir ici empêche cette piste par défaut de prendre la main.
    if (hls.audioTrack !== localIndex) hls.audioTrack = localIndex;
  } else if (initial) {
    const groups = new Set(all.filter(item => audioIndex([audioCode(item.lang, item.name)], version, originalLanguage) >= 0).map(item => item.groupId));
    const requested = hls.startLevel >= 0 ? hls.startLevel : hls.firstAutoLevel;
    if (!hls.levels[requested]?.audioGroups?.some(group => groups.has(group))) {
      const candidates = hls.levels.map((level, index) => ({ level, index }))
        .filter(({ level }) => level.audioGroups?.some(group => groups.has(group)))
        .sort((a, b) => Math.abs(a.index - requested) - Math.abs(b.index - requested));
      if (candidates.length) hls.startLevel = candidates[0]!.index;
    }
  } else {
    // Le français existe, mais dans un autre groupe de renditions.
    // hls.js peut sélectionner un niveau compatible sans changer de source.
    hls.setAudioOption(option);
  }
  return { codes, incompatible: false };
}
