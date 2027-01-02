import { getStreams } from "@/lib/providers";
import { findExistingCatalogueItem } from "@/lib/catalogue-check";
import type { ContentRequestDoc } from "@/lib/content-requests";

/**
 * Vérifie qu'un titre possède au moins un flux vidéo lisible.
 * Sans flux, l'administration ne doit ni ajouter la fiche ni accepter la demande.
 */
export async function hasPlayableVideoStream(input: {
  id: string;
  mediaType?: "movie" | "tv" | null;
  season?: number;
  episode?: number;
}): Promise<boolean> {
  try {
    const result = await getStreams({
      id: input.id,
      mediaType: input.mediaType ?? null,
      season: input.season ?? 1,
      episode: input.episode ?? 1,
    });
    return Boolean(result?.streams?.some((stream) => Boolean(stream.url || stream.proxyUrl || stream.masterUrl)));
  } catch {
    return false;
  }
}

/** Vérifie le flux vidéo d'une demande de contenu (les mangas n'ont pas de flux vidéo). */
export async function contentRequestHasPlayableVideoStream(
  doc: Pick<ContentRequestDoc, "title" | "type" | "tmdbId" | "tmdbMediaType">,
): Promise<boolean> {
  if (doc.type === "manga") return true;
  const match = await findExistingCatalogueItem({
    title: doc.title,
    type: doc.type,
    tmdbId: doc.tmdbId ?? null,
    tmdbMediaType: doc.tmdbMediaType ?? null,
  }).catch(() => null);
  if (match) {
    if (match.id.startsWith("manga:")) return true;
    return hasPlayableVideoStream({
      id: match.id,
      mediaType: match.id.startsWith("movie-") ? "movie" : "tv",
    });
  }
  if (doc.tmdbId && doc.tmdbMediaType) {
    return hasPlayableVideoStream({
      id: `${doc.tmdbMediaType}-${doc.tmdbId}`,
      mediaType: doc.tmdbMediaType,
    });
  }
  return false;
}
