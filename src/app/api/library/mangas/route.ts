import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";

import { isSameOrigin, readJson } from "@/lib/api";
import { getSessionUser } from "@/lib/auth";
import type { UserDoc } from "@/lib/db-types";
import {
  isMangaSlug,
  mangaProgressVersApi,
  parseMangaProgressEntry,
} from "@/lib/manga-progress";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export const dynamic = "force-dynamic";

function apiError(status: number, message: string) {
  return NextResponse.json({ erreur: message }, { status });
}

type Payload = {
  identifiantManga?: unknown;
  mangaId?: unknown;
  progression?: unknown;
  entree?: unknown;
};

export async function GET() {
  const session = await getSessionUser();
  if (!session) return apiError(401, "Vous devez être connecté.");

  const db = await getDb();
  const user = await scopedCollection<UserDoc>(db, COLLECTIONS.comptes, KINDS.user).findOne(
    { _id: new ObjectId(session.id) },
    { projection: { mangaProgress: 1, mangaProgressClearedAt: 1 } },
  );

  const progression = Object.fromEntries(
    Object.entries(user?.mangaProgress ?? {}).map(([slug, entry]) => [
      slug,
      mangaProgressVersApi({ ...entry, slug }),
    ]),
  );
  return NextResponse.json(
    {
      progression,
      progressionSupprimeeLe: user?.mangaProgressClearedAt ?? {},
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return apiError(403, "Origine non autorisée.");
  const session = await getSessionUser();
  if (!session) return apiError(401, "Vous devez être connecté.");

  const body = await readJson<Payload>(request);
  const slug = body?.identifiantManga ?? body?.mangaId;
  if (!body || !isMangaSlug(slug)) return apiError(400, "Manga invalide.");
  const entry = parseMangaProgressEntry(slug, body.progression ?? body.entree);
  if (!entry) return apiError(422, "Progression de manga invalide.");

  const userId = new ObjectId(session.id);
  const path = `mangaProgress.${slug}`;
  const clearedPath = `mangaProgressClearedAt.${slug}`;
  const { slug: _slug, ...stored } = entry;
  const db = await getDb();
  await scopedCollection<UserDoc>(db, COLLECTIONS.comptes, KINDS.user).updateOne(
    {
      _id: userId,
      $and: [
        {
          $or: [
            { [`${path}.updatedAt`]: { $lt: stored.updatedAt } },
            { [`${path}.updatedAt`]: { $exists: false } },
          ],
        },
        {
          $or: [
            { [clearedPath]: { $lt: stored.updatedAt } },
            { [clearedPath]: { $exists: false } },
          ],
        },
      ],
    },
    { $set: { [path]: stored }, $unset: { [clearedPath]: "" } },
  );

  return NextResponse.json({ succes: true });
}

export async function DELETE(request: Request) {
  if (!isSameOrigin(request)) return apiError(403, "Origine non autorisée.");
  const session = await getSessionUser();
  if (!session) return apiError(401, "Vous devez être connecté.");

  const body = await readJson<Payload>(request);
  const slug = body?.identifiantManga ?? body?.mangaId;
  if (!body || !isMangaSlug(slug)) return apiError(400, "Manga invalide.");

  const db = await getDb();
  await scopedCollection<UserDoc>(db, COLLECTIONS.comptes, KINDS.user).updateOne(
    { _id: new ObjectId(session.id) },
    {
      $unset: { [`mangaProgress.${slug}`]: "" },
      $set: { [`mangaProgressClearedAt.${slug}`]: Date.now() },
    },
  );
  return NextResponse.json({ succes: true });
}
