import type { Metadata } from "next";
import { getAudienceStats, type AudienceStats } from "@/lib/analytics";

export const metadata: Metadata = { title: "CornFlix · Administration · Audience" };
export const dynamic = "force-dynamic";

function Card({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-line bg-panel/70 p-4">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="mt-2 font-display text-3xl font-semibold text-ink">{value.toLocaleString("fr-FR")}</p>
    </div>
  );
}

export default async function AudiencePage() {
  let stats: AudienceStats | null = null;
  try {
    stats = await getAudienceStats();
  } catch {
    // Le message ci-dessous suffit : le détail de l'erreur reste dans les journaux.
  }

  return (
    <div className="space-y-6">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-2">Pilotage</p>
        <h1 className="mt-1 font-display text-2xl font-semibold text-ink sm:text-3xl">Audience</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Pages consultées sur les 30 derniers jours. Mesure interne, sans cookie ni profil.
        </p>
      </header>

      {!stats ? (
        <p role="alert" className="rounded-xl border border-brand/40 bg-brand/10 p-4 text-sm text-brand-2">
          Statistiques d’audience indisponibles pour le moment.
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card label="Aujourd’hui" value={stats.today} />
            <Card label="7 derniers jours" value={stats.last7Days} />
            <Card label="30 derniers jours" value={stats.last30Days} />
          </div>

          <section className="rounded-2xl border border-line bg-panel/70 p-5">
            <h2 className="text-base font-semibold text-ink">Pages les plus consultées</h2>
            {stats.topPages.length === 0 ? (
              <p className="mt-3 text-sm text-muted">Aucune vue enregistrée pour le moment.</p>
            ) : (
              <ul className="mt-4 space-y-2">
                {stats.topPages.map((entry) => (
                  <li key={entry.path} className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 px-3 py-2 text-sm">
                    <span className="truncate font-mono text-xs text-ink" data-selectable="true">{entry.path}</span>
                    <span className="shrink-0 font-semibold text-muted">{entry.count.toLocaleString("fr-FR")}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
