"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  ExternalLinkIcon,
  ListVideoIcon,
  LoaderIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  ShieldIcon,
  TrashIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";

type RequestType = "film" | "serie" | "anime" | "manga" | "autre";
type RequestStatus = "pending" | "accepted" | "rejected";

type ExistingMatch = { id: string; title: string; href: string; typeLabel: string };

type TmdbSuggestion = {
  tmdbId: number;
  mediaType: "movie" | "tv";
  kind: "film" | "serie" | "anime";
  title: string;
  year: number | null;
  poster: string | null;
  link: string;
  existing?: ExistingMatch | null;
};

type RequestItem = {
  id: string;
  title: string;
  type: RequestType;
  year: number | null;
  link: string;
  tmdbId: number | null;
  tmdbMediaType: "movie" | "tv" | null;
  note: string;
  status: RequestStatus;
  adminNote: string;
  createdAt: string;
  updatedAt: string;
};

const TYPES: Array<{ value: RequestType; label: string }> = [
  { value: "film", label: "Film" },
  { value: "serie", label: "Série" },
  { value: "anime", label: "Anime" },
  { value: "manga", label: "Manga / scan / webtoon" },
  { value: "autre", label: "Autre" },
];

const TYPE_LABELS: Record<RequestType, string> = {
  film: "Film",
  serie: "Série",
  anime: "Anime",
  manga: "Manga / scan / webtoon",
  autre: "Autre",
};

const STATUSES: Record<RequestStatus, { label: string; badge: string; dot: string; bar: string; glow: string }> = {
  pending: {
    label: "En attente",
    badge: "border-amber-400/30 bg-amber-400/10 text-amber-200",
    dot: "bg-amber-300",
    bar: "bg-amber-400/70",
    glow: "bg-amber-400/10",
  },
  accepted: {
    label: "Acceptée",
    badge: "border-emerald-400/30 bg-emerald-500/10 text-emerald-200",
    dot: "bg-emerald-400",
    bar: "bg-emerald-400/70",
    glow: "bg-emerald-400/10",
  },
  rejected: {
    label: "Refusée",
    badge: "border-red-400/30 bg-red-500/10 text-red-200",
    dot: "bg-red-400",
    bar: "bg-red-400/70",
    glow: "bg-red-400/10",
  },
};

const STATUS_FILTERS: Array<{ value: "all" | RequestStatus; label: string }> = [
  { value: "all", label: "Toutes" },
  { value: "pending", label: "En attente" },
  { value: "accepted", label: "Acceptées" },
  { value: "rejected", label: "Refusées" },
];

const inputClass =
  "h-12 w-full rounded-2xl border border-line bg-bg/70 px-4 text-sm text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] outline-none transition placeholder:text-muted/55 hover:border-white/20 focus:border-brand/70 focus:bg-bg-soft focus:ring-4 focus:ring-brand/10";

const labelClass = "mb-2 flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function ContentRequestsView() {
  const [items, setItems] = useState<RequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [title, setTitle] = useState("");
  const [type, setType] = useState<RequestType>("film");
  const [year, setYear] = useState("");
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");
  const [selectedTmdb, setSelectedTmdb] = useState<TmdbSuggestion | null>(null);
  const [suggestions, setSuggestions] = useState<TmdbSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [existingMatch, setExistingMatch] = useState<ExistingMatch | null>(null);
  const [similarMatches, setSimilarMatches] = useState<ExistingMatch[]>([]);
  const [checkingExisting, setCheckingExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [actionStatus, setActionStatus] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [removingId, setRemovingId] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | RequestStatus>("all");

  useEffect(() => {
    let active = true;
    fetch("/api/demandes", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Impossible de charger vos demandes.");
        return data as { items?: RequestItem[] };
      })
      .then((data) => {
        if (!active) return;
        setItems(Array.isArray(data.items) ? data.items : []);
        setLoadError("");
      })
      .catch((cause) => {
        if (active) setLoadError(cause instanceof Error ? cause.message : "Impossible de charger vos demandes.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const query = title.trim();
    if (selectedTmdb || query.length < 2) {
      setSuggestions([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    let active = true;
    const controller = new AbortController();
    setSearching(true);
    setSearchError("");
    const timer = setTimeout(() => {
      fetch(`/api/demandes/tmdb?q=${encodeURIComponent(query)}&type=${type}`, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data.error || "Recherche TMDB indisponible.");
          return data as { items?: TmdbSuggestion[] };
        })
        .then((data) => {
          if (!active) return;
          setSuggestions(Array.isArray(data.items) ? data.items : []);
          setSearchError("");
        })
        .catch((cause) => {
          if (!active || (cause instanceof Error && cause.name === "AbortError")) return;
          setSuggestions([]);
          setSearchError(cause instanceof Error ? cause.message : "Recherche TMDB indisponible.");
        })
        .finally(() => { if (active) setSearching(false); });
    }, 450);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [title, type, selectedTmdb]);

  useEffect(() => {
    const query = title.trim();
    if (query.length < 2) {
      setExistingMatch(null);
      setSimilarMatches([]);
      setCheckingExisting(false);
      return;
    }
    if (selectedTmdb?.existing) {
      setExistingMatch(selectedTmdb.existing);
      setSimilarMatches([]);
      setCheckingExisting(false);
      return;
    }
    let active = true;
    const controller = new AbortController();
    setCheckingExisting(true);
    const params = new URLSearchParams({ q: query, type });
    if (selectedTmdb) {
      params.set("tmdbId", String(selectedTmdb.tmdbId));
      params.set("tmdbMediaType", selectedTmdb.mediaType);
    }
    let checkTimeout: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      checkTimeout = setTimeout(() => controller.abort(), 6000);
      fetch(`/api/demandes/check?${params.toString()}`, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) return { existing: null, similar: [] };
          return response.json() as Promise<{ existing?: ExistingMatch | null; similar?: ExistingMatch[] }>;
        })
        .then((data) => {
          if (!active) return;
          setExistingMatch(data.existing ?? null);
          setSimilarMatches(Array.isArray(data.similar) ? data.similar : []);
        })
        .catch(() => {
          if (!active) return;
          setExistingMatch(null);
          setSimilarMatches([]);
        })
        .finally(() => { if (active) setCheckingExisting(false); });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
      if (checkTimeout) clearTimeout(checkTimeout);
      controller.abort();
    };
  }, [title, type, selectedTmdb]);

  const catalogueMatch = existingMatch ?? selectedTmdb?.existing ?? null;

  function chooseSuggestion(suggestion: TmdbSuggestion) {
    setSelectedTmdb(suggestion);
    setSuggestions([]);
    setSimilarMatches([]);
    setSearchError("");
    setStatus(null);
    setTitle(suggestion.title);
    if (suggestion.year) setYear(String(suggestion.year));
    setLink(suggestion.link);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setStatus(null);
    if (title.trim().length < 2) {
      setStatus({ type: "error", message: "Indiquez le titre de la fiche à ajouter." });
      return;
    }
    if (catalogueMatch) {
      setStatus({ type: "error", message: `Ce titre est déjà disponible sur CornFlix : ${catalogueMatch.title}.` });
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/demandes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          type,
          year: year ? Number(year) : undefined,
          link,
          note,
          tmdbId: selectedTmdb?.tmdbId,
          tmdbMediaType: selectedTmdb?.mediaType,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (data.existing) setExistingMatch(data.existing as ExistingMatch);
        throw new Error(data.error || "Impossible d’envoyer la demande.");
      }
      if (data.item) setItems((current) => [data.item as RequestItem, ...current]);
      setTitle("");
      setYear("");
      setLink("");
      setNote("");
      setSelectedTmdb(null);
      setExistingMatch(null);
      setSimilarMatches([]);
      setSuggestions([]);
      setStatus({ type: "success", message: "Demande envoyée. Elle apparaît ci-dessous en attente de traitement." });
    } catch (cause) {
      setStatus({ type: "error", message: cause instanceof Error ? cause.message : "Impossible d’envoyer la demande." });
    } finally {
      setBusy(false);
    }
  }

  async function removeRequest(id: string) {
    if (removingId) return;
    setRemovingId(id);
    setActionStatus(null);
    try {
      const response = await fetch(`/api/demandes?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Impossible de retirer la demande.");
      setItems((current) => current.filter((item) => item.id !== id));
      setActionStatus({ type: "success", message: "Demande retirée." });
    } catch (cause) {
      setActionStatus({ type: "error", message: cause instanceof Error ? cause.message : "Impossible de retirer la demande." });
    } finally {
      setRemovingId("");
    }
  }

  const pendingCount = items.filter((item) => item.status === "pending").length;
  const acceptedCount = items.filter((item) => item.status === "accepted").length;
  const rejectedCount = items.filter((item) => item.status === "rejected").length;
  const statusCounts: Record<"all" | RequestStatus, number> = {
    all: items.length,
    pending: pendingCount,
    accepted: acceptedCount,
    rejected: rejectedCount,
  };
  const visibleItems = statusFilter === "all" ? items : items.filter((item) => item.status === statusFilter);
  const titleReady = title.trim().length >= 2;

  return (
    <div className="space-y-6">
      <header className="relative isolate overflow-hidden rounded-[28px] border border-line bg-panel/80 p-5 shadow-[0_30px_80px_-50px_rgba(0,0,0,0.95)] sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 size-80 rounded-full bg-brand/25 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 left-1/4 size-64 rounded-full bg-brand-2/10 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />
        <div className="relative flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 max-w-2xl">
            <p className="inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-brand-2">
              <SparklesIcon className="size-3.5" />
              Mon espace
            </p>
            <h1 className="mt-3 font-display text-4xl font-extrabold leading-[0.95] tracking-tight text-ink sm:text-5xl">
              Demandes <span className="text-brand-2">d’ajout</span>
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted">
              Un film, une série, un anime ou un manga manque sur CornFlix ? Décris-le ici.
              Le catalogue est vérifié avant l’envoi : un titre déjà disponible est signalé.
              L’équipe examine les demandes et tu peux suivre leur statut sur cette page.
            </p>
            <div className="mt-5 flex flex-wrap gap-2.5">
              <Link href="/historique" className="group inline-flex h-10 items-center gap-2 rounded-full border border-line bg-white/[0.04] px-4 text-xs font-bold text-ink transition hover:border-white hover:bg-white hover:text-brand">
                <ClockIcon className="size-4" />
                Mon historique
                <ChevronRightIcon className="size-3.5 transition group-hover:translate-x-0.5" />
              </Link>
              <Link href="/catalogue" className="group inline-flex h-10 items-center gap-2 rounded-full bg-white px-4 text-xs font-bold text-black transition hover:bg-white/85">
                Explorer le catalogue
                <ChevronRightIcon className="size-3.5 transition group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:w-[min(100%,470px)]">
            <RequestStat label="Demandes" value={items.length} icon={<ListVideoIcon className="size-4" />} accent="text-white/55" />
            <RequestStat label="En attente" value={pendingCount} icon={<ClockIcon className="size-4" />} accent="text-amber-300" />
            <RequestStat label="Acceptées" value={acceptedCount} icon={<CheckIcon className="size-4" />} accent="text-emerald-300" />
            <RequestStat label="Refusées" value={rejectedCount} icon={<AlertTriangleIcon className="size-4" />} accent="text-red-300" />
          </div>
        </div>
      </header>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
        <section className="relative overflow-hidden rounded-[28px] border border-line bg-panel/65 shadow-[0_30px_80px_-55px_rgba(0,0,0,0.9)]">
          <div className="flex items-start gap-3.5 border-b border-line px-5 py-5 sm:px-7 sm:py-6">
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-brand/30 bg-brand/15 text-brand-2 shadow-[0_10px_24px_-16px_rgba(165,17,32,0.9)]">
              <PlusIcon className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-brand-2">Étape 01</p>
              <h2 className="mt-0.5 font-display text-xl font-semibold tracking-tight text-ink sm:text-2xl">Nouvelle demande</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted">Remplis le maximum d’informations pour faciliter la recherche.</p>
            </div>
          </div>

          <form onSubmit={submit} className="space-y-5 px-5 py-6 sm:px-7" noValidate>
            <div>
              <label htmlFor="request-title" className={labelClass}>
                <span>Titre <span className="text-brand-2">*</span></span>
                {titleReady && (
                  <span className={cn(
                    "inline-flex items-center gap-1.5 text-[10px] font-semibold normal-case tracking-normal",
                    checkingExisting ? "text-muted" : catalogueMatch ? "text-emerald-300" : "text-emerald-300/80",
                  )}>
                    {checkingExisting ? (
                      <><span className="size-3 animate-spin rounded-full border-2 border-line border-t-brand" aria-hidden="true" /> Vérification…</>
                    ) : catalogueMatch ? (
                      <><ShieldIcon className="size-3.5" /> Déjà au catalogue</>
                    ) : (
                      <><CheckIcon className="size-3.5" /> Prêt à envoyer</>
                    )}
                  </span>
                )}
              </label>
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-white/35" />
                <input
                  id="request-title"
                  value={title}
                  onChange={(event) => { setTitle(event.target.value); setSelectedTmdb(null); setExistingMatch(null); setSimilarMatches([]); setStatus(null); }}
                  maxLength={150}
                  required
                  placeholder="Ex. : Le nom du film ou de la série"
                  className={cn(inputClass, "pl-11")}
                />
              </div>

              {selectedTmdb ? (
                <div className="mt-3 overflow-hidden rounded-2xl border border-emerald-400/25 bg-gradient-to-r from-emerald-500/10 via-emerald-500/[0.04] to-transparent p-3">
                  <div className="flex items-center gap-3">
                    {selectedTmdb.poster ? (
                      <img src={selectedTmdb.poster} alt="" className="h-[72px] w-12 shrink-0 rounded-xl border border-line bg-panel object-cover shadow-lg" loading="lazy" />
                    ) : (
                      <span className="grid h-[72px] w-12 shrink-0 place-items-center rounded-xl border border-line bg-panel text-[9px] text-muted">TMDB</span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-emerald-200">
                        <CheckIcon className="size-3" /> Fiche TMDB
                      </p>
                      <p className="mt-1.5 truncate text-sm font-bold text-ink">{selectedTmdb.title}</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {selectedTmdb.kind === "film" ? "Film" : selectedTmdb.kind === "anime" ? "Anime" : "Série"}
                        {selectedTmdb.year ? ` · ${selectedTmdb.year}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setSelectedTmdb(null); setSuggestions([]); }}
                      className="shrink-0 rounded-full border border-line bg-panel/80 px-3 py-1.5 text-[11px] font-bold text-ink transition hover:bg-white hover:text-brand"
                    >
                      Changer
                    </button>
                  </div>
                </div>
              ) : titleReady && (
                <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-bg-soft/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
                  <p className="flex items-center gap-2 border-b border-line px-3.5 py-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
                    {searching && <span className="size-3 animate-spin rounded-full border-2 border-line border-t-brand" aria-hidden="true" />}
                    {searching ? "Recherche TMDB…" : suggestions.length ? "Suggestions TMDB" : similarMatches.length > 0 ? "Aucune correspondance TMDB" : "Aucun résultat"}
                  </p>
                  {suggestions.length > 0 && (
                    <ul className="max-h-64 divide-y divide-line overflow-y-auto">
                      {suggestions.map((suggestion) => {
                        const poster = suggestion.poster ? (
                          <img src={suggestion.poster} alt="" className="h-16 w-11 shrink-0 rounded-lg border border-line bg-panel object-cover" loading="lazy" />
                        ) : (
                          <span className="grid h-16 w-11 shrink-0 place-items-center rounded-lg border border-line bg-panel text-[9px] text-muted">TMDB</span>
                        );
                        const info = (
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold">{suggestion.title}</span>
                            <span className="mt-0.5 block text-[11px] text-muted">
                              {suggestion.kind === "film" ? "Film" : suggestion.kind === "anime" ? "Anime" : "Série"}
                              {suggestion.year ? ` · ${suggestion.year}` : ""}
                            </span>
                          </span>
                        );
                        return (
                          <li key={`${suggestion.mediaType}:${suggestion.tmdbId}`}>
                            {suggestion.existing ? (
                              <div className="flex items-center gap-3 px-3.5 py-2.5">
                                {poster}
                                {info}
                                <span className="shrink-0 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-200">Déjà disponible</span>
                                <Link href={suggestion.existing.href} className="shrink-0 text-[11px] font-bold text-brand-2 underline underline-offset-2">
                                  Voir la fiche
                                </Link>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => chooseSuggestion(suggestion)}
                                className="group flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-white hover:text-brand"
                              >
                                {poster}
                                {info}
                                <ChevronRightIcon className="size-4 shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-brand" />
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {searchError && (
                    <p className="flex items-center gap-2 px-3.5 py-2.5 text-[11px] text-brand-2">
                      <AlertTriangleIcon className="size-3.5 shrink-0" /> {searchError}
                    </p>
                  )}
                  {!searching && !searchError && suggestions.length === 0 && !checkingExisting && similarMatches.length === 0 && (
                    <p role="alert" className="flex items-start gap-2 px-3.5 py-2.5 text-[11px] font-semibold text-red-300">
                      <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                      Aucun résultat trouvé pour « {title.trim()} ». Vérifie l’orthographe du titre.
                    </p>
                  )}
                </div>
              )}

              {!catalogueMatch && similarMatches.length > 0 && (
                <div className="mt-3 overflow-hidden rounded-2xl border border-amber-400/25 bg-amber-400/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
                  <p className="flex items-center gap-2 border-b border-amber-400/15 px-3.5 py-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-amber-200">
                    <SearchIcon className="size-3.5" />
                    Nom le plus proche dans le catalogue
                  </p>
                  <ul className="divide-y divide-amber-400/10">
                    {similarMatches.map((match) => (
                      <li key={match.id} className="flex flex-wrap items-center gap-2 px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={() => { setTitle(match.title); setSelectedTmdb(null); setExistingMatch(null); setStatus(null); }}
                          className="min-w-0 flex-1 truncate text-left text-sm font-bold text-ink transition hover:text-brand-2"
                          title={`Utiliser « ${match.title} »`}
                        >
                          {match.title}
                        </button>
                        <span className="shrink-0 rounded-full border border-line bg-panel/70 px-2 py-0.5 text-[10px] font-semibold text-muted">{match.typeLabel}</span>
                        <Link href={match.href} className="shrink-0 text-[11px] font-bold text-brand-2 underline underline-offset-2">
                          Voir la fiche
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <p className="px-3.5 pb-2.5 text-[11px] text-muted">Clique sur un nom pour corriger le titre.</p>
                </div>
              )}

              {catalogueMatch && (
                <div className="mt-3 flex flex-wrap items-center gap-2.5 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 px-3.5 py-3 text-xs text-emerald-100">
                  <ShieldIcon className="size-4 shrink-0 text-emerald-300" />
                  <span className="min-w-0 flex-1 font-semibold">Déjà disponible sur le catalogue : {catalogueMatch.title}.</span>
                  <Link href={catalogueMatch.href} className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-bold text-black transition hover:bg-white/85">
                    Voir la fiche <ChevronRightIcon className="size-3" />
                  </Link>
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
              <div>
                <label htmlFor="request-type" className={labelClass}>Type <span className="text-brand-2">*</span></label>
                <div className="relative">
                  <select
                    id="request-type"
                    value={type}
                    onChange={(event) => { setType(event.target.value as RequestType); setSelectedTmdb(null); setExistingMatch(null); setSimilarMatches([]); }}
                    className={cn(inputClass, "appearance-none pr-10")}
                  >
                    {TYPES.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                  <ChevronDownIcon className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
                </div>
              </div>
              <div>
                <label htmlFor="request-year" className={labelClass}>Année</label>
                <input
                  id="request-year"
                  value={year}
                  onChange={(event) => setYear(event.target.value.replace(/\D/g, "").slice(0, 4))}
                  inputMode="numeric"
                  placeholder="2024"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor="request-link" className={labelClass}>
                <span>Lien <span className="font-medium normal-case tracking-normal text-muted/60">(TMDB, AlloCiné, fiche…)</span></span>
              </label>
              <div className="relative">
                <ExternalLinkIcon className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-white/35" />
                <input
                  id="request-link"
                  value={link}
                  onChange={(event) => setLink(event.target.value)}
                  type="url"
                  inputMode="url"
                  maxLength={500}
                  placeholder="https://…"
                  className={cn(inputClass, "pl-11")}
                />
              </div>
            </div>

            <div>
              <label htmlFor="request-note" className={labelClass}>
                <span>Précisions</span>
                <span className="text-[10px] font-semibold normal-case tracking-normal text-muted/60">{note.length} / 1000</span>
              </label>
              <textarea
                id="request-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={1000}
                rows={3}
                placeholder="Saison souhaitée, autres titres, détails utiles…"
                className="w-full resize-y rounded-2xl border border-line bg-bg/70 px-4 py-3 text-sm leading-relaxed text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] outline-none transition placeholder:text-muted/55 hover:border-white/20 focus:border-brand/70 focus:bg-bg-soft focus:ring-4 focus:ring-brand/10"
              />
            </div>

            {status && (
              <div
                role={status.type === "error" ? "alert" : "status"}
                className={cn(
                  "flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]",
                  status.type === "error"
                    ? "border-red-400/30 bg-red-500/10 text-ink"
                    : "border-emerald-400/30 bg-emerald-500/10 text-ink",
                )}
              >
                <span className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-xl border",
                  status.type === "error" ? "border-red-400/30 bg-red-500/15 text-red-200" : "border-emerald-400/30 bg-emerald-500/15 text-emerald-200",
                )}>
                  {status.type === "error" ? <AlertTriangleIcon className="size-4" /> : <CheckIcon className="size-4" />}
                </span>
                <p className="min-w-0 flex-1 pt-0.5 leading-relaxed">{status.message}</p>
              </div>
            )}

            <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="inline-flex items-center gap-2 text-[11px] text-muted">
                <ShieldIcon className="size-3.5 shrink-0 text-brand-2" />
                Vérification automatique avant envoi
              </p>
              <button
                type="submit"
                disabled={busy || Boolean(catalogueMatch)}
                className="group inline-flex h-12 items-center justify-center gap-2 rounded-full bg-brand bg-[linear-gradient(135deg,#c4182a,#8a0f1b)] px-6 text-sm font-bold text-white shadow-[0_16px_34px_-18px_rgba(165,17,32,1)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
              >
                {busy ? <LoaderIcon className="size-4 animate-spin" /> : <PlusIcon className="size-4 transition group-hover:rotate-90" />}
                {catalogueMatch ? "Déjà disponible" : busy ? "Envoi…" : "Envoyer la demande"}
              </button>
            </div>
          </form>
        </section>

        <section className="relative overflow-hidden rounded-[28px] border border-line bg-panel/65 shadow-[0_30px_80px_-55px_rgba(0,0,0,0.9)]">
          <div className="border-b border-line px-5 py-5 sm:px-7 sm:py-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3.5">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-line bg-bg-soft text-brand-2">
                  <ClockIcon className="size-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-brand-2">Suivi</p>
                  <h2 className="mt-0.5 font-display text-xl font-semibold tracking-tight text-ink sm:text-2xl">Mes demandes</h2>
                  <p className="mt-1 text-sm leading-relaxed text-muted">
                    {loading ? "Chargement…" : loadError || (items.length ? "Suis l’avancement de chaque demande." : "Aucune demande pour le moment.")}
                  </p>
                </div>
              </div>
              {!loading && !loadError && items.length > 0 && (
                <span className="inline-flex shrink-0 rounded-full border border-line bg-bg-soft px-3 py-1 text-[11px] font-bold text-muted">
                  {items.length} total
                </span>
              )}
            </div>

            {!loading && !loadError && items.length > 0 && (
              <div role="group" aria-label="Filtrer les demandes" className="mt-4 flex flex-wrap gap-1 rounded-2xl border border-line bg-bg/60 p-1">
                {STATUS_FILTERS.map((filter) => (
                  <button
                    key={filter.value}
                    type="button"
                    onClick={() => setStatusFilter(filter.value)}
                    aria-pressed={statusFilter === filter.value}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-bold transition sm:text-xs",
                      statusFilter === filter.value ? "bg-white text-brand shadow-sm" : "text-muted hover:bg-white/[0.06] hover:text-white",
                    )}
                  >
                    {filter.label}
                    <span className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px]",
                      statusFilter === filter.value ? "bg-brand/10 text-brand" : "bg-white/[0.06] text-muted",
                    )}>
                      {statusCounts[filter.value]}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 sm:p-7">
            {actionStatus && (
              <div
                role={actionStatus.type === "error" ? "alert" : "status"}
                className={cn(
                  "mb-4 flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs",
                  actionStatus.type === "error"
                    ? "border-red-400/30 bg-red-500/10 text-red-200"
                    : "border-emerald-400/30 bg-emerald-500/10 text-emerald-200",
                )}
              >
                {actionStatus.type === "error" ? <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" /> : <CheckIcon className="mt-0.5 size-3.5 shrink-0" />}
                <p className="min-w-0 flex-1">{actionStatus.message}</p>
              </div>
            )}
            {loadError ? (
              <div className="flex items-start gap-3 rounded-2xl border border-red-400/25 bg-red-500/10 px-4 py-3.5 text-sm text-ink">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-red-300" />
                <p className="min-w-0 flex-1 leading-relaxed text-brand-2">{loadError}</p>
              </div>
            ) : loading ? (
              <div className="space-y-3" aria-hidden="true">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="rounded-2xl border border-line bg-bg-soft/60 p-4 sm:p-5">
                    <div className="flex items-center gap-2">
                      <div className="h-5 w-16 animate-pulse rounded-full bg-white/[0.07]" />
                      <div className="h-5 w-12 animate-pulse rounded-full bg-white/[0.05]" />
                    </div>
                    <div className="mt-3 h-5 w-2/3 animate-pulse rounded-full bg-white/[0.08]" />
                    <div className="mt-3 h-3 w-full animate-pulse rounded-full bg-white/[0.05]" />
                    <div className="mt-2 h-3 w-1/2 animate-pulse rounded-full bg-white/[0.04]" />
                  </div>
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="relative overflow-hidden rounded-2xl border border-dashed border-line bg-bg-soft/60 px-5 py-12 text-center">
                <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 size-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand/15 blur-3xl" />
                <span className="relative mx-auto grid size-14 place-items-center rounded-2xl border border-brand/25 bg-brand/10 text-brand-2">
                  <PlusIcon className="size-7" />
                </span>
                <p className="relative mt-4 font-display text-lg font-semibold text-ink">Aucune demande envoyée</p>
                <p className="relative mx-auto mt-1 max-w-xs text-xs leading-relaxed text-muted">
                  Utilise le formulaire pour proposer une fiche à ajouter au catalogue.
                </p>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-bg-soft/60 px-5 py-10 text-center">
                <p className="text-sm font-semibold text-ink">Aucune demande dans ce filtre</p>
                <button
                  type="button"
                  onClick={() => setStatusFilter("all")}
                  className="mt-3 inline-flex h-9 items-center rounded-full border border-line bg-panel px-4 text-xs font-bold text-ink transition hover:bg-white hover:text-brand"
                >
                  Voir toutes les demandes
                </button>
              </div>
            ) : (
              <ul className="space-y-3">
                {visibleItems.map((item) => {
                  const tone = STATUSES[item.status] ?? STATUSES.pending;
                  return (
                    <li key={item.id} className="group relative overflow-hidden rounded-2xl border border-line bg-bg-soft/65 p-4 transition duration-300 hover:border-white/20 hover:bg-bg-soft sm:p-5">
                      <div aria-hidden="true" className={cn("pointer-events-none absolute -right-10 -top-12 size-32 rounded-full blur-3xl", tone.glow)} />
                      <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-1", tone.bar)} />
                      <div className="relative pl-2">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-lg border border-line bg-panel/70 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-muted">
                                {TYPE_LABELS[item.type] ?? item.type}
                              </span>
                              {item.year && (
                                <span className="rounded-lg border border-line bg-panel/70 px-2 py-0.5 text-[10px] font-bold text-muted">
                                  {item.year}
                                </span>
                              )}
                            </div>
                            <p className="mt-2 break-words font-display text-base font-bold leading-snug text-ink sm:text-lg">{item.title}</p>
                          </div>
                          <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold", tone.badge)}>
                            {item.status === "accepted" && <CheckIcon className="size-3" />}
                            <span className={cn("size-1.5 rounded-full", tone.dot)} aria-hidden="true" />
                            {tone.label}
                          </span>
                        </div>

                        {item.note && (
                          <p className="mt-3 whitespace-pre-wrap break-words rounded-xl border border-line/70 bg-panel/35 px-3 py-2.5 text-xs leading-relaxed text-muted">
                            {item.note}
                          </p>
                        )}

                        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-muted">
                          <span className="inline-flex items-center gap-1.5">
                            <ClockIcon className="size-3.5 shrink-0" />
                            Envoyée le {formatDate(item.createdAt)}
                          </span>
                          {item.link && (
                            <a
                              href={item.link}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-brand-2 underline decoration-brand-2/35 underline-offset-2 transition hover:text-white"
                            >
                              <ExternalLinkIcon className="size-3.5 shrink-0" />
                              <span className="truncate">Ouvrir le lien</span>
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={Boolean(removingId)}
                            onClick={() => removeRequest(item.id)}
                            className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-red-400/25 bg-red-500/10 px-3 py-1.5 text-[11px] font-bold text-red-200 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {removingId === item.id ? <LoaderIcon className="size-3.5 animate-spin" /> : <TrashIcon className="size-3.5" />}
                            Retirer
                          </button>
                        </div>

                        {item.adminNote && (
                          <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-brand/20 bg-brand/[0.07] px-3.5 py-3">
                            <span className="grid size-7 shrink-0 place-items-center rounded-xl border border-brand/25 bg-brand/10 text-brand-2">
                              <SparklesIcon className="size-3.5" />
                            </span>
                            <div className="min-w-0">
                              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand-2">Réponse de l’équipe</p>
                              <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink/90">{item.adminNote}</p>
                            </div>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function RequestStat({ label, value, icon, accent }: { label: string; value: number; icon: ReactNode; accent: string }) {
  return (
    <div className="rounded-2xl border border-line bg-white/[0.035] p-3.5 backdrop-blur-sm transition duration-300 hover:border-white/20 hover:bg-white/[0.055]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">{label}</span>
        <span className={accent}>{icon}</span>
      </div>
      <p className="mt-2.5 font-display text-2xl font-extrabold leading-none text-ink sm:text-3xl">{value}</p>
    </div>
  );
}
