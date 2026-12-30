import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { isSameOrigin, jsonError } from "@/lib/api";
import { getSessionUser } from "@/lib/auth";
import { getActiveAnnouncements, getAllAnnouncements, parseAnnouncementInput, toAnnouncement } from "@/lib/announcements";
import { readAnnouncementRequest, AnnouncementRequestError, prepareAnnouncementImages, AnnouncementImageError } from "@/lib/announcement-images.mjs";
import type { AnnouncementDoc } from "@/lib/db-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const scope = new URL(request.url).searchParams.get("scope");
  const user = await getSessionUser();

  if (scope === "all") {
    if (user?.role !== "admin") return jsonError(403, "Accès réservé à l'administration.");
    return NextResponse.json(
      { announcements: await getAllAnnouncements() },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { announcements: await getActiveAnnouncements() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");

  const user = await getSessionUser();
  if (user?.role !== "admin") return jsonError(403, "Accès réservé à l'administration.");

  let body: Record<string,unknown>;
  try { body = await readAnnouncementRequest(request); }
  catch(error) { return jsonError(error instanceof AnnouncementRequestError ? error.status : 400, error instanceof Error ? error.message : "Requête invalide."); }
  const parsed = parseAnnouncementInput(body);
  if (parsed.ok === false) {
  return jsonError(422, "Annonce invalide.", parsed.errors);
}

  let images: AnnouncementDoc["images"];
  try { images = await prepareAnnouncementImages(body.images); }
  catch(error) { if(error instanceof AnnouncementImageError) return jsonError(422,"Images invalides.",{images:error.message}); throw error; }
  const db = await getDb();
  const now = new Date();
  const document: AnnouncementDoc = {
    ...parsed.value,
    ...(images ? {images} : {}),
    createdAt: now,
    updatedAt: now,
    createdBy: user.email,
  };

  const result = await scopedCollection<AnnouncementDoc>(db, COLLECTIONS.accueil, KINDS.annonce)
    .insertOne(document);

  return NextResponse.json(
    { announcement: toAnnouncement({ ...document, _id: result.insertedId as ObjectId }) },
    { status: 201 },
  );
}
