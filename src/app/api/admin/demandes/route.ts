import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getSessionUser } from "@/lib/auth";
import { isSameOrigin, jsonError, readJson } from "@/lib/api";
import { refreshCatalogueViews } from "@/lib/catalogue-refresh";
import { findExistingCatalogueItem, findExistingCatalogueItems } from "@/lib/catalogue-check";
import { importManualTmdb, reserveManualImport, validManualKind } from "@/lib/manual-tmdb-import";
import { contentRequestHasPlayableVideoStream } from "@/lib/stream-check";
import {
  contentRequests,
  serializeContentRequest,
  type ContentRequestDoc,
  type ContentRequestStatus,
} from "@/lib/content-requests";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };
const PAGE_SIZE = 30;

type AdminRequestItem = ReturnType<typeof serializeContentRequest> & {
  userName: string;
  userEmail: string;
  existing: Awaited<ReturnType<typeof findExistingCatalogueItem>>;
};

function adminItem(doc: ContentRequestDoc, existing: AdminRequestItem["existing"]): AdminRequestItem {
  const base = serializeContentRequest(doc);
  return {
    ...base,
    userName: doc.userName,
    userEmail: doc.userEmail,
    existing,
  };
}

async function toAdminItem(doc: ContentRequestDoc): Promise<AdminRequestItem> {
  const existing = await findExistingCatalogueItem({
    title: doc.title,
    type: doc.type,
    tmdbId: doc.tmdbId ?? null,
    tmdbMediaType: doc.tmdbMediaType ?? null,
  }).catch(() => null);
  return adminItem(doc, existing);
}

export async function GET(request: Request) {
  const admin = await getSessionUser();
  if (admin?.role !== "admin") return jsonError(403, "Accès réservé à l’administration.");

  const params = new URL(request.url).searchParams;
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(params.get("page")) || 1)));
  const rawStatus = params.get("status");
  const status: ContentRequestStatus | "" =
    rawStatus === "pending" || rawStatus === "accepted" || rawStatus === "rejected" ? rawStatus : "";
  const filter: { status?: ContentRequestStatus } = status ? { status } : {};

  try {
    const collection = await contentRequests();
    const [docs, total, pending] = await Promise.all([
      collection.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray(),
      collection.countDocuments(filter),
      collection.countDocuments({ status: "pending" }),
    ]);
    const matches = await findExistingCatalogueItems(
      docs.map((doc) => ({
        title: doc.title,
        type: doc.type,
        tmdbId: doc.tmdbId ?? null,
        tmdbMediaType: doc.tmdbMediaType ?? null,
      })),
    ).catch(() => docs.map(() => null));
    const items = docs.map((doc, index) => adminItem(doc, matches[index] ?? null));
    return NextResponse.json(
      { items, total, pending, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) },
      { headers },
    );
  } catch {
    return jsonError(503, "Impossible de charger les demandes pour le moment.");
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  const admin = await getSessionUser();
  if (admin?.role !== "admin") return jsonError(403, "Accès réservé à l’administration.");

  const body = await readJson<{ id?: unknown; status?: unknown; adminNote?: unknown }>(request);
  const id = typeof body?.id === "string" ? body.id : "";
  if (!ObjectId.isValid(id)) return jsonError(422, "Demande invalide.");
  const status = body?.status;
  if (status !== "pending" && status !== "accepted" && status !== "rejected") {
    return jsonError(422, "Statut de demande invalide.");
  }
  const adminNote = typeof body?.adminNote === "string" ? body.adminNote.trim().slice(0, 500) : "";
  if (typeof body?.adminNote === "string" && body.adminNote.trim().length > 500) {
    return jsonError(422, "La réponse ne doit pas dépasser 500 caractères.");
  }

  try {
    const now = new Date();
    const collection = await contentRequests();
    const existing = await collection.findOne({ _id: new ObjectId(id) });
    if (!existing) return jsonError(404, "Demande introuvable.");

    let finalStatus = status as ContentRequestStatus;
    let finalNote = adminNote;
    let autoRejected = false;
    let importedHref: string | null = null;
    if (status === "accepted") {
      const playable = await contentRequestHasPlayableVideoStream(existing).catch(() => false);
      if (!playable) {
        autoRejected = true;
        finalStatus = "rejected";
        const reason = "Aucun flux vidéo disponible pour cette fiche : demande refusée automatiquement.";
        finalNote = (adminNote ? `${adminNote} — ${reason}` : reason).slice(0, 500);
      } else if (existing.type !== "manga" && existing.type !== "autre") {
        // Accepte la demande seulement si la fiche est réellement au catalogue :
        // elle est ajoutée ou restaurée depuis TMDB quand elle manque.
        const match = await findExistingCatalogueItem({
          title: existing.title,
          type: existing.type,
          tmdbId: existing.tmdbId ?? null,
          tmdbMediaType: existing.tmdbMediaType ?? null,
        }).catch(() => null);
        if (!match) {
          if (existing.tmdbId && validManualKind(existing.type)) {
            const quota = reserveManualImport(admin.id);
            if (!quota.ok) {
              return jsonError(429, `Trop d’imports TMDB en peu de temps. Réessayez dans ${quota.retryAfter} secondes.`);
            }
            try {
              const imported = await importManualTmdb(existing.type, existing.tmdbId);
              importedHref = imported.item.href;
            } catch (error) {
              autoRejected = true;
              finalStatus = "rejected";
              const reason = error instanceof Error && error.message
                ? error.message
                : "Impossible d’ajouter la fiche au catalogue.";
              finalNote = (adminNote ? `${adminNote} — ${reason}` : reason).slice(0, 500);
            }
          } else {
            autoRejected = true;
            finalStatus = "rejected";
            const reason = "Fiche introuvable au catalogue et identifiant TMDB absent : demande refusée automatiquement.";
            finalNote = (adminNote ? `${adminNote} — ${reason}` : reason).slice(0, 500);
          }
        }
      }
    }

    const updated = await collection.findOneAndUpdate(
      { _id: new ObjectId(id) },
      {
        $set: {
          status: finalStatus,
          adminNote: finalNote,
          updatedAt: now,
          handledAt: finalStatus === "pending" ? null : now,
          handledBy: admin.id,
        },
      },
      { returnDocument: "after" },
    );
    if (!updated) return jsonError(404, "Demande introuvable.");
    refreshCatalogueViews(importedHref);
    if (autoRejected) {
      return NextResponse.json(
        { ok: false, rejected: true, error: finalNote, item: await toAdminItem(updated) },
        { status: 422, headers },
      );
    }
    return NextResponse.json({ ok: true, item: await toAdminItem(updated) }, { headers });
  } catch {
    return jsonError(503, "Impossible de mettre à jour la demande pour le moment.");
  }
}
