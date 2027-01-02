import { getSessionUser } from "@/lib/auth";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";
import { isSameOrigin, jsonError, readJson } from "@/lib/api";

// La clé unique arbitre aussi deux onglets ou appareils ouverts ensemble.
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  const user = await getSessionUser();
  const body = await readJson<{ id?: string; account?: string }>(request);
  if (!user || user.id !== body?.account) return jsonError(401, "Session expirée.");
  const id = body.id;
  if (typeof id !== "string" || !id.trim() || id.length > 300)
    return jsonError(400, "Notification invalide.");
  if ((id.startsWith("admin-dmca-") || id.startsWith("admin-request-")) && user.role !== "admin") return jsonError(403, "Accès réservé à l’administration.");
  const receipts = scopedCollection<{ _id: string; seenAt: Date }>(await getDb(), COLLECTIONS.comptes, KINDS.noticeReceipt);
  try {
    await receipts.insertOne({ _id: user.id + ":" + id, seenAt: new Date() });
    return Response.json({ show: true });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    return Response.json({ show: false });
  }
}
