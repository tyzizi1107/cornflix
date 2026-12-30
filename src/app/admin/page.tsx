import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { AdminPageHeader } from "@/components/admin/page-header";
import {
  BookOpenIcon,
  ChevronRightIcon,
  ClockIcon,
  HomeIcon,
  MegaphoneIcon,
  RefreshIcon,
  SparklesIcon,
  UserIcon,
} from "@/components/icons";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";
import { avatarImageSrc } from "@/lib/avatar";
import type { UserDoc } from "@/lib/db-types";

export const metadata: Metadata = { title: "CornFlix · Administration" };
export const dynamic = "force-dynamic";

type SyncPayload = {
  catalogueSync?: { totalVisible?: number } | null;
  mangaWatch?: {
    catalogueCount?: number;
    catalogueAdded?: number;
    checked?: number;
    newChapters?: number;
    failed?: number;
  } | null;
  calendar?: {
    week?: string;
    total?: number;
    films?: number;
    series?: number;
    animes?: number;
    added?: number;
    errors?: string[];
  } | null;
  errors?: string[];
};

type SyncDoc = {
  _id: string;
  cursor?: number;
  lastRun?: Date | string;
  result?: SyncPayload;
};

function formatDate(value: Date | string | null | undefined) {
  if (!value) return "Jamais";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("fr-FR").format(value);
}

async function readDashboard() {
  try {
    const db = await getDb();
    const safeCount = (work: Promise<number>) => work.catch(() => 0);
    const [catalogue, mangas, members, blocked, activeAnnouncements, sync, recentMembers] = await Promise.all([
      safeCount(scopedCollection(db, COLLECTIONS.catalogue, KINDS.anime).estimatedDocumentCount()),
      safeCount(scopedCollection(db, COLLECTIONS.mangas, KINDS.manga).estimatedDocumentCount()),
      safeCount(scopedCollection<UserDoc>(db, COLLECTIONS.comptes, KINDS.user).countDocuments({ role: "user" })),
      safeCount(scopedCollection<UserDoc>(db, COLLECTIONS.comptes, KINDS.user).countDocuments({ blockedAt: { $exists: true } })),
      safeCount(scopedCollection(db, COLLECTIONS.accueil, KINDS.annonce).countDocuments({ active: true })),
      scopedCollection<SyncDoc>(db, COLLECTIONS.accueil, KINDS.veille).findOne({ _id: "catalogue-sync" }).catch(() => null),
      scopedCollection<Pick<UserDoc, "_id" | "name" | "avatar" | "createdAt" | "blockedAt" | "role">>(db, COLLECTIONS.comptes, KINDS.user)
        .find({ role: "user" }, { projection: { name: 1, avatar: 1, createdAt: 1, blockedAt: 1 } })
        .sort({ createdAt: -1, _id: -1 })
        .limit(10)
        .toArray()
        .catch(() => null),
    ]);
    return { catalogue, mangas, members, blocked, activeAnnouncements, sync, recentMembers };
  } catch {
    return { catalogue: 0, mangas: 0, members: 0, blocked: 0, activeAnnouncements: 0, sync: null, recentMembers: null };
  }
}

const MODULES = [
  {
    href: "/administration/accueil",
    title: "Accueil",
    description: "Bannière à la une, rubriques et sélections éditoriales.",
    icon: HomeIcon,
    meta: "Mise en page",
  },
  {
    href: "/administration/catalogue",
    title: "Catalogue",
    description: "Parcourir le catalogue CornFlix et corriger les fiches locales.",
    icon: SparklesIcon,
    meta: "Fiches & corrections",
  },
  {
    href: "/administration/annonces",
    title: "Annonces",
    description: "Publier, planifier et épingler les messages du site.",
    icon: MegaphoneIcon,
    meta: "Communication",
  },
  {
    href: "/administration/comptes",
    title: "Comptes",
    description: "Rechercher un membre, bloquer un compte ou une adresse IP.",
    icon: UserIcon,
    meta: "Communauté",
  },
  {
    href: "/administration/veille",
    title: "Synchronisation",
    description: "Actualiser le catalogue, les mangas et le calendrier.",
    icon: ClockIcon,
    meta: "Catalogue, mangas & calendrier",
  },
] as const;

export default async function AdminDashboardPage() {
  const user = await getSessionUser();
  if (!user) redirect("/connexion?next=/administration");
  if (user.role !== "admin") redirect("/compte");

  const { catalogue, mangas, members, blocked, activeAnnouncements, sync, recentMembers } = await readDashboard();
  const result = sync?.result;
  const errors = result?.errors ?? [];

  const stats = [
    { label: "Fiches du catalogue", value: catalogue, detail: "documents locaux", icon: SparklesIcon },
    { label: "Mangas", value: mangas, detail: "œuvres suivies", icon: BookOpenIcon },
    { label: "Membres", value: members, detail: `${blocked} compte${blocked > 1 ? "s" : ""} bloqué${blocked > 1 ? "s" : ""}`, icon: UserIcon },
  ];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Administration"
        title="Vue d’ensemble"
        description="Pilotez le catalogue, les mangas, le calendrier, la page d’accueil, les annonces et les comptes depuis un espace unique."
        actions={
          <Link
            href="/administration/veille"
            className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-5 text-sm font-bold text-white shadow-lg shadow-brand/20 transition hover:brightness-110"
          >
            <RefreshIcon className="h-4 w-4" />
            Synchroniser
          </Link>
        }
      />

      <section aria-label="Statistiques du site" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <article key={stat.label} className="relative overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-panel to-bg-soft p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-muted">{stat.label}</p>
                  <p className="mt-2 text-3xl font-black tracking-tight text-white">{formatNumber(stat.value)}</p>
                </div>
                <Icon className="h-5 w-5 shrink-0 text-brand-2" />
              </div>
              <p className="mt-2 text-[11px] text-muted/80">{stat.detail}</p>
            </article>
          );
        })}
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
        <section className="rounded-[28px] border border-line bg-panel/55 p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3 px-1">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-2">Raccourcis</p>
              <h2 className="mt-1 text-lg font-black text-white">Gérer le site</h2>
            </div>
            <span className="rounded-full border border-line bg-black/20 px-3 py-1 text-[10px] font-semibold text-muted">
              {activeAnnouncements} annonce{activeAnnouncements > 1 ? "s" : ""} active{activeAnnouncements > 1 ? "s" : ""}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {MODULES.map((module) => {
              const Icon = module.icon;
              return (
                <Link
                  key={module.href}
                  href={module.href}
                  className="group flex flex-col justify-between rounded-2xl border border-line bg-bg/45 p-4 transition hover:border-brand/45 hover:bg-brand/[0.06]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <Icon className="h-5 w-5 text-muted transition group-hover:text-brand-2" />
                      <span className="rounded-full border border-line px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-muted">
                        {module.meta}
                      </span>
                    </div>
                    <h3 className="mt-3 text-sm font-bold text-white">{module.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{module.description}</p>
                  </div>
                  <span className="mt-4 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-2">
                    Ouvrir
                    <ChevronRightIcon className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                  </span>
                </Link>
              );
            })}
          </div>
        </section>

        <aside className="space-y-4">
          <section className="rounded-[28px] border border-line bg-panel/55 p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-2">Dernière passe</p>
                <h2 className="mt-1 text-lg font-black text-white">Synchronisation</h2>
              </div>
              <ClockIcon className="h-5 w-5 shrink-0 text-muted" />
            </div>
            <p className="mt-3 text-xs text-muted">
              Dernière exécution : <span className="font-semibold text-white">{formatDate(sync?.lastRun)}</span>
            </p>

            {result ? (
              <dl className="mt-4 grid grid-cols-2 gap-2">
                <Metric label="Fiches du catalogue" value={result.catalogueSync?.totalVisible ?? 0} />
                <Metric label="Mangas ajoutés" value={result.mangaWatch?.catalogueAdded ?? 0} />
                <Metric label="Nouveaux chapitres" value={result.mangaWatch?.newChapters ?? 0} />
                <Metric label="Sorties calendrier" value={result.calendar?.total ?? 0} />
                <Metric label="Ajouts au calendrier" value={result.calendar?.added ?? 0} />
              </dl>
            ) : (
              <p className="mt-4 rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
                Aucune synchronisation enregistrée pour le moment.
              </p>
            )}

            {errors.length > 0 && (
              <ul className="mt-4 space-y-1.5 rounded-xl border border-amber-400/20 bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-200">
                {errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Liste des membres" className="rounded-[28px] border border-line bg-panel/55 p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-black text-white">Membres <span className="ml-1 text-sm font-medium tabular-nums text-muted">({formatNumber(members)})</span></h2>
              <UserIcon className="h-5 w-5 shrink-0 text-brand-2" />
            </div>
            {recentMembers === null ? (
              <p className="mt-4 text-sm text-muted">La liste est momentanément indisponible.</p>
            ) : recentMembers.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-line p-4 text-center text-xs text-muted">Aucun membre inscrit.</p>
            ) : (
              <ul className="mt-3 max-h-[360px] divide-y divide-white/[0.06] overflow-y-auto">
                {recentMembers.map(member => (
                  <li key={member._id!.toString()} className="flex min-w-0 items-center gap-3 py-3">
                    <img src={avatarImageSrc(member.avatar)} alt="" className="size-10 shrink-0 rounded-xl border border-line object-cover" loading="lazy" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-white" title={member.name}>{member.name || "Membre"}</p>
                      <p className="mt-0.5 truncate text-[11px] text-muted">Inscrit le {formatDate(member.createdAt)}</p>
                    </div>
                    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-[10px] font-semibold ${member.blockedAt ? "bg-red-500/10 text-red-300" : "bg-emerald-500/10 text-emerald-300"}`}>
                      <span className="size-1.5 rounded-full bg-current" />{member.blockedAt ? "Bloqué" : "Actif"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/administration/comptes" className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/45 px-3 py-3 text-xs font-semibold text-brand-2 transition hover:border-brand/50">
              Voir tous les membres <ChevronRightIcon className="size-4" />
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-line bg-bg/45 px-3 py-2.5">
      <dt className="text-[9px] font-bold uppercase tracking-[0.12em] text-muted">{label}</dt>
      <dd className="mt-1 text-lg font-black text-white">{formatNumber(value)}</dd>
    </div>
  );
}
