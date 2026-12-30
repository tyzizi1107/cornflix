import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { dmcaReports } from "@/lib/dmca-report";
import { adminDmcaNotices } from "@/lib/admin-dmca-notices.mjs";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };

export async function GET() {
  const user = await getSessionUser();
  if (user?.role !== "admin") return NextResponse.json({ error: "Accès réservé à l’administration." }, { status: 403, headers });
  try {
    // Le signalement est la source de vérité : pas de deuxième écriture ni
    // de doublons. Les demandes traitées quittent automatiquement la cloche.
    const reports = await (await dmcaReports()).find({ status: "pending" }, {
      projection: { _id: 1, status: 1, category: 1 },
    }).sort({ createdAt: -1 }).limit(100).toArray();
    return NextResponse.json({ notices: adminDmcaNotices(reports) }, { headers });
  } catch {
    return NextResponse.json({ error: "Notifications administratives indisponibles." }, { status: 503, headers });
  }
}
