import type { Metadata } from "next";
import { ObjectId } from "mongodb";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { getSessionUser } from "@/lib/auth";
import { dmcaReports } from "@/lib/dmca-report";
import { AdminPageHeader } from "@/components/admin/page-header";

export const metadata: Metadata = { title: "CornFlix · Administration · Signalements DMCA", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
const PAGE_SIZE = 30;
const CATEGORIES = { copyright: "Droits d’auteur", followup: "Suivi ou contestation", other: "Autre signalement" };
const ROLES = { owner: "Titulaire des droits", representative: "Représentant autorisé" };

async function changeStatus(formData: FormData) {
  "use server";
  const admin = await getSessionUser();
  if (admin?.role !== "admin") return;
  const id = formData.get("id");
  const status = formData.get("status");
  if (typeof id !== "string" || !ObjectId.isValid(id) || (status !== "pending" && status !== "reviewed")) return;
  await (await dmcaReports()).updateOne({ _id: new ObjectId(id) }, { $set: { status, reviewedAt: status === "reviewed" ? new Date() : null } });
  revalidatePath("/administration/dmca");
  revalidatePath("/admin/dmca");
}

export default async function DmcaAdminPage({ searchParams }: { searchParams: Promise<{ page?: string; report?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/connexion?next=/administration/dmca");
  if (user.role !== "admin") redirect("/compte");
  const { page: rawPage, report: selected } = await searchParams;
  const selectedId = typeof selected === "string" && /^[a-f0-9]{24}$/i.test(selected) ? new ObjectId(selected) : null;
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(rawPage) || 1)));
  const collection = await dmcaReports();
  const [reports, total, pending] = await Promise.all([
    collection.find(selectedId ? { _id: selectedId } : {}).sort({ status: 1, createdAt: -1 }).skip(selectedId ? 0 : (page - 1) * PAGE_SIZE).limit(selectedId ? 1 : PAGE_SIZE).toArray(),
    collection.countDocuments({}),
    collection.countDocuments({ status: "pending" }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="space-y-5">
      <AdminPageHeader eyebrow="Contenus" title="Signalements DMCA" description={`${pending} demande${pending !== 1 ? "s" : ""} à examiner sur ${total}.`} />
      {selectedId && <Link href="/administration/dmca" className="inline-block text-sm text-brand-2 underline underline-offset-4">Voir tous les signalements</Link>}
      {reports.length === 0 && <p className="rounded-2xl border border-line bg-panel p-6 text-sm text-muted">Aucun signalement sur cette page.</p>}
      {reports.map(report => (
        <article key={report._id.toString()} className="rounded-2xl border border-line bg-panel p-5" data-selectable="true">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="break-words text-lg font-bold">{report.work}</h2>
              <p className="mt-1 text-xs text-muted">{report.category ? `${CATEGORIES[report.category]} · ` : ""}{new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(report.createdAt)}</p>
            </div>
            <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">{report.status === "pending" ? "À examiner" : "Traité"}</span>
          </div>
          <dl className="mt-4 grid gap-2 text-sm">
            <div><dt className="text-xs text-muted">Demandeur</dt><dd className="break-words">{report.name} · {report.email}{report.organization ? ` · ${report.organization}` : ""}{report.role ? ` · ${ROLES[report.role]}` : ""}</dd></div>
            <div><dt className="text-xs text-muted">Référence</dt><dd className="break-all font-mono text-xs">{report._id.toString()}</dd></div>
            <div><dt className="text-xs text-muted">Contenu signalé</dt><dd className="space-y-1 break-all">{(report.contentUrls?.length ? report.contentUrls : [report.contentUrl]).map(url => <p key={url}>{url}</p>)}</dd></div>
            {report.previousReference && <div><dt className="text-xs text-muted">Demande précédente</dt><dd className="break-all">{report.previousReference}</dd></div>}
            <div><dt className="text-xs text-muted">Motif</dt><dd className="whitespace-pre-wrap break-words leading-6">{report.message}</dd></div>
            {report.signature && <div><dt className="text-xs text-muted">Signature</dt><dd className="break-words">{report.signature}{report.confirmed && report.goodFaith ? " · Déclarations confirmées" : ""}</dd></div>}
          </dl>
          <form action={changeStatus} className="mt-5">
            <input type="hidden" name="id" value={report._id.toString()} />
            <input type="hidden" name="status" value={report.status === "pending" ? "reviewed" : "pending"} />
            <button type="submit" className="rounded-xl border border-line bg-bg px-4 py-2 text-sm font-semibold transition hover:border-brand-2">{report.status === "pending" ? "Marquer comme traité" : "Rouvrir le signalement"}</button>
          </form>
        </article>
      ))}
      {!selectedId && pages > 1 && <nav aria-label="Pages des signalements" className="flex items-center justify-between gap-3 text-sm">{page > 1 ? <Link href={`/administration/dmca?page=${page - 1}`}>Précédent</Link> : <span /> }<span className="text-muted">{page} / {pages}</span>{page < pages ? <Link href={`/administration/dmca?page=${page + 1}`}>Suivant</Link> : <span />}</nav>}
    </div>
  );
}
