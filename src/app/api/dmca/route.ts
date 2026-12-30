import { NextResponse } from "next/server";
import { getClientIp, isSameOrigin, jsonError } from "@/lib/api";
import { dmcaReports } from "@/lib/dmca-report";
import { parseDmcaReport } from "@/lib/dmca-validation.mjs";
import { rateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  if (!rateLimit(`dmca:${getClientIp(request)}`, 5, 15 * 60_000).ok) return jsonError(429, "Trop de demandes. Réessayez dans quelques minutes.");
  if (Number(request.headers.get("content-length")) > 32_000) return jsonError(413, "Demande trop volumineuse.");
  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 32_000) return jsonError(413, "Demande trop volumineuse.");
    body = JSON.parse(raw);
  } catch { return jsonError(400, "Requête invalide."); }
  // Piège anti-spam : un champ invisible rempli par un robot est refusé.
  const honey = (body as { website?: unknown } | null)?.website;
  if (typeof honey === "string" && honey.trim().length > 0) return jsonError(400, "Requête invalide.");
  const report = parseDmcaReport(body);
  if (!report) return jsonError(422, "Vérifiez les champs et la confirmation du formulaire.");
  try {
    const result = await (await dmcaReports()).insertOne({ ...report, status: "pending", createdAt: new Date() });
    return NextResponse.json({ reference: result.insertedId.toString() }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError(503, "Le signalement n’a pas pu être enregistré. Réessayez plus tard.");
  }
}
