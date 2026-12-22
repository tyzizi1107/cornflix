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
  /** Nom du fichier d'origine : c'est lui qui nomme la série. */
  release_name?: string;
  title?: string;
};

/** Un sous-titre est-il exploitable ? Il doit couvrir l'épisode, pas un extrait. */
function isUsable(item: SubtitleItem, expectedSeconds: number | null): boolean {
  if (!item.cues || item.cues < 30) return false;
  if (item.hearing_impaired) return false;
  if (expectedSeconds && expectedSeconds > 300) {
    // Un fichier qui ne couvre que 3 minutes d'un épisode de 24 est un extrait
    // (bande-annonce, générique).
    if (item.duration_s > 0 && item.duration_s < expectedSeconds * 0.6) return false;
    // Un fichier nettement PLUS LONG que l'épisode vient d'un autre montage
    // (film, version longue) : ses répliques ne tombent jamais en face.
    // Mesuré : « ONE PIECE MOVIE 01 » (3 058 s) contre l'épisode de 1 461 s.
    if (item.duration_s > expectedSeconds * 1.5) return false;
  }
  return true;
}

/** Mots trop courants pour identifier une série. */
const STOP_WORDS = new Set([
  "the", "and", "les", "des", "une", "aux", "dans", "pour",
  "histoire", "lhistoire", "monstre", "story", "saison", "season", "episode",
]);

function words(value: string): string[] {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

/**
 * Le fichier parle-t-il bien de CETTE série ?
 *
 * `release_name` contient le nom de la série (« DAHMER.S01E02… », « Monster The
 * Jeffrey Dahmer Story - S01E02 »). On compare ces mots à ceux du titre
 * demandé : un fichier sans aucun mot commun est écarté. Sans titre connu, on
 * ne filtre rien (mieux vaut un sous-titre approximatif que rien).
 */
function matchesTitle(item: SubtitleItem, title: string | null): boolean {
  if (!title) return true;
  const haystack = `${item.release_name ?? ""} ${item.title ?? ""}`;
  if (!haystack.trim()) return true;
  const expected = words(title);
  if (expected.length === 0) return true;
  const found = words(haystack);
  // Un mot distinctif de la série demandée (« dahmer », « lizzie », « borden »)
  // suffit. Les mots courts (« monstre ») sont déjà écartés : ils apparaissent
  // dans plusieurs séries de la même franchise.
  return expected.some((word) => found.includes(word));
}

/** Les fichiers arrivent souvent en double : même fichier, deux noms. */
function dedupe(items: SubtitleItem[]): SubtitleItem[] {
  const seen: Record<string, true> = {};
  const out: SubtitleItem[] = [];
  for (const item of items) {
    const key = `${item.cues}|${item.duration_s}|${item.bytes}`;
    if (seen[key]) continue;
    seen[key] = true;
    out.push(item);
  }
  return out;
}

/**
 * Classe les fichiers : celui qui colle à la DURÉE de l'épisode d'abord.
 *
 * Luc sur le service : pour One Piece S1E1 il rend deux fichiers français, le
 * film « ONE PIECE MOVIE 01 » (842 répliques, 51 min) et l'épisode
 * (`One.Piece.S01E01…`, 319 répliques, 24 min). Trier sur le nombre de
 * répliques choisissait le FILM — d'où des sous-titres qui ne correspondaient à
 * rien, exactement ce que tu as vu sur The Mentalist. La durée tranche : le
 * fichier dont la fin tombe sur celle de la vidéo.
 */
function rank(a: SubtitleItem, b: SubtitleItem, expected: number | null): number {
  if (expected && expected > 60) {
    // Un fichier PLUS LONG que la vidéo est un autre montage (film, version
    // longue) : il ne peut pas être calé. Mesuré sur One Piece S1E1 : le
    // service propose « ONE PIECE MOVIE 01 » (3 058 s, 842 répliques) et
    // l'épisode (1 461 s, 319 répliques) ; l'écart de durée était de 1 597 s,
    // donc au-delà du seuil de 30 s… mais l'ancien calcul comparait |Δa|−|Δb|
    // sans pénaliser le dépassement, et le film gagnait à quelques répliques
    // près. Ici, tout fichier plus long que la vidéo est classé après.
    const overshoot = (item: SubtitleItem) =>
      item.duration_s > 0 && expected > 0 ? Math.max(0, item.duration_s - expected) : 0;
    const overA = overshoot(a);
    const overB = overshoot(b);
    if (Math.abs(overA - overB) > 30) return overA - overB;
    const gap = (item: SubtitleItem) => (item.duration_s > 0 ? Math.abs(item.duration_s - expected) : Number.POSITIVE_INFINITY);
    const difference = gap(a) - gap(b);
    if (Math.abs(difference) > 30) return difference;
  }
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
    // On décide plus bas en comparant les deux décodages : l'encodage annoncé
    // par le service s'est déjà révélé faux (cp1252 annoncé « utf-8 »).
  } catch {
    // Encodage inconnu du runtime : on retombe sur l'UTF-8.
  }
  // Un fichier cp1252/latin-1 annoncé « utf-8 » (vu sur One Piece) : décodé en
  // UTF-8, « é » devient « Ã© ». On compte les séquences typiques du mojibake
  // et on garde le décodage qui en produit le MOINS — comparer les deux en
  // aveugle reste le seul test fiable quand l'encodage annoncé est faux.
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  let cp1252 = utf8;
  try {
    cp1252 = new TextDecoder("windows-1252").decode(bytes);
  } catch {
    return utf8;
  }
  const mojibake = (value: string) => (value.match(/[ÃÂ][\u0080-\u00BF]/g) ?? []).length;
  return mojibake(cp1252) < mojibake(utf8) ? cp1252 : utf8;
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
  /** Titre de la série / du film : écarte les fichiers d'une autre œuvre. */
  title?: string | null;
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
  const key = `${path}|${lookup.title ?? ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.vtt ? TTL : 60_000)) return hit.vtt;
  if (cache.size >= 160) cache.delete(cache.keys().next().value!);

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
    // Le service rend parfois les fichiers d'une AUTRE série : mesuré sur
    // « Monstre : L'Histoire de Lizzie Borden » (TMDB 299939, 2026), où
    // /tv/299939/season/1/episode/2 rend les sous-titres de *DAHMER* (113988).
    // Ces fichiers sont écartés, et l'écran reste sans sous-titres plutôt
    // qu'avec les répliques d'un autre feuilleton.
    const all = dedupe(data.subtitles?.items ?? []);
    // Durée attendue : celle de la vidéo, sinon celle annoncée par le service
    // (fichier le plus long) — sans quoi le filtre des extraits ne peut pas agir.
    const longest = all.reduce((max, item) => Math.max(max, item.duration_s || 0), 0);
    const expected = lookup.durationSeconds && lookup.durationSeconds > 300
      ? lookup.durationSeconds
      : longest || null;
    // Référence du filtre « pas plus long que l'épisode » : la vidéo quand on
    // la connaît (25 min), sinon le plus long fichier. Une vidéo peut être plus
    // longue que son sous-titre (générique de fin) : c'est le cas normal.
    const reference = expected;
    // Dernier tri : un fichier dont la fin dépasse nettement celle de
    // l'épisode n'est pas un sous-titre de cet épisode. Mesuré sur One Piece
    // S1E1 (vidéo 1 500 s) : « ONE PIECE MOVIE 01 » dure 3 058 s et le lecteur
    // affichait ses répliques — décalage impossible à calculer, texte faux.
    // Le seuil est généreux (×1,6 + 300 s) : un épisode peut être annoncé plus
    // court que le fichier (générique, découpe du flux).
    const limit = lookup.durationSeconds && lookup.durationSeconds > 300
      ? lookup.durationSeconds * 1.6 + 300
      : Number.POSITIVE_INFINITY;
    const notTooLong = (item: SubtitleItem) => !(item.duration_s > limit);
    const items = all
      .filter((item) => isUsable(item, reference))
      .filter(notTooLong)
      .filter((item) => matchesTitle(item, lookup.title ?? null));
    if (items.length === 0) {
      cache.set(key, { at: Date.now(), vtt: null });
      return null;
    }
    // La durée attendue transmise par le lecteur ne sert qu'au classement :
    // pour le filtre des extraits, la référence est le fichier le plus long
    // trouvé (l'épisode réel), sinon un fichier de 1 461 s passé au crible
    // d'une durée de 1 500 s était écarté — et celui du film restait seul.
    const best = [...items].sort((a, b) => rank(a, b, expected))[0]!;
    if (process.env.SUBS_DEBUG) {
      console.log("[subs] fichiers:", items.map((item) => `${item.id} ${item.duration_s}s ${item.language} "${item.release_name ?? ""}"`).join("\n  "));
      console.log("[subs] retenu:", best.id, best.duration_s, best.release_name, "durée attendue:", expected);
    }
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
