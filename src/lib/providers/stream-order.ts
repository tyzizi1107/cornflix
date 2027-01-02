import { audioIndex } from "../audio-language";
/** Langue demandée, résolution, puis piste identifiée et ordre des sources. */
export type StreamOrderable = {
  tracks?: { audioLanguages?: string[] } | null;
  language: "vf" | "vostfr" | "vo";
  originalLanguage?: string;
  quality?: string | null;
  qualities?: string[] | null;
  provider?: string | null;
  source?: string | null;
};

/** Nombre de pixels d'une qualité (`1080p` → 1080, `4K` → 2160, sinon 0). */
export function qualityPixels(value: string | null | undefined): number {
  const raw = String(value ?? "").trim().toLowerCase();
  const match = /^(\d{3,4})p$/.exec(raw);
  if (match) return Number.parseInt(match[1] ?? "0", 10);
  if (raw === "4k" || raw === "2160p") return 2160;
  return 0;
}

/** Meilleure qualité annoncée par un flux (0 si aucune n'est annoncée). */
export function bestQualityPixels(stream: StreamOrderable): number {
  const declared = [
    ...(stream.qualities ?? []),
    stream.quality ?? "",
  ].map(qualityPixels);
  return declared.reduce((best, value) => (value > best ? value : best), 0);
}

/** `1080p` à partir d'une liste de résolutions (`["720p","1080p"]`). */
export function bestDeclaredQuality(qualities: string[] | null | undefined): string | null {
  const best = (qualities ?? []).map(qualityPixels).reduce((top, value) => (value > top ? value : top), 0);
  return best > 0 ? `${best}p` : null;
}

/**
 * Clé de source telle qu'employée dans `sourceOrder` : le provider, plus le
 * lecteur quand le provider en a plusieurs (`miaw:uqload`). Un flux dont le
 * libellé est « Miaw · Uqload » porte la clé `miaw:uqload`.
 */
export function sourceKey(stream: StreamOrderable): string {
  const provider = (stream.provider ?? "").trim().toLowerCase();
  const reader = (stream.source ?? "").split("·").pop()?.trim().toLowerCase() ?? "";
  if (!provider) return reader || "source";
  if (!reader) return provider;
  // Le libellé vaut souvent le provider seul (« Vidzy », « Miaw ») : pas de clé
  // `vidzy:vidzy`, qui ne correspondrait à rien dans les préférences.
  const normalizedReader = reader.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const normalizedProvider = provider.replace(/[^a-z0-9]+/g, "-");
  if (!normalizedReader || normalizedReader === normalizedProvider) return provider;
  return `${provider}:${normalizedReader}`;
}

/**
 * Classe les flux. `preferLanguage` est la langue voulue ; `sourceOrder` la
 * liste de clés réglée par l'utilisateur (vide = ordre d'arrivée).
 */
export function orderStreams<T extends StreamOrderable>(
  streams: T[],
  options: { preferLanguage?: "vf" | "vostfr" | "vo" | null; sourceOrder?: string[] | null } = {},
): T[] {
  const prefer = options.preferLanguage ?? null;
  const order = (options.sourceOrder ?? []).map((key) => key.trim().toLowerCase()).filter(Boolean);
  /** Rang d'un flux dans la liste de l'utilisateur, par clé ou par provider. */
  const rankOf = (stream: T) => {
    const index = order.indexOf(sourceKey(stream));
    if (index >= 0) return index;
    const provider = (stream.provider ?? "").trim().toLowerCase();
    const providerIndex = provider ? order.indexOf(provider) : -1;
    return providerIndex >= 0 ? providerIndex : order.length + 1;
  };
  return [...streams].sort((a, b) => {
    if (prefer && a.language !== b.language) {
      if (a.language === prefer) return -1;
      if (b.language === prefer) return 1;
      // Une VO sans sous-titres ne passe pas devant une version française disponible.
      if (a.language === "vo") return 1;
      if (b.language === "vo") return -1;
    }
    const confirmed = (item: T) => Number(audioIndex(item.tracks?.audioLanguages ?? [], item.language, item.originalLanguage) >= 0);
    const audio = confirmed(b) - confirmed(a);
    if (audio !== 0) return audio;
    const quality = bestQualityPixels(b) - bestQualityPixels(a);
    if (quality !== 0) return quality;
    return rankOf(a) - rankOf(b);
  });
}

/**
 * Numéro d'affichage de chaque flux : sa position PARMI ceux de sa langue.
 * C'est le seul nom qu'un flux porte dans l'interface (`Source 3`).
 *
 * L'ordre de la liste décide : langue demandée, puis meilleure qualité, puis
 * l'ordre choisi par l'utilisateur. Recalculé à chaque liste, il suit
 * automatiquement la place réelle du flux — pas besoin de stocker un numéro.
 */
export function numberStreams<T extends StreamOrderable>(streams: T[]): number[] {
  const counters: Record<string, number> = {};
  return streams.map((stream) => {
    counters[stream.language] = (counters[stream.language] ?? 0) + 1;
    return counters[stream.language]!;
  });
}

