import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { dmcaReports } from "@/lib/dmca-report";
import { adminDmcaNotices } from "@/lib/admin-dmca-notices.mjs";
import { CONTENT_REQUEST_TYPE_LABELS, contentRequests } from "@/lib/content-requests";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };

export async function GET() {
  const user = await getSessionUser();
  if (user?.role !== "admin") return NextResponse.json({ error: "Accès réservé à l’administration." }, { status: 403, headers });
  try {
    // Le signalement est la source de vérité : pas de deuxième écriture ni
    // de doublons. Les demandes traitées quittent automatiquement la cloche.
    const [reports, requests] = await Promise.all([
      (await dmcaReports()).find({ status: "pending" }, {
        projection: { _id: 1, status: 1, category: 1 },
      }).sort({ createdAt: -1 }).limit(100).toArray(),
      (await contentRequests()).find({ status: "pending" }, {
        projection: { _id: 1, status: 1, title: 1, type: 1, userName: 1, createdAt: 1 },
      }).sort({ createdAt: -1 }).limit(50).toArray(),
    ]);
    const requestNotices = requests.flatMap((request) => {
      const reference = String(request._id ?? "");
      if (!/^[a-f0-9]{24}$/i.test(reference) || request.status !== "pending") return [];
      const type = CONTENT_REQUEST_TYPE_LABELS[request.type] ?? request.type;
      return [{
        id: `admin-request-${reference}`,
        kind: "adminRequest",
        title: "Nouvelle demande d’ajout",
        body: `${request.title} · ${type} — demandée par ${request.userName || "un membre"}.`,
        href: "/administration/demandes?status=pending",
        linkLabel: "Traiter la demande",
        level: "info",
      }];
    });
    return NextResponse.json({ notices: [...adminDmcaNotices(reports), ...requestNotices] }, { headers });
  } catch {
    return NextResponse.json({ error: "Notifications administratives indisponibles." }, { status: 503, headers });
  }
}
