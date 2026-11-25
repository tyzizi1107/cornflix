/**
 * Sous-titres français depuis TheSubtitleDB.
 *
 * Miaw ne publie aucun sous-titre complet : ses lecteurs n'annoncent pas de
 * piste (`#EXT-X-MEDIA:TYPE=AUDIO` seulement), et le seul VTT qu'il sert
 * (`api.moviez.ac/vtt/…`) ne contient que le titre et les cartons de fin —
 * 4 à 12 répliques pour un épisode de 25 minutes. Résultat : en VOSTFR on
 * regardait du japonais sans rien à lire.
 *
 * On va donc chercher un vrai fichier chez TheSubtitleDB, qui indexe les
 * sous-titres par tmdbId (le même identifiant que Miaw et que le catalogue) :
 * `GET /v1/by-tmdb/tv/<tmdb>/season/<s>/episode/<e>?lang=fr&format=srt`.
 * Le meilleur fichier est choisi sur le nombre de répliques et la durée, puis
 * converti en WebVTT.
 *
 * Rien n'est traduit ici : le service ne sert que du français, et le fichier
 * est mis en cache une journée (un épisode ne change pas).
 */

const PROVIDER = "https://api.thesubtitledb.org";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

type SubtitleItem = {
  id: number;
  language: string;
  format: string;
  cues: number;
  duration_s: number;
  bytes: number;
  encoding?: string;
  download_url: string;
  hearing_impaired?: boolean;
  ai_transcribed?: boolean;
};

/** Un sous-titre est-il exploitable ? Il doit couvrir l'épisode, pas un extrait. */
function isUsable(item: SubtitleItem, expectedSeconds: number | null): boolean {
  if (!item.cues || item.cues < 30) return false;
  if (item.hearing_impaired) return false;
  if (expectedSeconds && expectedSeconds > 300) {
    // Un fichier qui ne couvre que 3 minutes d'un épisode de 24 est un extrait
    // (bande-annonce, générique).
    if (item.duration_s > 0 && item.duration_s < expectedSeconds * 0.6) return false;
  }
  return true;
}

/** Classe les fichiers : le plus complet d'abord, un fichier sain avant un transcrit. */
function rank(a: SubtitleItem, b: SubtitleItem): number {
  if (a.ai_transcribed !== b.ai_transcribed) return a.ai_transcribed ? 1 : -1;
  return b.cues - a.cues;
}

/** `00:01:31,008` → `00:01:31.008` (le SRT utilise la virgule). */
function srtTimeToVtt(value: string): string {
  const clean = value.trim().replace(",", ".");
  // WebVTT exige `HH:MM:SS.mmm` : un SRT peut n'écrire que `MM:SS,mmm`.
  return /^\d{1,2}:\d{2}\./.test(clean) ? `00:${clean.padStart(9, "0")}` : clean;
}

/** Convertit un SRT (n'importe quel encodage courant) en WebVTT. */
export function srtToVtt(body: string): string {
  const text = body.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const out: string[] = ["WEBVTT", ""];
  const blocks = text.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => line.trim() !== "");
    if (lines.length < 2) continue;
    // Le numéro de séquence est facultatif : on repère la ligne d'horodatage.
    const timingIndex = lines.findIndex((line) => /-->/.test(line));
    if (timingIndex < 0) continue;
    // `00:00:08,450 --> 00:00:10,250` : les deux bornes sont sur la même ligne,
    // séparées par « --> » ; couper sur l'espace donnait une fin vide, et le
    // navigateur rejetait TOUT le fichier (readyState 2, zéro réplique).
    const match = /(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/.exec(lines[timingIndex] ?? "");
    if (!match) continue;
    const content = lines.slice(timingIndex + 1).join("\n");
    if (!content.trim()) continue;
    out.push(`${srtTimeToVtt(match[1]!)} --> ${srtTimeToVtt(match[2]!)}`);
    out.push(content);
    out.push("");
  }
  return out.join("\n");
}

/** Décode un fichier dont l'encodage annoncé n'est pas de l'UTF-8. */
function decode(buffer: ArrayBuffer, encoding?: string): string {
  const bytes = new Uint8Array(buffer);
  const label = (encoding ?? "").toLowerCase();
  try {
    if (label.includes("utf-16") || (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
      return new TextDecoder("utf-16le").decode(bytes);
    }
    // `cp1252` (le plus courant côté sous-titres français) : Node sait le lire
    // sous le nom `windows-1252`.
    if (label.includes("1252") || label.includes("latin") || label.includes("iso-8859-1")) {
      return new TextDecoder("windows-1252").decode(bytes);
    }
  } catch {
    // Encodage inconnu du runtime : on retombe sur l'UTF-8.
  }
  return new TextDecoder("utf-8").decode(bytes);
}

const cache = new Map<string, { at: number; vtt: string | null }>();
const TTL = 24 * 60 * 60_000;

type Lookup = {
  tmdbId: number;
  mediaType: "tv" | "movie";
  season?: number | null;
  episode?: number | null;
  /** Durée de l'épisode en secondes, quand on la connaît : écarte les extraits. */
  durationSeconds?: number | null;
};

/**
 * VTT français pour un épisode, ou `null` quand le service n'a rien.
 *
 * Ne lève jamais : un sous-titre manquant ne doit pas casser la lecture, on
 * continue simplement sans.
 */
export async function fetchFrenchSubtitles(lookup: Lookup): Promise<string | null> {
  const path = lookup.mediaType === "tv"
    ? `tv/${lookup.tmdbId}/season/${lookup.season ?? 1}/episode/${lookup.episode ?? 1}`
    : `movie/${lookup.tmdbId}`;
  const key = path;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.vtt;

  try {
    const url = `${PROVIDER}/v1/by-tmdb/${path}?lang=fr&format=srt&limit=50`;
    const response = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      cache.set(key, { at: Date.now(), vtt: null });
      return null;
    }
    const data = (await response.json()) as { subtitles?: { items?: SubtitleItem[] } };
    const items = (data.subtitles?.items ?? []).filter((item) => isUsable(item, lookup.durationSeconds ?? null));
    if (items.length === 0) {
      cache.set(key, { at: Date.now(), vtt: null });
      return null;
    }
    // Le fichier le plus fourni : une piste de 800 répliques couvre l'épisode,
    // une de 40 n'en couvre que le début.
    const best = items.sort(rank)[0]!;
    const file = await fetch(best.download_url, {
      headers: { "User-Agent": UA },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!file.ok) {
      cache.set(key, { at: Date.now(), vtt: null });
      return null;
    }
    const raw = await file.arrayBuffer();
    const vtt = srtToVtt(decode(raw, best.encoding));
    // Un VTT sans réplique vaut zéro : on préfère dire qu'il n'y a rien.
    const usable = (vtt.match(/-->/g) ?? []).length >= 20 ? vtt : null;
    cache.set(key, { at: Date.now(), vtt: usable });
    return usable;
  } catch (error) {
    console.error("[subtitles] TheSubtitleDB :", error instanceof Error ? error.message : error);
    cache.set(key, { at: Date.now(), vtt: null });
    return null;
  }
}
