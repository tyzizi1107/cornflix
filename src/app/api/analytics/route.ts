import { NextResponse } from "next/server";
import { getClientIp, isSameOrigin, jsonError } from "@/lib/api";
import { normalizeAnalyticsPath, recordPageView } from "@/lib/analytics";
import { rateLimit } from "@/lib/rate-limit";

/** Enregistre une vue de page anonyme (sans cookie ni adresse IP stockée). */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  if (!rateLimit(`analytics:${getClientIp(request)}`, 120, 60_000).ok) {
    return jsonError(429, "Trop de requêtes.");
  }
  let body: { path?: unknown };
  try {
    body = (await request.json()) as { path?: unknown };
  } catch {
    return jsonError(400, "Requête invalide.");
  }
  const path = normalizeAnalyticsPath(body?.path);
  if (!path) return jsonError(400, "Chemin invalide.");
  try {
    await recordPageView(path);
  } catch {
    // La mesure d'audience ne doit jamais gêner la navigation.
  }
  return new NextResponse(null, { status: 204 });
}
