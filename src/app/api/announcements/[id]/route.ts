import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { isSameOrigin, jsonError } from "@/lib/api";
import { getSessionUser } from "@/lib/auth";
import { parseAnnouncementInput, toAnnouncement } from "@/lib/announcements";
import { readAnnouncementRequest, AnnouncementRequestError, prepareAnnouncementImages, AnnouncementImageError } from "@/lib/announcement-images.mjs";
import type { AnnouncementDoc } from "@/lib/db-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

type Params = { params: Promise<{ id: string }> };

async function requireAdmin() {
  const user = await getSessionUser();
  if (user?.role !== "admin") return null;
  return user;
}

export async function PATCH(request: Request, { params }: Params) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  const admin = await requireAdmin();
  if (!admin) return jsonError(403, "Accès réservé à l'administration.");

  const { id } = await params;
  if (!/^[a-f0-9]{24}$/i.test(id)) return jsonError(400, "Identifiant invalide.");

  let body: Record<string,unknown>;
  try { body = await readAnnouncementRequest(request); }
  catch(error) { return jsonError(error instanceof AnnouncementRequestError ? error.status : 400, error instanceof Error ? error.message : "Requête invalide."); }
  const parsed = parseAnnouncementInput(body);
if (parsed.ok === false) {
  return jsonError(422, "Annonce invalide.", parsed.errors);
}

  const db = await getDb();
  const collection = scopedCollection<AnnouncementDoc>(db, COLLECTIONS.accueil, KINDS.annonce);
  const objectId = new ObjectId(id);
  const current = body.images === undefined ? null : await collection.findOne({_id:objectId});
  if(body.images !== undefined && !current) return jsonError(404,"Annonce introuvable.");
  let images: AnnouncementDoc["images"];
  try { images = await prepareAnnouncementImages(body.images,current?.images); }
  catch(error) { if(error instanceof AnnouncementImageError) return jsonError(422,"Images invalides.",{images:error.message}); throw error; }
  const result = await collection.findOneAndUpdate(
      { _id: objectId, ...(current ? {updatedAt:current.updatedAt} : {}) },
      { $set: { ...parsed.value, ...(images ? {images} : {}), updatedAt: new Date(), createdBy: admin.email } },
      { returnDocument: "after", projection: {"images.data":0} },
    );

  if (!result) return current ? jsonError(409,"Annonce modifiée entre-temps. Rechargez la page.") : jsonError(404, "Annonce introuvable.");
  return NextResponse.json({ announcement: toAnnouncement(result) });
}

export async function DELETE(request: Request, { params }: Params) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  const admin = await requireAdmin();
  if (!admin) return jsonError(403, "Accès réservé à l'administration.");

  const { id } = await params;
  if (!/^[a-f0-9]{24}$/i.test(id)) return jsonError(400, "Identifiant invalide.");

  const db = await getDb();
  const result = await scopedCollection<AnnouncementDoc>(db, COLLECTIONS.accueil, KINDS.annonce)
    .deleteOne({ _id: new ObjectId(id) });

  if (result.deletedCount === 0) return jsonError(404, "Annonce introuvable.");
  return NextResponse.json({ ok: true });
}
