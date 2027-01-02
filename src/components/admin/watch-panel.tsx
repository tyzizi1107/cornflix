"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AdminPageHeader } from "@/components/admin/page-header";
import { AlertTriangleIcon, BookOpenIcon, CalendarIcon, ClockIcon, LoaderIcon, RefreshIcon, SparklesIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import type { MangaSweepState } from "@/lib/mangas-types";
import type { CatalogueCoverage } from "@/lib/catalogue-import";
import { MANGA_SWEEP_DELAY_MS } from "@/lib/manga-source-data";

type SyncTarget = "catalogue" | "mangas" | "calendar" | "all";

type SyncEventAction = "start" | "step" | "add" | "update" | "remove" | "info" | "warning" | "error" | "done";

type SyncEvent = {
  id: string;
  at: string;
  source: "sync" | "catalogue" | "mangas" | "calendar";
  action: SyncEventAction;
  title?: string;
  detail?: string;
};

type SyncProgress = {
  running: boolean;
  target: string | null;
  startedAt: string | null;
  updatedAt: string | null;
  finishedAt: string | null;
  step: string | null;
  events: SyncEvent[];
  counts: Record<string, number>;
};

type SyncResult = {
  catalogueSync?: {totalVisible: number; discovered?:number; imported?:number; enriched?:number; pending?:number; unmatched?:number; pagesDone?:number; pagesTotal?:number; complete?:boolean; waiting?:boolean; coverage?:CatalogueCoverage} | null;
  mangaWatch?: {
    catalogueCount: number;
    catalogueAdded: number;
    checked: number;
    newChapters: number;
    failed: number;
    available?: number;
    totalVersions?: number;
    knownVersions?: number;
    knownMangas?: number;
    sweep?: MangaSweepState;
  } | null;
  calendar?: {
    week: string;
    total: number;
    films: number;
    series: number;
    animes: number;
    scans?: number;
    webcomics?: number;
    added: number;
    errors?: string[];
  } | null;
  errors?: string[];
};

type LastRun = {
  lastRun?: string;
  cursor?: number;
  mangaSweep?: MangaSweepState | null;
  result?: SyncResult;
};

function formatRunDate(value: string | undefined) {
  if (!value) return "Jamais";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" }).format(date);
}

function formatEventTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(date);
}

function countAction(counts: Record<string, number> | undefined, action: "add" | "update" | "remove") {
  return Object.entries(counts ?? {})
    .filter(([key]) => key.endsWith(`.${action}`))
    .reduce((total, [, value]) => total + value, 0);
}

const SOURCE_LABELS: Record<SyncEvent["source"], string> = {
  sync: "Synchronisation",
  catalogue: "Catalogue",
  mangas: "Mangas",
  calendar: "Calendrier",
};

const ACTION_LABELS: Record<SyncEventAction, string> = {
  start: "Début",
  step: "Étape",
  add: "Ajouté",
  update: "Mis à jour",
  remove: "Retiré",
  info: "Info",
  warning: "Attention",
  error: "Erreur",
  done: "Terminé",
};

const ACTION_STYLES: Record<SyncEventAction, string> = {
  start: "border-brand/35 bg-brand/10 text-brand-2",
  step: "border-brand/25 bg-brand/[0.06] text-brand-2",
  add: "border-emerald-400/25 bg-emerald-500/10 text-emerald-200",
  update: "border-sky-400/25 bg-sky-500/10 text-sky-200",
  remove: "border-red-400/25 bg-red-500/10 text-red-200",
  info: "border-line bg-black/15 text-muted",
  warning: "border-amber-400/25 bg-amber-500/10 text-amber-200",
  error: "border-red-400/25 bg-red-500/10 text-red-200",
  done: "border-emerald-400/25 bg-emerald-500/10 text-emerald-200",
};

const CARDS = [
  {
    key: "catalogue" as const,
    title: "Catalogue",
    description: "Importe les catalogues Miaw, Anime-Sama et DessinAnime puis enrichit les fiches avec TMDB.",
    icon: SparklesIcon,
    tag: "Catalogue",
    points: ["Films, séries et animes", "Métadonnées TMDB · reprise automatique par lots"],
    action: "Actualiser le catalogue",
  },
  {
    key: "mangas" as const,
    title: "Mangas",
    description: "Parcourt le catalogue complet disponible et vérifie progressivement les chapitres.",
    icon: BookOpenIcon,
    tag: "Scans",
    points: ["Toutes les pages du catalogue et du sitemap", "Vérification complète par lots successifs", "Pause et reprise sans perdre l’avancement"],
    action: "Actualiser les mangas",
  },
  {
    key: "calendar" as const,
    title: "Calendrier",
    description: "Construit le planning de la semaine : films, séries, animes, scans et webcomics.",
    icon: CalendarIcon,
    tag: "Sorties",
    points: ["Sorties films et séries via TMDB", "Épisodes de la semaine", "Animes, scans et webcomics Anime-Sama"],
    action: "Actualiser le calendrier",
  },
];

export function WatchPanel() {
  const [busy, setBusy] = useState<SyncTarget | null>(null);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [lastRun, setLastRun] = useState<LastRun | null>(null);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const stopRequested = useRef(false);
  const runningRef = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; stopRequested.current = true; };
  }, []);

  const loadPrevious = useCallback(async () => {
    try {
      const response = await fetch("/api/administration/veille", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { previous?: LastRun | null; progress?: SyncProgress | null };
      if (!mounted.current) return;
      if (data.previous) setLastRun(data.previous);
      setProgress(data.progress ?? null);
    } catch {
      // L’état précédent reste simplement indisponible.
    }
  }, []);

  useEffect(() => {
    void loadPrevious();
  }, [loadPrevious]);

  const isRunning = Boolean(busy) || Boolean(progress?.running);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      void loadPrevious();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, loadPrevious]);

  async function run(target: SyncTarget) {
    if (runningRef.current) return;
    runningRef.current = true;
    stopRequested.current = false;
    setBusy(target);
    setStopping(false);
    setError(null);
    setResult(null);
    let sweepMode: "start" | "continue" = "start";
    try {
      do {
        const response = await fetch("/api/administration/veille", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target, ...(target === "mangas" ? { sweep: sweepMode } : {}) }),
        });
        const data = (await response.json().catch(() => ({}))) as SyncResult & { error?: string; retryAfterMs?:number };
        if(response.status===409 && target==="catalogue"){
          // Un autre lot possède le verrou : attendre sans écraser ses compteurs.
          // Vérifier régulièrement pour reprendre dès qu'il libère le verrou.
          setWaiting(true);
          await loadPrevious();
          const delay=Math.max(2000,Math.min(10_000,data.retryAfterMs??5000));
          const nextAttempt=Date.now()+delay;
          while(!stopRequested.current&&mounted.current&&Date.now()<nextAttempt){
            await new Promise(resolve=>window.setTimeout(resolve,Math.min(1000,Math.max(50,nextAttempt-Date.now()))));
          }
          if(mounted.current)setWaiting(false);
          continue;
        }
        if (!response.ok) throw new Error(data.error ?? "Synchronisation impossible.");
        if (!mounted.current) break;
        setResult(data);
        const sweep = data.mangaWatch?.sweep;
        const next: LastRun = { lastRun: new Date().toISOString(), result: data, ...(sweep ? { mangaSweep: sweep } : {}) };
        setLastRun((current) => ({ ...current, ...next }));
        await loadPrevious();
        if (target === "catalogue") {
          const catalogue = data.catalogueSync;
          if (!catalogue || catalogue.complete || catalogue.waiting || stopRequested.current) break;
        } else {
          if (target !== "mangas" || !sweep || !sweep.pending.length || sweep.pausedReason || stopRequested.current) break;
          sweepMode = "continue";
        }
        // L'attente est également vérifiée côté serveur : pas de lots en rafale.
        setWaiting(true);
        // Une attente relative évite de relancer en boucle si les horloges
        // du navigateur et du serveur sont décalées.
        const nextLocalBatchAt = Date.now() + (target === "catalogue" ? 2000 : MANGA_SWEEP_DELAY_MS);
        while (!stopRequested.current && Date.now() < nextLocalBatchAt) {
          await new Promise(resolve => window.setTimeout(resolve, Math.min(1000, Math.max(50, nextLocalBatchAt - Date.now()))));
        }
        if (mounted.current) setWaiting(false);
      } while (!stopRequested.current && mounted.current);
    } catch (cause) {
      if (mounted.current) {
        setError(cause instanceof Error ? cause.message : "Synchronisation impossible.");
        void loadPrevious();
      }
    } finally {
      runningRef.current = false;
      if (mounted.current) {
        setBusy(null);
        setStopping(false);
        setWaiting(false);
      }
    }
  }

  const sweep = lastRun?.mangaSweep ?? result?.mangaWatch?.sweep;
  const sweepCompleted = sweep ? Math.max(0, sweep.total - sweep.pending.length) : 0;
  const sweepPercent = sweep?.total ? Math.floor(100 * sweepCompleted / sweep.total) : 0;
  const sweepActive = busy === "mangas";

  const shown = result ?? lastRun?.result ?? null;
  const shownErrors = shown?.errors ?? [];
  const liveEvents = progress?.events ? [...progress.events].reverse() : [];
  const addedCount = countAction(progress?.counts, "add");
  const updatedCount = countAction(progress?.counts, "update");
  const removedCount = countAction(progress?.counts, "remove");
  const runningTarget = busy ?? (progress?.running ? (progress.target as SyncTarget | null) : null);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Pilotage"
        title="Synchronisation"
        description="Lancez manuellement la mise à jour du catalogue, des mangas et du calendrier des sorties. Une seule opération peut tourner à la fois."
        actions={
          <button
            type="button"
            disabled={isRunning}
            onClick={() => void run("all")}
            className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-5 text-sm font-bold text-white shadow-lg shadow-brand/20 transition hover:brightness-110 disabled:cursor-wait disabled:opacity-55"
          >
            {runningTarget === "all" ? <LoaderIcon className="h-4 w-4 animate-spin" /> : <RefreshIcon className="h-4 w-4" />}
            {runningTarget === "all" ? "Synchronisation…" : "Tout synchroniser"}
          </button>
        }
      />

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {CARDS.map((card) => {
          const Icon = card.icon;
          const active = runningTarget === card.key;
          return (
            <article key={card.key} className="flex flex-col rounded-[28px] border border-line bg-panel/55 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <Icon className="h-5 w-5 shrink-0 text-brand-2" />
                <span className="rounded-full border border-line bg-black/15 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.14em] text-muted">
                  {card.tag}
                </span>
              </div>
              <h2 className="mt-4 text-lg font-black text-white">{card.title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{card.description}</p>
              <ul className="mt-4 space-y-1.5 text-xs text-muted">
                {card.points.map((point) => (
                  <li key={point} className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-2" />
                    {point}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-5">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void run(card.key)}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full border border-brand/35 bg-brand/10 px-4 text-xs font-bold text-white transition hover:bg-brand hover:text-white disabled:cursor-wait disabled:opacity-45"
                >
                  {active ? <LoaderIcon className="h-3.5 w-3.5 animate-spin" /> : <RefreshIcon className="h-3.5 w-3.5" />}
                  {active ? "Synchronisation…" : card.key === "mangas" && sweep?.pending.length ? "Reprendre les mangas" : card.key === "catalogue" && shown?.catalogueSync && !shown.catalogueSync.complete ? "Reprendre le catalogue" : card.action}
                </button>
              </div>
            </article>
          );
        })}
      </section>

      {(busy === "catalogue" || shown?.catalogueSync?.complete === false || shown?.catalogueSync?.coverage) && (
        <section className="rounded-[28px] border border-line bg-panel/55 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-lg font-black text-white">Import du catalogue</h2><p className="mt-1 text-xs text-muted">{stopping ? "Fin du lot en cours" : busy === "catalogue" ? (waiting ? "En attente du prochain lot · reprise automatique" : "Import en cours") : shown?.catalogueSync?.complete ? "Parcours terminé" : "En attente · reprise disponible"}</p></div>
            {busy === "catalogue" && <button type="button" disabled={stopping} onClick={() => { stopRequested.current = true; setStopping(true); }} className="rounded-full border border-line px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{stopping ? "Pause en cours…" : "Mettre en pause"}</button>}
          </div>
          {shown?.catalogueSync && <p className="mt-4 text-sm text-muted">{shown.catalogueSync.pagesDone ?? 0} / {shown.catalogueSync.pagesTotal ?? 0} parcours terminés · {shown.catalogueSync.pending ?? 0} fiches à enrichir.</p>}
          {shown?.catalogueSync?.coverage && (() => {
            const c=shown.catalogueSync.coverage;
            const number=(n:number)=>n.toLocaleString("fr-FR");
            const percentFor=(imported:number,unmatched:number,discovered:number)=>discovered>0?Math.min(100,Math.round((imported+unmatched)/discovered*100)):0;
            const miawPercent=percentFor(c.miawImported,c.miawUnmatched??0,c.miawDiscovered);
            const animeSamaPercent=percentFor(c.animeSamaImported,c.animeSamaUnmatched??0,c.animeSamaDiscovered);
            const dessinAnimeImported=c.dessinAnimeImported??0;
            const dessinAnimeUnmatched=c.dessinAnimeUnmatched??0;
            const dessinAnimeDiscovered=c.dessinAnimeDiscovered??0;
            const dessinAnimePercent=percentFor(dessinAnimeImported,dessinAnimeUnmatched,dessinAnimeDiscovered);
            const progress=(label:string,percent:number)=>(
              <div role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemax={100} aria-valuemin={0} className="mt-2 h-2.5 overflow-hidden rounded-full bg-bg">
                <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{width:`${percent}%`}} />
              </div>
            );
            return <>
              <div className="mt-5 space-y-4">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-white">
                    <span>Miaw · {number(c.miawImported)} fiches locales</span><span className="text-brand-2">{miawPercent} %</span>
                  </div>
                  {progress("Couverture Miaw", miawPercent)}
                  <p className="mt-1.5 text-[11px] text-muted">{number(c.miawDiscovered)} entrées recensées · {number(c.miawUnmatched??0)} sans correspondance</p>
                </div>
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-white">
                    <span>Anime-Sama · {number(c.animeSamaImported)} fiches locales</span><span className="text-brand-2">{animeSamaPercent} %</span>
                  </div>
                  {progress("Couverture Anime-Sama", animeSamaPercent)}
                  <p className="mt-1.5 text-[11px] text-muted">{number(c.animeSamaDiscovered)} entrées recensées · {number(c.animeSamaUnmatched??0)} sans correspondance</p>
                </div>
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-white">
                    <span>DessinAnime · {number(dessinAnimeImported)} fiches locales</span><span className="text-brand-2">{dessinAnimePercent} %</span>
                  </div>
                  {progress("Couverture DessinAnime", dessinAnimePercent)}
                  <p className="mt-1.5 text-[11px] text-muted">{number(dessinAnimeDiscovered)} entrées recensées · {number(dessinAnimeUnmatched)} sans correspondance</p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <ResultMetric label="Miaw recensés" value={c.miawDiscovered} detail="entrées dans l’inventaire" />
                <ResultMetric label="Anime-Sama" value={c.animeSamaImported} detail={`${number(c.animeSamaDiscovered)} entrées recensées`} />
                <ResultMetric label="En commun" value={c.overlap} detail="fiches comptées une seule fois" />
                <ResultMetric label="Catalogue CornFlix" value={shown.catalogueSync.totalVisible} detail="fiches locales distinctes" />
              </div>
              <p className="mt-3 text-xs text-muted">Référence Miaw : {number(c.miawReference)} résultats constatés. Les entrées sans correspondance TMDB sont comptées comme traitées. Un même titre présent sur plusieurs sources reste une seule fiche.</p>
            </>;
          })()}
        </section>
      )}
      {(sweep || sweepActive) && (
        <section className="rounded-[28px] border border-line bg-panel/55 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-black text-white">Vérification complète des mangas</h2>
              <p className="mt-1 text-xs text-muted">
                {stopping ? "Pause demandée · fin du lot en cours" : sweepActive ? (waiting ? "Pause entre les lots" : "Vérification en cours") : sweep?.pausedReason ? "Suspendue" : sweep?.pending.length ? "En pause · reprise disponible" : sweep?.failed ? "Terminée avec des échecs" : "Terminée"}
              </p>
            </div>
            {sweepActive && (
              <button type="button" disabled={stopping} onClick={() => { stopRequested.current = true; setStopping(true); }}
                className="rounded-full border border-line px-4 py-2 text-xs font-bold text-white transition hover:bg-white/10 disabled:opacity-50">
                {stopping ? "Pause en cours…" : "Mettre en pause"}
              </button>
            )}
          </div>
          {sweep ? (
            <>
              <div className="mt-5 flex items-center justify-between gap-2 text-sm font-bold text-white">
                <span>{sweepCompleted.toLocaleString("fr-FR")} / {sweep.total.toLocaleString("fr-FR")} versions traitées</span>
                <span className="tabular-nums text-brand-2">{sweepPercent} %</span>
              </div>
              <div role="progressbar" aria-label="Progression des mangas" aria-valuenow={sweepCompleted} aria-valuemax={sweep.total || 1} aria-valuemin={0} className="mt-2 h-2.5 overflow-hidden rounded-full bg-bg">
                <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${sweepPercent}%` }} />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <ResultMetric label="Vérifiées" value={sweep.checked} detail="avec succès" />
                <ResultMetric label="Déjà à jour" value={sweep.cached} detail="depuis le cache" />
                <ResultMetric label="Échecs" value={sweep.failed} detail="à retenter" />
                <ResultMetric label="Restantes" value={sweep.pending.length} detail="dans cette vérification" />
              </div>
              {sweep.catalogueWarning && <p className="mt-3 text-xs text-amber-200">{sweep.catalogueWarning}</p>}
              {sweep.pausedReason && <p role="status" className="mt-3 text-xs text-amber-200">{sweep.pausedReason} Tu peux reprendre après {new Date(sweep.nextBatchAt).toLocaleTimeString("fr-FR", {hour: "2-digit", minute: "2-digit"})}.</p>}
              {!sweepActive && sweep.pending.length === 0 && sweep.failed > 0 && <p className="mt-3 text-xs text-muted">Une nouvelle vérification traitera en priorité les versions dont les chapitres manquent.</p>}
            </>
          ) : <p className="mt-4 text-xs text-muted">Préparation de la liste des versions à contrôler…</p>}
          <p className="mt-4 text-xs text-muted">Le résultat de chaque lot est enregistré. Garde cette page ouverte pour enchaîner les lots ; si tu la quittes, tu peux reprendre ensuite.</p>
        </section>
      )}

      <div role="status" aria-live="polite" className="space-y-3">
        {isRunning && (
          <p className="flex items-center gap-2 rounded-2xl border border-line bg-panel/50 px-4 py-3 text-sm text-muted">
            <LoaderIcon className="h-4 w-4 shrink-0 animate-spin text-brand-2" />
            <span>
              Synchronisation en cours{waiting ? " · attente avant le prochain lot" : progress?.step ? ` · ${progress.step}` : "…"}. Le journal ci-dessous se met à jour automatiquement.
            </span>
          </p>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-2xl border border-red-400/25 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        )}
      </div>

      {(progress || isRunning) && (
        <section className="rounded-[28px] border border-line bg-panel/55 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-2">
                {progress?.running || busy ? "En direct" : "Dernière activité"}
              </p>
              <h2 className="mt-1 text-lg font-black text-white">Journal de synchronisation</h2>
              {progress?.step && (
                <p className="mt-1.5 flex items-center gap-2 text-xs text-muted">
                  {progress.running && <LoaderIcon className="h-3.5 w-3.5 animate-spin text-brand-2" />}
                  {sweepActive && !progress.running ? (waiting ? "Pause entre les lots" : stopping ? "Pause demandée" : "Préparation du prochain lot") : progress.step}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-bold",
                progress?.running || busy
                  ? "border-brand/35 bg-brand/10 text-brand-2"
                  : shownErrors.length ? "border-amber-400/25 bg-amber-500/10 text-amber-200" : "border-line bg-black/15 text-muted",
              )}>
                <span className={cn("h-1.5 w-1.5 rounded-full", progress?.running || busy ? "animate-pulse bg-brand-2" : "bg-muted/60")} />
                {progress?.running || busy ? "En cours" : shownErrors.length ? "Avec avertissements" : "Terminée"}
              </span>
              <span className="rounded-full border border-emerald-400/20 bg-emerald-500/10 px-2.5 py-1 font-bold text-emerald-200">
                +{new Intl.NumberFormat("fr-FR").format(addedCount)} ajout{addedCount > 1 ? "s" : ""}
              </span>
              <span className="rounded-full border border-sky-400/20 bg-sky-500/10 px-2.5 py-1 font-bold text-sky-200">
                {new Intl.NumberFormat("fr-FR").format(updatedCount)} mis à jour
              </span>
              <span className="rounded-full border border-red-400/20 bg-red-500/10 px-2.5 py-1 font-bold text-red-200">
                −{new Intl.NumberFormat("fr-FR").format(removedCount)} retrait{removedCount > 1 ? "s" : ""}
              </span>
            </div>
          </div>

          {liveEvents.length > 0 ? (
            <ol className="mt-4 max-h-[420px] space-y-2 overflow-y-auto pr-1" aria-label="Activité de synchronisation">
              {liveEvents.map((event) => (
                <li
                  key={event.id}
                  className={cn(
                    "flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-2xl border px-3.5 py-2.5 sm:flex-nowrap",
                    event.action === "add"
                      ? "border-emerald-400/15 bg-emerald-500/[0.04]"
                      : event.action === "remove"
                        ? "border-red-400/15 bg-red-500/[0.04]"
                        : event.action === "update"
                          ? "border-sky-400/15 bg-sky-500/[0.04]"
                          : event.action === "error" || event.action === "warning"
                            ? "border-amber-400/15 bg-amber-500/[0.04]"
                            : "border-line/70 bg-bg/35",
                  )}
                >
                  <time className="w-[62px] shrink-0 pt-0.5 font-mono text-[10px] text-muted">
                    {formatEventTime(event.at)}
                  </time>
                  <span className="shrink-0 rounded-full border border-line bg-black/20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-muted">
                    {SOURCE_LABELS[event.source] ?? event.source}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn(
                        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em]",
                        ACTION_STYLES[event.action],
                      )}>
                        {ACTION_LABELS[event.action]}
                      </span>
                      {event.title && (
                        <span className="break-words text-sm font-semibold text-white">{event.title}</span>
                      )}
                    </div>
                    {event.detail && (
                      <p className="mt-1 break-words text-[11px] leading-relaxed text-muted">{event.detail}</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 rounded-2xl border border-dashed border-line px-4 py-6 text-center text-xs text-muted">
              {busy || progress?.running
                ? "Démarrage de la synchronisation : les premières actions vont apparaître ici."
                : "Aucune action enregistrée pour cette synchronisation."}
            </p>
          )}
        </section>
      )}

      <div className="grid items-start gap-5">
        <section className="rounded-[28px] border border-line bg-panel/55 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-2">
                {result ? "Dernière opération" : "État enregistré"}
              </p>
              <h2 className="mt-1 text-lg font-black text-white">Résultat</h2>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <ClockIcon className="h-3.5 w-3.5" />
              {result ? "À l’instant" : formatRunDate(lastRun?.lastRun)}
            </span>
          </div>

          {shown ? (
            <>
              <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {shown.catalogueSync && <>
                  <ResultMetric label="Fiches du catalogue" value={shown.catalogueSync.totalVisible} detail="titres locaux" />
                  {shown.catalogueSync.discovered !== undefined && <ResultMetric label="Entrées découvertes" value={shown.catalogueSync.discovered} detail={`${shown.catalogueSync.imported ?? 0} nouvelles fiches`} />}
                  {shown.catalogueSync.enriched !== undefined && <ResultMetric label="Fiches enrichies TMDB" value={shown.catalogueSync.enriched} detail={`${shown.catalogueSync.pending ?? 0} en attente · ${shown.catalogueSync.unmatched ?? 0} sans correspondance`} />}
                  {shown.catalogueSync.pagesDone !== undefined && <ResultMetric label="Parcours terminés" value={shown.catalogueSync.pagesDone} detail={`sur ${shown.catalogueSync.pagesTotal ?? 0} · ${shown.catalogueSync.complete ? "terminé" : shown.catalogueSync.waiting ? "en attente" : "à poursuivre"}`} />}
                </>}
                {shown.mangaWatch && (
                  <>
                    <ResultMetric label="Mangas au catalogue" value={shown.mangaWatch.catalogueCount} detail={`${shown.mangaWatch.catalogueAdded} ajout${shown.mangaWatch.catalogueAdded > 1 ? "s" : ""}`} />
                    <ResultMetric label="Versions vérifiées (ce passage)" value={shown.mangaWatch.checked} detail={`${shown.mangaWatch.failed} échec${shown.mangaWatch.failed > 1 ? "s" : ""}`} />
                    {shown.mangaWatch.knownMangas !== undefined && (
                      <ResultMetric label="Mangas avec chapitres enregistrés" value={shown.mangaWatch.knownMangas} detail={`sur ${shown.mangaWatch.catalogueCount} mangas`} />
                    )}
                    {shown.mangaWatch.knownVersions !== undefined && shown.mangaWatch.totalVersions !== undefined && (
                      <ResultMetric label="Versions avec chapitres" value={shown.mangaWatch.knownVersions} detail={`sur ${shown.mangaWatch.totalVersions} versions · ${shown.mangaWatch.totalVersions - shown.mangaWatch.knownVersions} à compléter`} />
                    )}
                    <ResultMetric label="Nouveaux chapitres" value={shown.mangaWatch.newChapters} detail="détectés" highlight={shown.mangaWatch.newChapters > 0} />
                  </>
                )}
                {shown.calendar && (
                  <>
                    <ResultMetric label="Sorties au calendrier" value={shown.calendar.total} detail={`${shown.calendar.added} ajout${shown.calendar.added > 1 ? "s" : ""} au catalogue`} highlight={shown.calendar.total > 0} />
                    <ResultMetric label="Films" value={shown.calendar.films} detail="sorties de la semaine" />
                    {shown.calendar.scans !== undefined && <ResultMetric label="Scans" value={shown.calendar.scans} detail="chapitres programmés" />}
                    {shown.calendar.webcomics !== undefined && <ResultMetric label="Webcomics" value={shown.calendar.webcomics} detail="chapitres programmés" />}
                    <ResultMetric label="Séries & animes" value={shown.calendar.series + shown.calendar.animes} detail={`${shown.calendar.series} série${shown.calendar.series > 1 ? "s" : ""} · ${shown.calendar.animes} anime${shown.calendar.animes > 1 ? "s" : ""}`} />
                  </>
                )}
              </div>
              {shownErrors.length > 0 && (
                <div className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-500/10 p-3.5">
                  <p className="flex items-center gap-2 text-xs font-bold text-amber-200">
                    <AlertTriangleIcon className="h-4 w-4" />
                    Points à vérifier
                  </p>
                  <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-amber-100/85">
                    {shownErrors.map((message) => (
                      <li key={message}>· {message}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <div className="mt-5 rounded-2xl border border-dashed border-line px-5 py-10 text-center">
              <ClockIcon className="mx-auto h-6 w-6 text-muted" />
              <p className="mt-3 text-sm font-semibold text-white">Aucune synchronisation enregistrée</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
                Lancez une première mise à jour du catalogue, des mangas ou du calendrier pour afficher un compte rendu ici.
              </p>
            </div>
          )}
        </section>


      </div>
    </div>
  );
}

function ResultMetric({
  label,
  value,
  detail,
  highlight = false,
}: {
  label: string;
  value: number;
  detail: string;
  highlight?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-line bg-bg/45 px-4 py-3">
      <p className="text-[9px] font-bold uppercase tracking-[0.13em] text-muted">{label}</p>
      <p className={cn("mt-1.5 text-2xl font-black tracking-tight", highlight ? "text-brand-2" : "text-white")}>
        {new Intl.NumberFormat("fr-FR").format(value)}
      </p>
      <p className="mt-1 text-[10px] text-muted/80">{detail}</p>
    </div>
  );
}
