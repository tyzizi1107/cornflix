import { NextResponse } from "next/server";

import { fillPlanDocuments } from "@/lib/miaw-fiches";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Même jeton que la veille : ces routes ne sont pas publiques. */
function authorized(request: Request): boolean {
  const expected = process.env.VEILLE_TOKEN;
  if (!expected) return false;
  const given = request.headers.get("x-veille-token") ?? new URL(request.url).searchParams.get("token");
  return given === expected;
}

/**
 * Remplit les fiches `catalogue` des entrées du plan Miaw qui n'en ont pas.
 *
 * `POST { limit?, offset? }` — utilisé par `fill-plan-documents.mjs` : le
 * script ne peut pas importer le module (alias `@/`), le serveur si.
 */
export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { limit?: number; offset?: number };
  const limit = Math.min(60, Math.max(1, Number(body.limit) || 20));
  const offset = Math.max(0, Number(body.offset) || 0);
  const result = await fillPlanDocuments({ limit, offset });
  return NextResponse.json({
    total: result.total,
    written: result.written,
    skipped: result.skipped,
    // Une page pleine = il en reste au-delà de ce lot.
    remaining: result.total === limit ? -1 : 0,
  });
}
