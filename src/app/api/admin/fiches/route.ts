import { serverEnv } from "@/lib/server-env";
import { NextResponse } from "next/server";

import { fillPlanDocuments } from "@/lib/miaw-fiches";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Même jeton que la veille : ces routes ne sont pas publiques. */
function authorized(request: Request): boolean {
  const expected = serverEnv("VEILLE_TOKEN");
  if (!expected) return false;
  const given = request.headers.get("x-veille-token") ?? new URL(request.url).searchParams.get("token");
  return given === expected;
}

/**
 * Rattrapage des métadonnées manquantes pour les entrées Miaw et les anciennes
 * fiches catalogue qui possèdent déjà un identifiant TMDB.
 *
 * `POST { limit?, offset? }` — utilisé par `fill-plan-documents.mjs` : le
 * script ne peut pas importer le module (alias `@/`), le serveur si. Les fiches
 * complètes sont ignorées ; seules les notices incomplètes interrogent TMDB.
 */
export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { limit?: number; offset?: number };
  // La tâche peut traiter le catalogue entier en une seule passe : seuls les
  // documents incomplets déclenchent des appels TMDB, les autres sont ignorés.
  const limit = Math.min(20_000, Math.max(1, Number(body.limit) || 20));
  const offset = Math.max(0, Number(body.offset) || 0);
  const result = await fillPlanDocuments({ limit, offset });
  return NextResponse.json({
    total: result.total,
    written: result.written,
    skipped: result.skipped,
    // Reste à remplir après ce lot, calculé par `fillPlanDocuments`.
    remaining: result.remaining,
  });
}
