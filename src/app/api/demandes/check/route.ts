import { getSessionUser } from "@/lib/auth";
import { jsonError } from "@/lib/api";
import { findExistingCatalogueItem, findSimilarCatalogueItems } from "@/lib/catalogue-check";
import { CONTENT_REQUEST_TYPES, type ContentRequestType } from "@/lib/content-requests";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) return jsonError(401, "Vous devez être connecté.");

  const params = new URL(request.url).searchParams;
  const title = (params.get("q") ?? "").trim().slice(0, 150);
  const rawType = params.get("type") ?? "";
  if (!CONTENT_REQUEST_TYPES.includes(rawType as ContentRequestType)) {
    return jsonError(422, "Choisissez un type de contenu valide.", undefined);
  }
  if (title.length < 2) return Response.json({ existing: null, similar: [] }, { headers });

  let tmdbId: number | null = null;
  let tmdbMediaType: "movie" | "tv" | null = null;
  const rawTmdbId = params.get("tmdbId");
  const rawMediaType = params.get("tmdbMediaType");
  if (rawTmdbId && (rawMediaType === "movie" || rawMediaType === "tv")) {
    const parsed = Number(rawTmdbId);
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 999999999) {
      tmdbId = parsed;
      tmdbMediaType = rawMediaType;
    }
  }

  try {
    const existing = await findExistingCatalogueItem({
      title,
      type: rawType as ContentRequestType,
      tmdbId,
      tmdbMediaType,
    });
    const similar = existing
      ? []
      : await findSimilarCatalogueItems({ title, type: rawType as ContentRequestType, limit: 3 });
    return Response.json({ existing, similar }, { headers });
  } catch {
    return jsonError(503, "La vérification du catalogue est momentanément indisponible.");
  }
}
