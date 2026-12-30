import { type ObjectId } from "mongodb";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export type DmcaReport = {
  _id?: ObjectId;
  name: string;
  email: string;
  organization?: string;
  category?: "copyright" | "followup" | "other";
  role?: "owner" | "representative" | null;
  previousReference?: string;
  contentUrl: string;
  contentUrls?: string[];
  work: string;
  message: string;
  signature?: string;
  confirmed?: boolean;
  goodFaith?: boolean;
  createdAt: Date;
  status: "pending" | "reviewed";
  reviewedAt?: Date | null;
};

export async function dmcaReports() {
  return scopedCollection<DmcaReport>(await getDb(), COLLECTIONS.accueil, KINDS.dmcaReport);
}
