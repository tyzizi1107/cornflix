/**
 * GET /api/miaw/catalogue
 *
 * Rafraîchit la copie Mongo du plan Miaw (sitemap). Appelée par la routine de
 * veille, jamais depuis le rendu d'une page : le sitemap pèse ~5 Mo.
 *
 * `?token=` : même secret que la veille (`VEILLE_TOKEN`), pour pouvoir la
 * déclencher à la main sans ouvrir la route à tout le monde.
 */

import { serverEnv } from "@/lib/server-env";
import { NextResponse } from "next/server";

import { refreshMiawCatalogue } from "@/lib/miaw-catalogue";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = serverEnv("VEILLE_TOKEN")?.trim();
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  const provided = bearer || request.headers.get("x-veille-token") || url.searchParams.get("token");
  if (!token || provided !== token) {
    return NextResponse.json({ error: "Jeton invalide." }, { status: 401 });
  }
  const started = Date.now();
  try {
    const count = await refreshMiawCatalogue();
    return NextResponse.json({ ok: true, fiches: count, ms: Date.now() - started });
  } catch (error) {
    console.error("[api/miaw/catalogue] rafraîchissement impossible", error);
    return NextResponse.json(
      { ok: false, error: "Échec du rafraîchissement." },
      { status: 500 },
    );
  }
}
