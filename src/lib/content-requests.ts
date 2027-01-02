import type { ObjectId } from "mongodb";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export const CONTENT_REQUEST_TYPES = ["film", "serie", "anime", "manga", "autre"] as const;
export type ContentRequestType = (typeof CONTENT_REQUEST_TYPES)[number];
export type ContentRequestStatus = "pending" | "accepted" | "rejected";

export const CONTENT_REQUEST_TYPE_LABELS: Record<ContentRequestType, string> = {
  film: "Film",
  serie: "Série",
  anime: "Anime",
  manga: "Manga / scan / webtoon",
  autre: "Autre",
};

export const CONTENT_REQUEST_STATUS_LABELS: Record<ContentRequestStatus, string> = {
  pending: "En attente",
  accepted: "Acceptée",
  rejected: "Refusée",
};

export type ContentRequestDoc = {
  _id?: ObjectId;
  userId: string;
  userName: string;
  userEmail: string;
  title: string;
  type: ContentRequestType;
  year?: number | null;
  link?: string;
  tmdbId?: number | null;
  tmdbMediaType?: "movie" | "tv" | null;
  note?: string;
  status: ContentRequestStatus;
  adminNote?: string;
  createdAt: Date;
  updatedAt: Date;
  handledAt?: Date | null;
};

export type ContentRequestItem = {
  id: string;
  title: string;
  type: ContentRequestType;
  year: number | null;
  link: string;
  tmdbId: number | null;
  tmdbMediaType: "movie" | "tv" | null;
  note: string;
  status: ContentRequestStatus;
  adminNote: string;
  createdAt: string;
  updatedAt: string;
};

export function serializeContentRequest(doc: ContentRequestDoc): ContentRequestItem {
  return {
    id: doc._id?.toString() ?? "",
    title: doc.title,
    type: doc.type,
    year: doc.year ?? null,
    link: doc.link ?? "",
    tmdbId: doc.tmdbId ?? null,
    tmdbMediaType: doc.tmdbMediaType ?? null,
    note: doc.note ?? "",
    status: doc.status,
    adminNote: doc.adminNote ?? "",
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function contentRequests() {
  return scopedCollection<ContentRequestDoc>(await getDb(), COLLECTIONS.accueil, KINDS.contentRequest);
}
