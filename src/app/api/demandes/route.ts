import { ObjectId } from "mongodb";
import { getSessionUser } from "@/lib/auth";
import { isSameOrigin, jsonError, readJson } from "@/lib/api";
import { findExistingCatalogueItem } from "@/lib/catalogue-check";
import { normalizeTitle } from "@/lib/title-search";
import {
  CONTENT_REQUEST_TYPES,
  contentRequests,
  serializeContentRequest,
  type ContentRequestDoc,
  type ContentRequestType,
} from "@/lib/content-requests";

export const dynamic = "force-dynamic";

type Payload = {
  title?: unknown;
  type?: unknown;
  year?: unknown;
  link?: unknown;
  note?: unknown;
  tmdbId?: unknown;
  tmdbMediaType?: unknown;
};

const MAX_PENDING = 5;
const MAX_PER_DAY = 10;

function validLink(value: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && value.length <= 500;
  } catch {
    return false;
  }
}

export async function GET() {
  const session = await getSessionUser();
  if (!session) return jsonError(401, "Vous devez être connecté.");
  try {
    const docs = await (await contentRequests())
      .find({ userId: session.id })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
    return Response.json(
      { items: docs.map(serializeContentRequest) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return jsonError(503, "Les demandes sont momentanément indisponibles.");
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  const session = await getSessionUser();
  if (!session) return jsonError(401, "Vous devez être connecté.");

  const body = await readJson<Payload>(request);
  const title = typeof body?.title === "string" ? body.title.trim().replace(/\s+/g, " ") : "";
  if (title.length < 2 || title.length > 150) {
    return jsonError(422, "Indiquez un titre entre 2 et 150 caractères.");
  }
  const rawType = typeof body?.type === "string" ? body.type : "";
  if (!CONTENT_REQUEST_TYPES.includes(rawType as ContentRequestType)) {
    return jsonError(422, "Choisissez un type de contenu valide.");
  }
  const type = rawType as ContentRequestType;

  let year: number | null = null;
  if (body?.year !== undefined && body?.year !== null && body?.year !== "") {
    const parsed = Number(body.year);
    if (!Number.isInteger(parsed) || parsed < 1900 || parsed > 2100) {
      return jsonError(422, "L’année doit être comprise entre 1900 et 2100.");
    }
    year = parsed;
  }

  let tmdbId: number | null = null;
  let tmdbMediaType: "movie" | "tv" | null = null;
  if (body?.tmdbId !== undefined && body?.tmdbId !== null && body?.tmdbId !== "") {
    const id = Number(body.tmdbId);
    if (!Number.isInteger(id) || id < 1 || id > 999999999) return jsonError(422, "Identifiant TMDB invalide.");
    if (body.tmdbMediaType !== "movie" && body.tmdbMediaType !== "tv") return jsonError(422, "Type TMDB invalide.");
    tmdbId = id;
    tmdbMediaType = body.tmdbMediaType;
  }
  let link = typeof body?.link === "string" ? body.link.trim() : "";
  if (tmdbId && tmdbMediaType && !link) {
    link = `https://www.themoviedb.org/${tmdbMediaType}/${tmdbId}`;
  }
  if (!validLink(link)) {
    return jsonError(422, "Le lien doit être une adresse http ou https valide.");
  }
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (note.length > 1000) return jsonError(422, "La précision ne doit pas dépasser 1000 caractères.");

  try {
    const collection = await contentRequests();
    // Une seule demande active par fiche et par membre (même titre ou même fiche TMDB).
    const wantedTitle = normalizeTitle(title);
    const owned = await collection
      .find(
        { userId: session.id, status: { $in: ["pending", "accepted"] } },
        { projection: { title: 1, type: 1, tmdbId: 1, tmdbMediaType: 1, status: 1 } },
      )
      .toArray();
    const duplicate = owned.find((doc) => {
      if (tmdbId && tmdbMediaType && doc.tmdbId === tmdbId && doc.tmdbMediaType === tmdbMediaType) return true;
      return doc.type === type && normalizeTitle(doc.title ?? "") === wantedTitle;
    });
    if (duplicate) {
      return Response.json(
        {
          error: duplicate.status === "accepted"
            ? "Vous avez déjà une demande acceptée pour cette fiche."
            : "Vous avez déjà envoyé une demande pour cette fiche. Elle est en attente de traitement.",
        },
        { status: 409, headers: { "Cache-Control": "no-store" } },
      );
    }

    const existing = await findExistingCatalogueItem({ title, type, tmdbId, tmdbMediaType });
    if (existing) {
      return Response.json(
        {
          error: `Ce titre est déjà disponible sur le catalogue : ${existing.title}.`,
          existing,
        },
        { status: 409, headers: { "Cache-Control": "no-store" } },
      );
    }

    const now = new Date();
    const [pending, today] = await Promise.all([
      collection.countDocuments({ userId: session.id, status: "pending" }),
      collection.countDocuments({ userId: session.id, createdAt: { $gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } }),
    ]);
    if (pending >= MAX_PENDING) {
      return jsonError(429, "Vous avez déjà plusieurs demandes en attente. Attendez qu’elles soient traitées.");
    }
    if (today >= MAX_PER_DAY) {
      return jsonError(429, "Limite de demandes atteinte pour aujourd’hui. Réessayez demain.");
    }

    const doc: ContentRequestDoc = {
      userId: session.id,
      userName: session.name,
      userEmail: session.email,
      title,
      type,
      year,
      ...(link ? { link } : {}),
      ...(tmdbId && tmdbMediaType ? { tmdbId, tmdbMediaType } : {}),
      ...(note ? { note } : {}),
      status: "pending",
      createdAt: now,
      updatedAt: now,
      handledAt: null,
    };
    const result = await collection.insertOne(doc);
    return Response.json(
      { item: serializeContentRequest({ ...doc, _id: result.insertedId }) },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return jsonError(503, "Impossible d’enregistrer la demande pour le moment.");
  }
}

/** Retire une demande envoyée par le membre connecté. */
export async function DELETE(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  const session = await getSessionUser();
  if (!session) return jsonError(401, "Vous devez être connecté.");
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!ObjectId.isValid(id)) return jsonError(422, "Demande invalide.");
  try {
    const collection = await contentRequests();
    const result = await collection.deleteOne({ _id: new ObjectId(id), userId: session.id });
    if (result.deletedCount === 0) return jsonError(404, "Demande introuvable.");
    return Response.json({ ok: true, id }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError(503, "Impossible de retirer la demande pour le moment.");
  }
}
